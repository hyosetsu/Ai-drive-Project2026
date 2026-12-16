'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { configFor, connect, start, token } = require('./seats.check.cjs');
const { withChatV2Transaction } = require('../../../dist/src/apps/chat/v2/chatV2Model.js');

async function waitFor(condition, label) {
  const deadline = performance.now() + 15000;
  while (performance.now() < deadline) {
    const result = condition();
    if (result) return result;
    await delay(30);
  }
  assert.fail(label);
}

async function run() {
  const url = new URL(process.env.CHAT_V2_DATABASE_URL);
  assert.equal(url.hostname, process.env.CHAT_V2_TEST_HOST);
  assert.equal(url.pathname, '/chat_v2_development');
  const config = configFor('http://127.0.0.1:3000');
  const pool = config.databasePool();
  const children = [], sockets = [], roomIds = [];
  const prefix = 'message-test-' + randomUUID().slice(0, 12);
  const password = 'test-room-password';
  const expect = async (reply, code) => {
    const result = await reply;
    assert.equal(result.success, !code, result.error?.code);
    if (code) assert.equal(result.error.code, code);
    return result.data;
  };
  const batches = tab => tab.events.filter(({ event }) => event[0] === 'chat:v2:messages');
  const received = tab => batches(tab).flatMap(({ event }) => event[1].messages);
  try {
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM public.chat_v2_rooms')).rows[0].count, 0);
    const [a, b] = await Promise.all([start(children), start(children)]);
    for (const suffix of ['a', 'b']) {
      const response = await fetch(a + '/api/chat/v2/rooms', {
        method: 'POST', headers: { origin: a, 'content-type': 'application/json' },
        body: JSON.stringify({ name: prefix + '-' + suffix, password, durationMinutes: 60 }),
      });
      assert.equal(response.status, 201);
      roomIds.push((await response.json()).data.room.id);
    }
    const [roomId, otherRoom] = roomIds;
    const firstToken = token(), secondToken = token();
    const join = (tab, token, id = roomId) => expect(tab.send('join', { roomId: id, token, password }));
    const [first, second, other, guest] = await Promise.all([connect(a, sockets), connect(b, sockets), connect(b, sockets), connect(a, sockets)]);
    await expect(guest.send('history', {}), 'NOT_JOINED');
    await expect(guest.send('send', { body: 'guest' }), 'NOT_JOINED');
    const firstJoin = await join(first, firstToken);
    assert.deepEqual(firstJoin.messages, []);
    assert.equal(firstJoin.cursor, '0');
    await join(other, token(), otherRoom);
    const isolated = (await expect(other.send('send', { body: 'other room only' }))).message;
    await waitFor(() => received(other).some(message => message.id === isolated.id), 'other-room diff missing');
    assert.equal(received(first).length, 0);
    await expect(first.send('history', { roomId: otherRoom }), 'INVALID_INPUT');
    await expect(first.send('send', { roomId: otherRoom, body: 'wrong room' }), 'INVALID_INPUT');
    await expect(first.send('send', { body: '💬'.repeat(2001) }), 'INVALID_INPUT');
    const sent = (await expect(first.send('send', { body: '💬'.repeat(2000) }))).message;
    assert.equal(sent.seq, '1');
    await waitFor(() => received(first).some(message => message.id === sent.id), 'sender database diff missing');
    assert.equal((await expect(first.send('history', {}))).cursor, '1');

    // One transaction publishes 105 consecutive rows, with identical timestamps and
    // escaped bodies large enough to require multiple frames per SQL page.
    const seed = () => withChatV2Transaction(config, async query => {
      await query('SELECT id FROM public.chat_v2_rooms WHERE id = $1 FOR UPDATE', [roomId]);
      await query(`WITH fixture AS (
        INSERT INTO public.chat_v2_messages (room_id, seat_id, seq, body, created_at)
        SELECT $1, $2, seq, CASE WHEN seq < 14 THEN repeat(chr(1), 2000) ELSE 'fixture ' || seq END,
          statement_timestamp() FROM generate_series(2, 106) AS seq ORDER BY seq
      ) UPDATE public.chat_v2_rooms SET next_message_seq = 106 WHERE id = $1`, [roomId, firstJoin.seatId]);
    });
    const [secondJoin] = await Promise.all([join(second, secondToken), seed()]);
    const watermark = Number(secondJoin.cursor);
    assert.ok(watermark === 1 || watermark === 106);
    assert.deepEqual(secondJoin.messages.map(message => Number(message.seq)),
      watermark === 1 ? [1] : Array.from({ length: 20 }, (_, i) => i + 87));
    await waitFor(() => received(first).length >= 106, '105-message page series missing');
    assert.deepEqual(received(first).map(message => Number(message.seq)), Array.from({ length: 106 }, (_, i) => i + 1));
    if (watermark === 1) await waitFor(() => received(second).length >= 105, 'join snapshot gap');
    assert.deepEqual(received(second).map(message => Number(message.seq)), Array.from({ length: 106 - watermark }, (_, i) => watermark + i + 1));
    assert.ok(batches(first).every(frame => frame.bytes <= 32768));
    assert.ok(batches(first).length > 3, 'Escaped bodies should require multiple frames');
    assert.deepEqual(received(other).map(message => message.id), [isolated.id]);
    console.log('PASS history, concurrent join, room isolation, and >100 ordered diff rows in capped frames');

    const started = performance.now();
    first.emit('send', { body: 'one ignored ACK' });
    await waitFor(() => received(second).some(message => message.seq === '107'), 'cross-process diff missing');
    const reflected = Math.round(performance.now() - started);
    const disconnected = once(first.ws, 'close', { signal: AbortSignal.timeout(5000) });
    first.ws.terminate();
    await disconnected;
    const restored = await connect(b, sockets);
    const resumed = await expect(restored.send('resume', { roomId, token: firstToken }));
    assert.equal(resumed.cursor, '107');
    assert.equal(resumed.seatId, firstJoin.seatId);
    assert.deepEqual(resumed.messages.map(message => Number(message.seq)), Array.from({ length: 20 }, (_, i) => i + 88));
    assert.equal(resumed.messages.filter(message => message.body === 'one ignored ACK').length, 1);
    const replacement = await connect(a, sockets);
    const fenced = await expect(replacement.send('resume', { roomId, token: secondToken }));
    assert.equal(fenced.generation, '2');
    await waitFor(() => second.events.some(({ event }) => event[0] === 'chat:v2:error' && event[1].code === 'STALE_CONNECTION'), 'stale connection not stopped');

    // Force the allocated seq to collide. The aborted insert must roll back the increment.
    await pool.query('UPDATE public.chat_v2_rooms SET next_message_seq = 106 WHERE id = $1', [roomId]);
    await expect(restored.send('send', { body: 'rollback' }), 'DB_UNAVAILABLE');
    const after = await pool.query(`SELECT next_message_seq,
      (SELECT count(*)::int FROM public.chat_v2_messages WHERE room_id = $1) AS count
      FROM public.chat_v2_rooms WHERE id = $1`, [roomId]);
    assert.deepEqual(after.rows, [{ next_message_seq: '106', count: 107 }]);
    await pool.query('UPDATE public.chat_v2_rooms SET next_message_seq = 107 WHERE id = $1', [roomId]);
    const next = (await expect(replacement.send('send', { body: 'recovered' }))).message;
    assert.equal(next.seq, '108');
    assert.deepEqual(received(other).map(message => message.id), [isolated.id]);
    await expect(replacement.send('leave', {}));
    const moved = await join(replacement, token(), otherRoom);
    assert.deepEqual(moved.messages.map(message => message.id), [isolated.id]);
    const latest = (await expect(other.send('send', { body: 'after move' }))).message;
    await waitFor(() => received(replacement).some(message => message.id === latest.id), 'moving tab missed new room diff');
    assert.ok(batches(replacement).filter(({ event }) => event[1].roomId === otherRoom)
      .every(({ event }) => event[1].messages.every(message => ['other room only', 'after move'].includes(message.body))));
    for (const child of children) {
      for (const secret of [process.env.CHAT_V2_DATABASE_URL, process.env.CHAT_V2_SOURCE_KEY, password, firstToken, secondToken, 'one ignored ACK']) {
        assert.ok(!secret || !child.chatLogs.includes(secret), 'Application log contains a test secret or message');
      }
    }
    console.log('PASS cross-process new messages, ignored ACK, resume, fencing, and rollback; elapsed through cross-process check:', reflected, 'ms');
  } finally {
    for (const socket of sockets) socket.terminate();
    try {
      await pool.query('DELETE FROM public.chat_v2_messages WHERE room_id = ANY($1::bigint[])', [roomIds]);
      await pool.query('DELETE FROM public.chat_v2_seats WHERE room_id = ANY($1::bigint[])', [roomIds]);
      await pool.query('DELETE FROM public.chat_v2_rooms WHERE id = ANY($1::bigint[])', [roomIds]);
    } finally {
      await config.stop();
      for (const child of children) {
        if (!child.connected) continue;
        const exit = once(child, 'exit', { signal: AbortSignal.timeout(10000) });
        child.send('stop');
        try { assert.deepEqual(await exit, [0, null]); }
        finally { if (child.exitCode === null) child.kill(); }
      }
    }
  }
}

run().catch(error => { console.error(error.stack); process.exitCode = 1; });
