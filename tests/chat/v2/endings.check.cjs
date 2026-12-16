'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { configFor, connect, start, token } = require('./seats.check.cjs');
const { readChatV2Snapshot, saveChatV2Message } = require('../../../dist/src/apps/chat/v2/chatV2Model.js');

async function waitFor(check, label) {
  const until = performance.now() + 15000;
  while (performance.now() < until) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  assert.fail(label);
}

async function run() {
  const url = new URL(process.env.CHAT_V2_DATABASE_URL);
  assert.equal(url.hostname, process.env.CHAT_V2_TEST_HOST);
  assert.equal(url.pathname, '/chat_v2_development');
  const config = configFor('http://127.0.0.1:3000');
  const pool = config.databasePool();
  const children = [], sockets = [];
  const prefix = 'ending-' + randomUUID().slice(0, 12) + '-';
  const password = 'ending-test-password';
  const cli = (action, id, status, input, extra = {}) => {
    const result = spawnSync(process.execPath, ['--use-system-ca', 'dist/scripts/chat-v2-admin.js', action, id], {
      input, encoding: 'utf8', windowsHide: true, timeout: 12000,
      env: { ...process.env, CHAT_V2_ADMIN_DATABASE_URL: url.href, CHAT_V2_ADMIN_DB_HOST: url.hostname, ...extra },
    });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stderr);
    return result.stdout;
  };
  const expect = async (request, code) => {
    const response = await request;
    assert.equal(response.success, !code, response.error?.code);
    if (code) assert.equal(response.error.code, code);
    return response.data;
  };
  const verifyEnded = (tab, id, reason) => waitFor(() => tab.events.some(({ event }) =>
    event[0] === 'chat:v2:ended' && event[1].roomId === id && event[1].generation === '1'
    && event[1].reason === reason), 'Missing end event: ' + reason);
  const state = async id => (await pool.query(`
    SELECT end_reason AS reason, ended_at = ends_at AS deadline,
      (SELECT count(*)::int FROM public.chat_v2_seats WHERE room_id = r.id AND released_at IS NULL) AS occupied,
      (SELECT count(*)::int FROM public.chat_v2_seats WHERE room_id = r.id AND released_at = r.ended_at) AS released
    FROM public.chat_v2_rooms r WHERE id = $1`, [id])).rows[0];
  try {
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM public.chat_v2_rooms')).rows[0].count, 0);
    const [a, b] = await Promise.all([start(children), start(children)]);
    const create = async label => {
      const response = await fetch(a + '/api/chat/v2/rooms', {
        method: 'POST', headers: { origin: a, 'content-type': 'application/json' },
        body: JSON.stringify({ name: prefix + label, password, durationMinutes: 60 }),
      });
      const result = await response.json();
      assert.equal(response.status, 201, result.error?.code);
      return result.data.room.id;
    };
    const expiring = await create('deadline');
    const stopped = await create('admin');
    const untouched = await create('keep');
    await create('other-1');
    await create('other-2');
    const expToken = token(), adminToken = token();
    const expTab = await connect(a, sockets);
    const adminTab = await connect(b, sockets);
    const guest = await connect(b, sockets);
    const expSeat = await expect(expTab.send('join', { roomId: expiring, password, token: expToken }));
    await expect(adminTab.send('join', { roomId: stopped, password, token: adminToken }));
    await expect(expTab.send('send', { body: 'before deadline' }));
    assert.equal((await expect(expTab.send('history', {}))).messages[0].body, 'before deadline');
    await expect(adminTab.send('send', { body: 'before admin end' }));
    await expect(guest.send('join', { roomId: stopped, password: 'definitely-wrong', token: token() }), 'PASSWORD_MISMATCH');
    const denied = await fetch(a + '/api/chat/v2/admin/end', { method: 'POST', headers: { origin: a } });
    assert.equal(denied.status, 404);
    adminTab.emit('end', { roomId: stopped });
    assert.equal((await state(stopped)).reason, null);
    cli('delete', untouched, 1);
    cli('end', stopped, 1, undefined, { VERCEL_ENV: 'preview' });
    cli('end', stopped, 1, undefined, { CHAT_V2_ADMIN_DB_HOST: 'wrong.invalid' });
    const endStarted = performance.now();
    const closed = cli('end', stopped, 0);
    assert.match(closed, /"reason":"admin"/);
    await verifyEnded(adminTab, stopped, 'admin');
    const noticeMs = Math.round(performance.now() - endStarted);
    const listing = await (await fetch(b + '/api/chat/v2/rooms')).json();
    assert.ok(listing.success && !listing.data.rooms.some(room => room.id === stopped));
    console.log('Admin end notification / list (ms):', noticeMs, Math.round(performance.now() - endStarted));
    assert.deepEqual(await state(stopped), { reason: 'admin', deadline: false, occupied: 0, released: 1 });
    const endedAt = JSON.parse(closed.trim().split(/\r?\n/).at(-1)).room.endedAt;
    assert.equal(JSON.parse(cli('end', stopped, 0).trim().split(/\r?\n/).at(-1)).room.endedAt, endedAt);
    await expect(guest.send('resume', { roomId: stopped, token: adminToken }), 'ROOM_ENDED');
    const newAdmin = await create('admin');
    assert.notEqual(newAdmin, stopped);

    // Queue a write behind the room lock and cross the deadline before release.
    const clockLock = await pool.connect();
    const writer = configFor('http://127.0.0.1:3001');
    try {
      await writer.databasePool().query('SELECT 1');
      await clockLock.query('BEGIN');
      try {
        await clockLock.query('SELECT id FROM public.chat_v2_rooms WHERE id = $1 FOR UPDATE', [expiring]);
        const crossed = assert.rejects(saveChatV2Message(writer, expSeat, 'across deadline'), { code: 'ROOM_ENDED' });
        // The writer has its own pool, so its lock attempt can run concurrently.
        await delay(500);
        await clockLock.query(`UPDATE public.chat_v2_rooms SET created_at = now() - interval '61 seconds',
          ends_at = now() - interval '1 second' WHERE id = $1`, [expiring]);
        await clockLock.query('COMMIT');
        await crossed;
      } catch (error) {
        await clockLock.query('ROLLBACK');
        throw error;
      }
    } finally {
      clockLock.release();
      await writer.stop();
    }
    await verifyEnded(expTab, expiring, 'expired');
    await waitFor(async () => (await state(expiring)).reason === 'expired', 'sync cleanup missing');
    assert.deepEqual(await state(expiring), { reason: 'expired', deadline: true, occupied: 0, released: 1 });
    await expect(guest.send('join', { roomId: expiring, password, token: token() }), 'ROOM_ENDED');
    await expect(guest.send('resume', { roomId: expiring, token: expToken }), 'ROOM_ENDED');
    await expect(guest.send('history', {}), 'NOT_JOINED');
    await expect(guest.send('send', { body: 'after deadline' }), 'NOT_JOINED');
    await assert.rejects(readChatV2Snapshot(config, expSeat, () => assert.fail('Expired history sent')), { code: 'ROOM_ENDED' });
    await assert.rejects(saveChatV2Message(config, expSeat, 'after deadline'), { code: 'ROOM_ENDED' });
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM public.chat_v2_messages WHERE room_id = $1', [expiring])).rows[0].count, 1);
    const list = await (await fetch(b + '/api/chat/v2/rooms')).json();
    assert.equal(list.data.rooms.length, 4);
    assert.ok(list.data.rooms.every(room => room.id !== expiring && room.id !== stopped));
    assert.notEqual(await create('deadline'), expiring);

    cli('delete', stopped, 1, 'wrong\n');
    assert.equal((await state(stopped)).reason, 'admin');
    const deleted = cli('delete', stopped, 0, `delete chat_v2_development/${stopped}\n`);
    assert.match(deleted, /"deleted":/);
    const counts = await pool.query(`SELECT
      (SELECT count(*)::int FROM public.chat_v2_rooms WHERE id = $1) AS rooms,
      (SELECT count(*)::int FROM public.chat_v2_seats WHERE room_id = $1) AS seats,
      (SELECT count(*)::int FROM public.chat_v2_messages WHERE room_id = $1) AS messages,
      (SELECT count(*)::int FROM public.chat_v2_password_attempts WHERE room_id = $1) AS attempts`, [stopped]);
    assert.deepEqual(counts.rows, [{ rooms: 0, seats: 0, messages: 0, attempts: 0 }]);
    assert.equal((await state(untouched)).reason, null);
    assert.equal((await state(expiring)).reason, 'expired');
    await pool.query(`UPDATE public.chat_v2_rooms SET created_at = now() - interval '61 seconds',
      ends_at = now() - interval '1 second' WHERE id = $1`, [newAdmin]);
    assert.equal((await state(newAdmin)).reason, null);
    assert.equal((await (await fetch(b + '/api/chat/v2/rooms')).json()).data.rooms.length, 4);
    assert.equal((await state(newAdmin)).reason, 'expired');
    console.log('PASS expiry, cross-process end notifications, seat release, capacity reuse, CLI guards and scoped deletion');
  } finally {
    for (const socket of sockets) socket.terminate();
    try {
      for (const table of ['password_attempts', 'messages', 'seats']) {
        await pool.query(`DELETE FROM public.chat_v2_${table}
          WHERE room_id IN (SELECT id FROM public.chat_v2_rooms WHERE left(name, length($1)) = $1)`, [prefix]);
      }
      await pool.query('DELETE FROM public.chat_v2_rooms WHERE left(name, length($1)) = $1', [prefix]);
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
