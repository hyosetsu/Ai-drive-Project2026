'use strict';

const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const http = require('node:http');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

function serve() {
  const Module = require('node:module');
  const load = Module._load;
  let privateImports = 0;
  if (!process.env.DATABASE_URL) {
    Module._load = function (name, ...args) {
      if (name === 'pg' || name === '@google/genai' || /(?:^|[\\/])db(?:\.js)?$/.test(name)) {
        privateImports++;
        throw new Error('Unexpected DB or AI initialization');
      }
      return load.call(this, name, ...args);
    };
  }
  process.on('message', message => {
    if (message === 'stats') process.send({ privateImports });
    if (message === 'stop') {
      process.disconnect();
      process.emit('SIGTERM');
    }
  });
  require('../../dist/index.js');
}

async function withApp(settings, run) {
  const port = 33214;
  const origin = `http://127.0.0.1:${port}`;
  const env = { ...process.env, PORT: String(port), CHAT_ALLOWED_ORIGINS: origin,
    DOTENV_CONFIG_PATH: path.join(tmpdir(), `chat-disabled-${randomUUID()}.env`),
    NODE_USE_SYSTEM_CA: '1', AI_DEMO_ENABLED: 'false', AI_V2_DEMO_ENABLED: 'false' };
  delete env.CHAT_ENABLED;
  delete env.AI_PREVIEW_ENABLED;
  delete env.AI_V2_PREVIEW_ENABLED;
  Object.assign(env, settings);
  const child = fork(__filename, ['--serve'], { env, execArgv: [], stdio: ['ignore', 'pipe', 'ignore', 'ipc'] });
  let listening = false;
  child.stdout.on('data', chunk => { if (String(chunk).includes('Server started:')) listening = true; });
  const send = (route, options) => fetch(origin + route, { redirect: 'manual', signal: AbortSignal.timeout(5000), ...options });
  try {
    for (let i = 0; !listening && i < 100; i++) {
      assert.equal(child.exitCode, null, 'Fixture server exited');
      await sleep(100);
    }
    assert.ok(listening, 'Fixture server did not start');
    await run({ send, child, port, origin });
  } finally {
    if (child.connected) {
      const ended = once(child, 'exit');
      child.send('stop');
      assert.deepEqual(await ended, [0, null]);
    }
  }
}

function socketRejected(port, origin) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: '/socket.io/?EIO=4&transport=websocket',
      headers: { Origin: origin, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' } }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    req.once('upgrade', (_response, socket) => { socket.destroy(); reject(new Error('Unexpected upgrade')); });
    req.once('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('Upgrade timeout')));
    req.end();
  });
}

const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function run() {
  for (const flag of ['false', undefined]) {
    await withApp({ DATABASE_URL: '', ...(flag && { CHAT_ENABLED: flag }) }, async ({ send, child, port, origin }) => {
      const page = await send('/chat');
      assert.equal(page.status, 200);
      assert.match(await page.text(), /現在利用できません/);
      const status = await send('/api/chat/status');
      assert.equal(status.status, 503);
      assert.equal((await status.json()).error.code, 'CHAT_DISABLED');
      assert.ok([400, 403].includes(await socketRejected(port, origin)));
      const stopped = await send('/api/ai/v2/conversations', json('POST', { prompt: 'fixture' }));
      assert.equal(stopped.status, 503);
      assert.equal((await stopped.json()).error.code, 'DEMO_DISABLED');
      const reply = once(child, 'message', { signal: AbortSignal.timeout(5000) });
      child.send('stats');
      assert.deepEqual((await reply)[0], { privateImports: 0 });
    });
  }
  console.log('Disabled and unset: stopped page, HTTP 503, rejected WebSocket and zero DB/SDK imports');

  const { DATABASE_URL, CHAT_TEST_DATABASE, CHAT_TEST_HOST } = process.env;
  assert.ok(DATABASE_URL && CHAT_TEST_DATABASE && CHAT_TEST_HOST);
  const url = new URL(DATABASE_URL);
  assert.match(CHAT_TEST_DATABASE, /^chat_(?:development|test)(?:_[a-z0-9]+)*$/);
  assert.equal(url.hostname, CHAT_TEST_HOST);
  assert.equal(url.pathname, `/${CHAT_TEST_DATABASE}`);
  const { Client } = require('pg');
  const db = new Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 10000, query_timeout: 10000 });
  const marker = `chat regression ${randomUUID()}`;
  let cleanup = false;
  try {
    await db.connect();
    const identity = await db.query('SELECT current_database() AS name, pg_try_advisory_lock(2026, 5002) AS locked');
    assert.deepEqual(identity.rows, [{ name: CHAT_TEST_DATABASE, locked: true }]);
    cleanup = true;
    await withApp({ DATABASE_URL, CHAT_ENABLED: 'true' }, async ({ send }) => {
      for (const route of ['/', '/todo', '/db-sample', '/db-sample/new', '/ai', '/ai/v2/', '/chat']) {
        const response = await send(route, { redirect: 'follow' });
        assert.equal(response.status, 200, route);
        assert.match(response.headers.get('content-type'), /text\/html/);
        assert.equal(/postgres(?:ql)?:\/\/|DATABASE_URL|owner_token/.test(await response.text()), false,
          `Internal connection data on ${route}`);
      }
      for (const [route, options] of [ ['/api/ai/history'], ['/api/ai/ask', json('POST', { question: 'fixture' })],
        ['/api/ai/v2/conversations'], ['/api/ai/v2/conversations/1/turns'], ['/api/ai/v2/conversations', json('POST', { prompt: 'fixture' })] ]) {
        const response = await send(route, options);
        assert.equal(response.status, 503, route);
        assert.equal((await response.json()).error.code, 'DEMO_DISABLED');
      }
      const ordinary404 = await send('/__chat_regression_not_found__');
      assert.equal(ordinary404.status, 404);
      assert.match(ordinary404.headers.get('content-type'), /text\/html/);
      for (const route of ['/api/v1/todos/unknown', '/api/chat/history']) {
        const response = await send(route);
        assert.equal(response.status, 404);
        assert.equal((await response.json()).error.code, 'NOT_FOUND');
      }
      assert.deepEqual(await (await send('/api/db-check')).json(), { status: 'ok', database: 'connected' });
      assert.equal((await send('/api/v1/todos', json('POST', { title: 1 }))).status, 400);
      const inserted = await send('/api/v1/todos', json('POST', { title: marker }));
      assert.equal(inserted.status, 201);
      const { id } = (await inserted.json()).data;
      assert.ok((await (await send('/api/v1/todos')).json()).data.some(row => row.id === id && row.title === marker));
      assert.equal((await (await send(`/api/v1/todos/${id}`, json('PATCH', { completed: true }))).json()).data.completed, true);
      assert.equal((await send(`/api/v1/todos/${id}`, { method: 'DELETE' })).status, 204);
      assert.ok(!(await (await send('/api/v1/todos')).json()).data.some(row => row.id === id));

      const registered = await send('/db-sample', { method: 'POST', body: new URLSearchParams({ name: marker, price: '42' }) });
      assert.equal(registered.status, 302);
      assert.equal(registered.headers.get('location'), '/db-sample');
      assert.match(await (await send('/db-sample')).text(), /chat regression/);
      const product = await db.query('SELECT id, price FROM public.products WHERE name = $1', [marker]);
      assert.equal(product.rows.length, 1);
      assert.equal(product.rows[0].price, 42);
      assert.equal((await send(`/db-sample/${product.rows[0].id}/delete`, { method: 'POST' })).status, 302);
      assert.equal((await db.query('SELECT 1 FROM public.products WHERE name = $1', [marker])).rowCount, 0);
    });
    console.log('Isolated Neon: TOP, TODO CRUD and errors, product create/delete, AI V1/V2 stop, distinct 404 responses');
  } finally {
    try {
      if (cleanup) {
        await db.query('DELETE FROM public.products WHERE name = $1', [marker]);
        await db.query('DELETE FROM public.todo_tasks WHERE title = $1', [marker]);
      }
    } finally {
      await db.end();
    }
  }
}

if (process.argv[2] === '--serve') serve();
else run().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : 'Chat regression check failed');
  process.exitCode = 1;
});
