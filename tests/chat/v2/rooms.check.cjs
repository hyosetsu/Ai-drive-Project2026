'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { promisify } = require('node:util');
const { configFor, start } = require('./seats.check.cjs');

function requestAt(origin) {
  return {
    get: () => fetch(origin + '/api/chat/v2/rooms'),
    post: (body, headers = {}) => fetch(origin + '/api/chat/v2/rooms', {
      method: 'POST', headers: { 'content-type': 'application/json', origin, ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  };
}

async function check() {
  const url = process.env.CHAT_V2_DATABASE_URL;
  assert.ok(url && process.env.CHAT_V2_TEST_HOST && new URL(url).hostname === process.env.CHAT_V2_TEST_HOST);
  const prefix = 'test-' + randomUUID().slice(0, 8) + '-';
  const password = ' a-secret ';
  const v1Live = process.argv.includes('--v1-live');
  const duration = v1Live ? 60 : 1;
  const room = (label, durationMinutes = duration) => ({ name: prefix + label, password, durationMinutes });
  const children = [];
  const config = configFor('http://127.0.0.1');
  const pool = config.databasePool();
  const expect = async (response, status, code) => {
    const reply = await response;
    const body = await reply.json();
    assert.equal(reply.status, status, JSON.stringify(body.error));
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.equal(body.success, status < 300);
    if (code) assert.equal(body.error.code, code);
    return body.data;
  };
  try {
    const [a, b, broken] = (await Promise.all([start(children), start(children),
      start(children, { CHAT_V2_DATABASE_URL: '' })])).map(requestAt);
    assert.equal((await expect(a.get(), 200)).rooms.length, 0, 'Use the empty isolated validation database');
    await expect(broken.get(), 503, 'DB_UNAVAILABLE');
    await expect(a.post(room('origin'), { origin: 'https://example.invalid' }), 403, 'ORIGIN_DENIED');
    await expect(a.post(room('form'), { 'content-type': 'text/plain' }), 400, 'INVALID_INPUT');
    await expect(a.post('{"name":'), 400, 'INVALID_INPUT');
    await expect(a.post('x'.repeat(32769)), 413, 'PAYLOAD_TOO_LARGE');
    for (const input of [{ name: ' ' }, { name: 'a'.repeat(51) }, { password: '1234567' },
      { password: 'a'.repeat(65) }, { password: ' '.repeat(8) }, { password: 'abcdefg\u0000' },
      { name: '\ud800' }, { durationMinutes: 0 }, { durationMinutes: 61 }, { durationMinutes: 1.5 },
      { durationMinutes: '1' }, { extra: 1 }]) {
      await expect(a.post({ ...room('invalid'), ...input }), 400, 'INVALID_INPUT');
    }
    await expect(a.post({}), 400, 'INVALID_INPUT');
    const same = room('same');
    const duplicate = await Promise.all([a.post(same), b.post({ ...same, name: ' ' + same.name + ' ' })]);
    assert.deepEqual(duplicate.map(response => response.status).sort(), [201, 409]);
    const created = await expect(duplicate.find(response => response.status === 201), 201);
    await expect(duplicate.find(response => response.status === 409), 409, 'ROOM_NAME_EXISTS');
    assert.match(created.room.id, /^\d+$/);
    assert.equal(created.room.name, same.name);
    assert.equal(created.room.usedSeats, 0);
    assert.equal(Date.parse(created.room.endsAt) - Date.parse(created.serverNow), duration * 60000);
    assert.deepEqual(Object.keys(created.room).sort(), ['endsAt', 'id', 'name', 'usedSeats']);
    const saved = await pool.query('SELECT password_hash FROM public.chat_v2_rooms WHERE id = $1', [created.room.id]);
    assert.ok(/^scrypt\$32768\$8\$3\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/.test(saved.rows[0].password_hash),
      'Stored hash uses the configured scrypt format');
    const long = await expect(a.post(room('long', 60)), 201);
    assert.equal(Date.parse(long.room.endsAt) - Date.parse(long.serverNow), 3600000);
    await expect(a.post(room('third')), 201);
    await expect(a.post(room('fourth')), 201);
    const started = performance.now();
    const final = await Promise.all([a.post(room('fifth-a')), b.post(room('fifth-b'))]);
    assert.deepEqual(final.map(response => response.status).sort(), [201, 409]);
    await expect(final.find(response => response.status === 409), 409, 'ROOM_LIMIT');
    await expect(final.find(response => response.status === 201), 201);
    const visible = await expect(b.get(), 200);
    assert.equal(visible.rooms.length, 5);
    assert.ok(visible.rooms.every((item, i, rows) => item.usedSeats === 0 && (!i || BigInt(rows[i - 1].id) < BigInt(item.id))));
    console.log('Simultaneous creation and visibility across connections:', Math.round(performance.now() - started), 'ms');
    await pool.query(`UPDATE public.chat_v2_rooms SET created_at = now() - interval '2 minutes',
      ends_at = now() - interval '1 minute' WHERE id = $1`, [created.room.id]);
    assert.equal((await expect(b.get(), 200)).rooms.length, 4);
    await expect(b.post(same), 201);
    assert.equal((await expect(a.get(), 200)).rooms.length, 5);
    if (v1Live) {
      const v1 = new URL(url);
      assert.equal(v1.pathname, '/chat_v2_development');
      v1.pathname = '/chat_development';
      v1.searchParams.set('sslmode', 'verify-full');
      const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'tests/chat/local.check.ts'], {
        env: { ...process.env, DATABASE_URL: v1.href, CHAT_TEST_HOST: v1.hostname,
          CHAT_TEST_DATABASE: 'chat_development', NODE_OPTIONS: '--use-system-ca' },
        timeout: 120000, windowsHide: true,
      });
      assert.match(stdout, /Two Chrome tabs: bidirectional delivery/);
      assert.equal((await expect(a.get(), 200)).rooms.length, 5);
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM public.chat_v2_messages')).rows[0].count, 0);
      console.log('PASS V1 real-DB Chrome chat while V2 has five rooms; no V1 messages in V2');
    }
  } finally {
    try { await pool.query('DELETE FROM public.chat_v2_rooms WHERE left(name, length($1)) = $1', [prefix]); }
    finally {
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
  console.log('Chat V2 rooms checks passed');
}

check().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : { code: error.code });
  process.exitCode = 1;
});
