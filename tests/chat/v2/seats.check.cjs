'use strict';

const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');
const express = require('express');
const WebSocket = require('ws');
const { createChatV2Config } = require('../../../dist/src/apps/chat/v2/chatV2Config.js');
const { createChatV2Router } = require('../../../dist/src/apps/chat/v2/chatV2Router.js');
const { attachChatV2 } = require('../../../dist/src/apps/chat/v2/chatV2Socket.js');

const password = ' secret with spaces ';
const token = () => randomBytes(32).toString('base64url');
const configFor = origin => createChatV2Config({
  NODE_ENV: 'test', CHAT_V2_ENABLED: 'true', CHAT_V2_ALLOWED_ORIGINS: origin,
  CHAT_V2_DATABASE_URL: process.env.CHAT_V2_DATABASE_URL, CHAT_V2_SOURCE_KEY: process.env.CHAT_V2_SOURCE_KEY,
});

async function serve() {
  const app = express();
  app.set('view engine', 'ejs');
  const server = createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const config = configFor(origin);
  app.use(createChatV2Router(config));
  const stop = attachChatV2(server, app, config);
  process.on('message', async () => {
    await Promise.all([stop(), new Promise(resolve => server.close(resolve))]);
    process.disconnect();
  });
  process.send({ origin, instanceId: randomUUID() });
}

async function start(children, settings = {}) {
  const child = fork(__filename, ['--serve'], {
    execArgv: ['--use-system-ca'], windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, ...settings },
  });
  child.chatLogs = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { child.chatLogs += chunk; });
  children.push(child);
  const [ready] = await once(child, 'message', { signal: AbortSignal.timeout(15000) });
  assert.match(ready.instanceId, /^[0-9a-f-]{36}$/);
  assert.ok(children.filter(other => other !== child).every(other => other.instanceId !== ready.instanceId));
  child.instanceId = ready.instanceId;
  console.log('Chat V2 test instance', ready.instanceId);
  return ready.origin;
}

async function connect(origin, sockets, headers, timeoutMs = 5000) {
  const ws = new WebSocket(origin.replace(/^http/, 'ws') + '/socket.io/chat-v2/?EIO=4&transport=websocket', { origin, headers });
  sockets.push(ws);
  ws.on('error', () => {});
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error('Socket handshake timeout'));
    }, timeoutMs);
    ws.once('unexpected-response', (_request, response) => {
      clearTimeout(timer);
      response.resume();
      ws.terminate();
      reject(new Error('Socket Upgrade HTTP ' + response.statusCode));
    });
    ws.on('message', function handshake(buffer) {
      const message = String(buffer);
      if (message.startsWith('0')) ws.send('40/chat/v2,');
      if (message === '2') ws.send('3');
      if (message.startsWith('40/chat/v2,')) {
        clearTimeout(timer);
        ws.removeListener('message', handshake);
        ws.on('message', data => { if (String(data) === '2') ws.send('3'); });
        resolve();
      }
    });
  });
  let id = 0;
  const events = [];
  ws.on('message', raw => {
    const frame = String(raw);
    if (frame.startsWith('42/chat/v2,[')) events.push({ event: JSON.parse(frame.slice('42/chat/v2,'.length)), bytes: Buffer.byteLength(frame) });
  });
  return {
    ws, events,
    emit: (action, payload) => ws.send('42/chat/v2,' + (++id) + JSON.stringify(['chat:v2:' + action, payload])),
    send: (action, payload) => new Promise((resolve, reject) => {
      const sequence = ++id;
      const prefix = '43/chat/v2,' + sequence;
      const signal = AbortSignal.timeout(12000);
      const cleanup = () => ws.removeListener('message', onMessage);
      function onMessage(data) {
        const text = String(data);
        if (!text.startsWith(prefix + '[')) return;
        cleanup();
        resolve(JSON.parse(text.slice(prefix.length))[0]);
      }
      signal.addEventListener('abort', () => { cleanup(); reject(new Error(action + ' ACK timeout')); }, { once: true });
      ws.on('message', onMessage);
      ws.send('42/chat/v2,' + sequence + JSON.stringify(['chat:v2:' + action, payload]));
    }),
  };
}

async function run() {
  const url = new URL(process.env.CHAT_V2_DATABASE_URL);
  assert.equal(url.hostname, process.env.CHAT_V2_TEST_HOST);
  assert.equal(url.pathname, '/chat_v2_development');
  const config = configFor('http://127.0.0.1:3000');
  const pool = config.databasePool();
  const children = [];
  const sockets = [];
  const roomIds = [];
  const prefix = 'seat-test-' + randomUUID();
  const expect = async (pending, code) => {
    const response = await pending;
    assert.equal(response.success, !code, response.error?.code);
    if (code) assert.equal(response.error.code, code);
    return response.data;
  };
  try {
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM public.chat_v2_rooms')).rows[0].count, 0);
    const [a, b] = await Promise.all([start(children), start(children)]);
    for (const name of [prefix + '-a', prefix + '-b']) {
      const response = await fetch(a + '/api/chat/v2/rooms', { method: 'POST',
        headers: { 'content-type': 'application/json', origin: a }, body: JSON.stringify({ name, password, durationMinutes: 60 }) });
      assert.equal(response.status, 201);
      roomIds.push((await response.json()).data.room.id);
    }
    const [roomId, other] = roomIds;
    const payload = (credential, room = roomId) => ({ roomId: room, token: credential, password });
    const first = await connect(a, sockets);
    await expect(first.send('history', {}), 'NOT_JOINED');
    await expect(first.send('send', { body: 'blocked' }), 'NOT_JOINED');
    for (const invalid of [undefined, ' '.repeat(8), '1234567', 'x'.repeat(65)]) {
      await expect(first.send('join', { ...payload(token()), password: invalid }), 'INVALID_INPUT');
    }
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM public.chat_v2_password_attempts')).rows[0].count, 0);
    const credential = token();
    const seat = await expect(first.send('join', payload(credential)));
    assert.equal(seat.roomId, roomId);
    assert.match(seat.seatId, /^\d+$/);
    assert.equal(seat.generation, '1');
    assert.deepEqual(Object.keys(seat).sort(), ['cursor', 'endsAt', 'generation', 'messages', 'roomId', 'seatId', 'serverNow']);
    assert.equal(seat.cursor, '0');
    assert.deepEqual(seat.messages, []);
    const hash = (await pool.query('SELECT token_hash FROM public.chat_v2_seats WHERE id = $1', [seat.seatId])).rows[0].token_hash;
    assert.ok(hash.equals(createHash('sha256').update(Buffer.from(credential, 'base64url')).digest()));
    await expect(first.send('join', payload(token(), other)), 'ALREADY_JOINED');
    const another = await connect(b, sockets);
    await expect(another.send('join', payload(credential, other)), 'ALREADY_JOINED');
    await expect(another.send('resume', { roomId: other, token: credential }), 'SEAT_INVALID');
    for (let i = 0; i < 3; i++) {
      const tab = await connect(a, sockets);
      await expect(tab.send('join', payload(token())));
      tab.ws.close();
    }
    const [fifth, sixth] = await Promise.all([connect(a, sockets), connect(b, sockets)]);
    const race = await Promise.all([fifth.send('join', payload(token())), sixth.send('join', payload(token()))]);
    assert.deepEqual(race.map(item => item.success).sort(), [false, true]);
    assert.equal(race.find(item => !item.success).error.code, 'ROOM_FULL');
    const unjoined = race[0].success ? sixth : fifth;
    await expect(unjoined.send('join', payload(token())), 'ROOM_FULL');
    const resumedTab = await connect(b, sockets);
    const resumed = await expect(resumedTab.send('resume', { roomId, token: credential }));
    assert.equal(resumed.seatId, seat.seatId);
    assert.equal(resumed.generation, '2');
    // Polling may already have fenced and disconnected this socket before
    // the old tab attempts to leave. Either route must report the old generation.
    const stale = async () => {
      for (let i = 0; i < 60; i++) {
        if (first.events.some(({ event }) => event[0] === 'chat:v2:error' && event[1].code === 'STALE_CONNECTION')) return;
        await delay(100);
      }
      assert.fail('Missing stale connection notification');
    };
    if (first.ws.readyState === WebSocket.OPEN) await Promise.race([expect(first.send('leave', {}), 'STALE_CONNECTION'), stale()]);
    else await stale();
    assert.equal((await pool.query('SELECT released_at FROM public.chat_v2_seats WHERE id = $1', [seat.seatId])).rows[0].released_at, null);

    for (let i = 0; i < 5; i++) {
      const tab = i % 2 ? another : unjoined;
      await expect(tab.send('join', { ...payload(token()), password: password.trim() }), 'PASSWORD_MISMATCH');
    }
    await expect(another.send('join', payload(token())), 'RATE_LIMITED');
    resumedTab.ws.close();
    const recoveredTab = await connect(a, sockets);
    assert.equal((await expect(recoveredTab.send('resume', { roomId, token: credential }))).generation, '3');
    assert.deepEqual(await expect(recoveredTab.send('leave', {})), { released: true });
    await expect(another.send('resume', { roomId, token: credential }), 'SEAT_INVALID');
    await expect(another.send('join', payload(token())), 'RATE_LIMITED');
    await pool.query("UPDATE public.chat_v2_password_attempts SET failed_at = now() - interval '61 seconds' WHERE room_id = $1", [roomId]);
    const replacement = await expect(another.send('join', payload(token())));
    assert.notEqual(replacement.seatId, seat.seatId);
    const seats = await pool.query('SELECT slot FROM public.chat_v2_seats WHERE room_id = $1 AND released_at IS NULL ORDER BY slot', [roomId]);
    assert.deepEqual(seats.rows.map(row => row.slot), [1, 2, 3, 4, 5]);
    const lock = await pool.connect();
    try {
      await lock.query('BEGIN');
      await lock.query('SELECT id FROM public.chat_v2_guard WHERE id = 1 FOR UPDATE');
      await expect(another.send('leave', {}), 'DB_UNAVAILABLE');
      assert.equal((await lock.query('SELECT released_at FROM public.chat_v2_seats WHERE id = $1', [replacement.seatId])).rows[0].released_at, null);
    } finally {
      try { await lock.query('ROLLBACK'); }
      finally { lock.release(); }
    }
    const closed = sockets.filter(ws => ws.readyState !== WebSocket.CLOSED).map(ws => {
      const done = once(ws, 'close', { signal: AbortSignal.timeout(5000) });
      ws.terminate();
      return done;
    });
    await Promise.all(closed);
    const afterFailure = await connect(b, sockets);
    const replacementToken = token();
    // A full room remains full after the failed leave and the connection closing.
    await expect(afterFailure.send('join', payload(replacementToken)), 'ROOM_FULL');
    await pool.query("UPDATE public.chat_v2_rooms SET ended_at = now(), end_reason = 'admin' WHERE id = $1", [roomId]);
    await expect(afterFailure.send('join', payload(token())), 'ROOM_ENDED');
    await expect(afterFailure.send('resume', { roomId, token: credential }), 'ROOM_ENDED');
    console.log('PASS: cross-process 5-seat race, retained seats, fencing, explicit leave, and shared password throttling');
  } finally {
    for (const ws of sockets) ws.terminate();
    try {
      await pool.query('DELETE FROM public.chat_v2_password_attempts WHERE room_id = ANY($1::bigint[])', [roomIds]);
      await pool.query('DELETE FROM public.chat_v2_seats WHERE room_id = ANY($1::bigint[])', [roomIds]);
      await pool.query('DELETE FROM public.chat_v2_rooms WHERE id = ANY($1::bigint[]) AND name IN ($2, $3)', [roomIds, prefix + '-a', prefix + '-b']);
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

module.exports = { configFor, start, connect, token };
if (require.main === module) (process.argv.includes('--serve') ? serve() : run()).catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : error.code ?? error.message);
  process.exitCode = 1;
});
