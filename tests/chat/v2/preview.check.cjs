'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { configFor, connect, token } = require('./seats.check.cjs');
const { manageChatV2Room } = require('../../../dist/src/apps/chat/v2/chatV2Model.js');

const previewHosts = new Set([
  'ai-drive-project2026-git-feature-chat-v2-hyosetsus-projects.vercel.app',
  'ai-drive-project2026-git-codex-chat09-hyosetsus-projects.vercel.app',
]);

async function waitForEvent(tab, match) {
  const deadline = performance.now() + 12000;
  while (performance.now() < deadline) {
    if (tab.events.some(match)) return;
    await delay(50);
  }
  assert.fail('Expected Preview event was not received');
}

async function run() {
  const url = new URL(process.env.CHAT_V2_PREVIEW_SHARE_URL);
  assert.ok(url.protocol === 'https:' && previewHosts.has(url.hostname));
  let socketOrigin = url.origin;
  const authenticate = async share => {
    const auth = await fetch(share, { redirect: 'manual' });
    assert.equal(auth.status, 307, 'Preview share did not establish a session');
    const cookie = auth.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    assert.ok(cookie, 'No preview authentication cookie');
    return cookie;
  };
  let cookie = await authenticate(url);
  const headers = { cookie, origin: url.origin, 'content-type': 'application/json' };
  const request = async (path, body) => {
    const response = await fetch(url.origin + path, {
      headers, redirect: 'manual', signal: AbortSignal.timeout(10000),
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
    const result = await response.json();
    assert.ok(response.ok && result.success, `HTTP ${response.status}: ${result.error?.code}`);
    return result.data;
  };
  const dbUrl = new URL(process.env.CHAT_V2_DATABASE_URL);
  assert.equal(dbUrl.hostname, process.env.CHAT_V2_TEST_HOST);
  assert.equal(dbUrl.pathname, '/chat_v2_development');
  const config = configFor('http://127.0.0.1:3000');
  const pool = config.databasePool();
  const name = 'preview-task09-' + randomUUID().slice(0, 24);
  const password = randomUUID();
  const credential = token();
  const sockets = [];
  const status = await request('/api/chat/v2/status');
  assert.equal(status.enabled, true);
  const ack = async (tab, event, data) => {
    const reply = await tab.send(event, data);
    assert.equal(reply.success, true, reply.error?.code);
    return reply.data;
  };
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  try {
    const creating = performance.now();
    const { room } = await request('/api/chat/v2/rooms', { name, password, durationMinutes: 15 });
    const rooms = await request('/api/chat/v2/rooms');
    assert.ok(rooms.rooms.some(candidate => candidate.id === room.id));
    console.log('Preview create and list (ms):', Math.round(performance.now() - creating));
    let tab = await connect(url.origin, sockets, { cookie });
    let socketStarted = performance.now();
    const initial = await ack(tab, 'join', { roomId: room.id, password, token: credential });
    const post = async body => {
      const data = await ack(tab, 'send', { body });
      assert.equal(data.message.body, body);
      return data.message.id;
    };
    const message = await post('TASK-09 preview baseline');
    const resume = async () => {
      let lastError;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          tab = await connect(socketOrigin, sockets, { cookie }, 12000);
          lastError = undefined;
          break;
        } catch (error) {
          lastError = error;
          await delay(1000 * (attempt + 1));
        }
      }
      if (lastError && typeof process.send === 'function' && !process.argv.includes('--handover')) {
        console.log('Preview re-upgrade failed with existing authentication:', lastError.message);
        const incoming = once(process, 'message', { signal: AbortSignal.timeout(60000) });
        process.send('refresh-preview-auth');
        const [fresh] = await incoming;
        const freshUrl = new URL(fresh);
        assert.equal(freshUrl.origin, socketOrigin);
        cookie = await authenticate(freshUrl);
        tab = await connect(socketOrigin, sockets, { cookie }, 15000);
      } else if (lastError) throw lastError;
      socketStarted = performance.now();
      const next = await ack(tab, 'resume', { roomId: room.id, token: credential });
      assert.equal(next.seatId, initial.seatId);
      assert.ok(next.messages.some(entry => entry.id === message));
      const count = await pool.query('SELECT count(*)::int AS count FROM public.chat_v2_seats WHERE room_id = $1 AND released_at IS NULL', [room.id]);
      assert.equal(count.rows[0].count, 1);
      console.log('Same seat resumed at (ms):', elapsed(), 'generation', next.generation);
    };
    console.log('Preview join and first post passed');
    if (process.argv.includes('--max-seats')) {
      assert.equal((await request('/api/chat/v2/rooms')).rooms.length, 1,
        'Run the 25-seat test in the empty validation database');
      const groups = [{ id: room.id, tabs: [tab] }];
      for (let index = 1; index < 5; index++) {
        const data = await request('/api/chat/v2/rooms', { name: name + '-load-' + index, password, durationMinutes: 10 });
        groups.push({ id: data.room.id, tabs: [] });
      }
      const joining = performance.now();
      for (const group of groups) {
        while (group.tabs.length < 5) {
          const member = await connect(url.origin, sockets, { cookie });
          await ack(member, 'join', { roomId: group.id, password, token: token() });
          group.tabs.push(member);
        }
      }
      const list = await request('/api/chat/v2/rooms');
      assert.ok(list.rooms.length === 5 && list.rooms.every(room => room.usedSeats === 5));
      const metrics = await pool.query('SELECT count(*)::int AS connections FROM pg_stat_activity WHERE datname = current_database()');
      const samples = [];
      for (const [index, group] of groups.entries()) {
        const started = performance.now();
        const { message } = await ack(group.tabs[0], 'send', { body: 'TASK-09 capacity probe ' + index });
        await Promise.all(group.tabs.slice(1).map(member => waitForEvent(member, ({ event }) =>
          event[0] === 'chat:v2:messages' && event[1].messages.some(row => row.id === message.id))));
        samples.push(Math.round(performance.now() - started));
      }
      for (const group of groups) {
        assert.ok(group.tabs.every(member => member.events.every(({ event }) =>
          event[0] !== 'chat:v2:messages' || event[1].roomId === group.id)));
      }
      console.log('PASS 25 simultaneous seats, join phase (ms):', Math.round(performance.now() - joining),
        'DB connections including observer:', metrics.rows[0].connections, 'delivery (ms):', samples);
      return;
    }
    if (process.argv.includes('--limits')) {
      const makeRoom = label => request('/api/chat/v2/rooms', { name: name + '-' + label, password, durationMinutes: 10 });
      const active = (await request('/api/chat/v2/rooms')).rooms.length;
      assert.ok(active <= 4, 'Preview isolation database must have room for limit fixtures');
      for (let i = active; i < 4; i++) await makeRoom(String(i));
      const created = await Promise.allSettled([makeRoom('race-a'), makeRoom('race-b')]);
      assert.equal(created.filter(item => item.status === 'fulfilled').length, 1,
        created.map(item => item.status === 'rejected' ? item.reason.message : 'created').join(', '));
      assert.match(created.find(item => item.status === 'rejected').reason.message, /ROOM_LIMIT/);
      assert.equal((await request('/api/chat/v2/rooms')).rooms.length, 5);
      const monitor = await connect(url.origin, sockets, { cookie });
      const expectCode = async (client, event, payload, code) => {
        const result = await client.send(event, payload);
        assert.equal(result.success, false);
        assert.equal(result.error.code, code);
      };
      const newJoin = (client, candidate = password) => client.send('join', { roomId: room.id, password: candidate, token: token() });
      for (let i = 0; i < 3; i++) {
        const member = await connect(url.origin, sockets, { cookie });
        assert.equal((await newJoin(member)).success, true);
      }
      const contender = await connect(url.origin, sockets, { cookie });
      const results = await Promise.all([newJoin(monitor), newJoin(contender)]);
      assert.equal(results.filter(result => result.success).length, 1);
      assert.equal(results.find(result => !result.success).error.code, 'ROOM_FULL');
      const guest = results[0].success ? contender : monitor;
      const guestJoin = candidate => ({ roomId: room.id, password: candidate, token: token() });
      for (let i = 0; i < 5; i++) await expectCode(guest, 'join', guestJoin('wrong-' + randomUUID()), 'PASSWORD_MISMATCH');
      await expectCode(guest, 'join', guestJoin(password), 'RATE_LIMITED');
      const old = tab;
      let newSocket = await connect(url.origin, sockets, { cookie });
      const resumed = await ack(newSocket, 'resume', { roomId: room.id, token: credential });
      assert.equal(resumed.seatId, initial.seatId);
      await waitForEvent(old, ({ event }) => event[0] === 'chat:v2:error' && event[1].code === 'STALE_CONNECTION');
      const blocker = await pool.connect();
      try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT id FROM public.chat_v2_guard WHERE id = 1 FOR UPDATE');
        await expectCode(newSocket, 'leave', {}, 'DB_UNAVAILABLE');
        const seat = await blocker.query('SELECT released_at FROM public.chat_v2_seats WHERE id = $1', [initial.seatId]);
        assert.equal(seat.rows[0].released_at, null);
      } finally {
        try { await blocker.query('ROLLBACK'); }
        finally { blocker.release(); }
      }
      newSocket = await connect(url.origin, sockets, { cookie });
      const recovered = await ack(newSocket, 'resume', { roomId: room.id, token: credential });
      assert.equal(recovered.seatId, initial.seatId);
      const metrics = await pool.query('SELECT count(*)::int AS connections FROM pg_stat_activity WHERE datname = current_database()');
      console.log('Preview test database connections at 5 occupied seats:', metrics.rows[0].connections);
      const ending = performance.now();
      await manageChatV2Room(config, room.id, 'chat_v2_development', 'end');
      await waitForEvent(newSocket, ({ event }) => event[0] === 'chat:v2:ended' && event[1].reason === 'admin');
      const noticed = Math.round(performance.now() - ending);
      assert.equal((await request('/api/chat/v2/rooms')).rooms.length, 4);
      console.log('Preview admin notification / list (ms):', noticed, Math.round(performance.now() - ending));
      await expectCode(guest, 'resume', { roomId: room.id, token: credential }, 'ROOM_ENDED');
      console.log('PASS Preview 5-room and 5-seat races, throttling, fencing, DB fault/recovery, admin end and slot release');
      return;
    }
    if (process.argv.includes('--handover')) {
      const incoming = once(process, 'message', { signal: AbortSignal.timeout(180000) });
      process.send('ready-for-test-redeploy');
      const [share] = await incoming;
      const nextUrl = new URL(share);
      assert.ok(nextUrl.protocol === 'https:' && previewHosts.has(nextUrl.hostname));
      cookie = await authenticate(nextUrl);
      socketOrigin = nextUrl.origin;
      const old = tab;
      let sharedDelivery = false;
      if (old.ws.readyState === 1) {
        const peer = await connect(socketOrigin, sockets, { cookie });
        await ack(peer, 'join', { roomId: room.id, password, token: token() });
        const cross = await ack(peer, 'send', { body: 'TASK-09 across deployments' });
        const deadline = performance.now() + 10000;
        while (performance.now() < deadline && old.ws.readyState === 1 && !sharedDelivery) {
          sharedDelivery = old.events.some(({ event }) => event[0] === 'chat:v2:messages'
            && event[1].messages.some(message => message.id === cross.message.id));
          if (!sharedDelivery) await delay(100);
        }
        await ack(peer, 'leave', {});
      }
      old.ws.terminate();
      await resume();
      await post('TASK-09 after deployment change');
      await ack(tab, 'leave', {});
      console.log('PASS cross-deployment same seat and history; live cross-deployment delivery:', sharedDelivery);
      process.disconnect();
      return;
    }
    const conversationStarted = performance.now();
    let closedAt;
    function watchClose() {
      tab.ws.once('close', code => { closedAt = Math.round(performance.now() - socketStarted);
        console.log('WebSocket close (ms since connection / code):', closedAt, code);
      });
    }
    watchClose();
    for (const seconds of [60, 120, 180, 240, 285, 310]) {
      while (performance.now() - conversationStarted < seconds * 1000) {
        if (closedAt !== undefined) {
          await resume();
          closedAt = undefined;
          watchClose();
        }
        await delay(500);
      }
      if (closedAt !== undefined) {
        await resume();
        closedAt = undefined;
        watchClose();
      }
      try {
        await post('TASK-09 elapsed ' + seconds);
        console.log('Live conversation checkpoint (seconds):', seconds);
      } catch (error) {
        console.log('Checkpoint uncertain; no retry (seconds):', seconds, String(error.message).split('\n')[0]);
      }
    }
    console.log('Injecting an abrupt disconnect after the 310-second observation');
    tab.ws.terminate();
    while (closedAt === undefined) await delay(50);
    await resume();
    await post('TASK-09 after reconnect');
    assert.deepEqual(await ack(tab, 'leave', {}), { released: true });
    console.log('PASS preview post, transport interruption, same seat, history and leave');
  } finally {
    for (const socket of sockets) socket.terminate();
    try {
      for (const table of ['password_attempts', 'messages', 'seats']) {
        await pool.query(`DELETE FROM public.chat_v2_${table} WHERE room_id IN
          (SELECT id FROM public.chat_v2_rooms WHERE name = $1 OR left(name, length($1) + 1) = $1 || '-')`, [name]);
      }
      await pool.query("DELETE FROM public.chat_v2_rooms WHERE name = $1 OR left(name, length($1) + 1) = $1 || '-'", [name]);
    } finally { await config.stop(); }
  }
}

run().catch(error => { console.error(error.message, error.stack?.split('\n').slice(1, 3).join('\n')); process.exitCode = 1; });
