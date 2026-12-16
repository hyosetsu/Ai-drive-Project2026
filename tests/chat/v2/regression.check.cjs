'use strict';

const assert = require('node:assert/strict');
const { fork, spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const WebSocket = require('ws');
const http = require('node:http');

function wrongHost(origin, route) {
  return new Promise((resolve, reject) => {
    const request = http.get(origin + route, { headers: { Host: 'unlisted.invalid' } }, response => {
      response.resume(); resolve(response.statusCode);
    });
    request.on('error', reject);
    request.setTimeout(5000, () => request.destroy(new Error('HTTP host probe timeout')));
  });
}

function serve() {
  const Module = require('node:module');
  const load = Module._load;
  let privateImports = 0;
  let socketServers = 0;
  Module._load = function (name, ...args) {
    if (name === 'pg' || name === '@google/genai' || /(?:^|[\\/])db(?:\.[cm]?js)?$/.test(name)) {
      privateImports++;
      throw new Error('DB/SDK import forbidden in transport fixture');
    }
    const result = load.call(this, name, ...args);
    if (name === 'socket.io') return { ...result, Server: class extends result.Server {
      constructor(...options) { super(...options); socketServers++; }
    } };
    return result;
  };
  // Transport-level V1 smoke only. This deliberately does not prove SQL behavior.
  const model = require('../../../dist/src/apps/chat/chatModel.js');
  const seats = new Map();
  const messages = [];
  model.acquireSeat = async (instanceId, socketId) => {
    const seat = { roomId: 'general', seatNo: 1, ownerToken: randomUUID(), instanceId, socketId };
    seats.set(seat.ownerToken, seat);
    return seat;
  };
  model.releaseSeat = async seat => { seats.delete(seat.ownerToken); };
  model.getHistoryWithLease = async () => ({ messages: [...messages], watermark: String(messages.length), remainingMs: 30000 });
  model.saveMessage = async (_seat, userName, comment) => {
    const id = String(messages.length + 1);
    const message = { id, seq: id, roomId: 'general', userName, comment, createdAt: new Date().toISOString() };
    messages.push(message);
    return message;
  };
  model.readRoomChanges = async subscriptions => ({
    authorized: subscriptions.filter(s => seats.has(s.seat.ownerToken)).map(s => ({ ownerToken: s.seat.ownerToken, remainingMs: 30000 })),
    messages: [...messages], watermark: String(messages.length),
  });
  require('../../../dist/src/apps/chat/v2/chatV2Model.js').listChatV2Rooms = async () => ({
    rooms: [], serverNow: new Date(),
  });
  const { default: server } = require('../../../dist/index.js');
  // On Vercel the platform owns listen; emulate it without changing app startup.
  if (process.env.VERCEL) server.listen(Number(process.env.PORT), '127.0.0.1');
  if (server.listening) process.send('ready');
  else server.once('listening', () => process.send('ready'));
  process.on('message', message => {
    if (message === 'stats') process.send({ privateImports, socketServers, seats: seats.size, messages: messages.length });
    if (message === 'stop') {
      process.disconnect();
      process.emit('SIGTERM');
      if (process.env.VERCEL) server.close(() => process.exit(0));
    }
  });
}

async function withApp(settings, run) {
  const port = 33324;
  const origin = `http://127.0.0.1:${port}`;
  const env = { ...process.env, PORT: String(port), NODE_ENV: 'test',
    CHAT_ENABLED: 'false', CHAT_ALLOWED_ORIGINS: origin,
    CHAT_V2_ENABLED: 'false', CHAT_V2_ALLOWED_ORIGINS: origin,
    AI_DEMO_ENABLED: 'false', AI_V2_DEMO_ENABLED: 'false',
    DOTENV_CONFIG_PATH: path.join(tmpdir(), `chat-v2-${randomUUID()}.env`), DATABASE_URL: '',
    CHAT_V2_DATABASE_URL: '', CHAT_V2_SOURCE_KEY: '',
  };
  delete env.VERCEL; delete env.VERCEL_ENV; delete env.VERCEL_URL;
  delete env.AI_PREVIEW_ENABLED; delete env.AI_V2_PREVIEW_ENABLED;
  Object.assign(env, settings);
  const child = fork(__filename, ['--serve'], { env, execArgv: [], windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let log = '';
  child.stdout.on('data', chunk => { log += chunk; });
  child.stderr.on('data', chunk => { log += chunk; });
  try {
    assert.equal((await once(child, 'message', { signal: AbortSignal.timeout(10000) }))[0], 'ready', log);
    const stats = async () => {
      const reply = once(child, 'message', { signal: AbortSignal.timeout(5000) });
      child.send('stats');
      return (await reply)[0];
    };
    await run({ origin, port, stats, send: (route, options) => fetch(origin + route, { signal: AbortSignal.timeout(5000), ...options })
      .catch(error => { throw new Error(`HTTP ${route}: ${log}`, { cause: error }); }) });
    assert.equal((await stats()).privateImports, 0, 'No DB/SDK imports, including enabled transport');
  } finally {
    try {
      if (child.connected) {
        const ended = once(child, 'exit', { signal: AbortSignal.timeout(8000) });
        child.send('stop');
        assert.deepEqual(await ended, [0, null], log);
      }
    } finally { if (child.exitCode === null) child.kill(); }
  }
}

async function connect(origin, route, namespace, suppliedOrigin = origin) {
  const ws = new WebSocket(origin.replace('http', 'ws') + route + '?EIO=4&transport=websocket',
    suppliedOrigin === null ? {} : { origin: suppliedOrigin });
  const packets = [];
  ws.on('message', bytes => {
    const data = String(bytes);
    packets.push(data);
    if (data === '2') ws.send('3');
    if (data.startsWith('0')) ws.send(`40${namespace},`);
  });
  const accepted = await new Promise(resolve => {
    const timer = setTimeout(() => { ws.terminate(); resolve(false); }, 4000);
    ws.on('message', data => {
      if (String(data).startsWith(`40${namespace},`)) { clearTimeout(timer); resolve(true); }
      if (String(data).startsWith('44')) { clearTimeout(timer); ws.close(); resolve(false); }
    });
    ws.on('error', () => { clearTimeout(timer); resolve(false); });
    ws.on('close', () => { clearTimeout(timer); resolve(false); });
  });
  return { ws, packets, accepted, close: () => ws.close() };
}

async function until(check) {
  for (let i = 0; i < 100; i++) { if (check()) return; await sleep(30); }
  assert.fail('Timed out waiting for packet');
}

async function v1Smoke(connection) {
  const { ws, packets } = connection;
  const ack = async (id, event, data) => {
    ws.send(`42/chat,${id}${JSON.stringify([event, data])}`);
    const prefix = `43/chat,${id}`;
    await until(() => packets.some(p => p.startsWith(prefix)));
    const reply = JSON.parse(packets.find(p => p.startsWith(prefix)).slice(prefix.length))[0];
    assert.equal(reply.success, true, JSON.stringify(reply));
    return reply.data;
  };
  const { generation } = await ack(1, 'chat:join', {});
  assert.deepEqual((await ack(2, 'chat:history', { generation })).messages, []);
  await ack(3, 'chat:send', { generation, userName: 'transport fixture', comment: 'V1 smoke' });
  await until(() => packets.some(p => p.startsWith('42/chat,') && p.includes('chat:messages')));
  const batch = packets.find(p => p.startsWith('42/chat,') && p.includes('chat:messages'));
  const match = /^42\/chat,(\d+)(.*)$/.exec(batch);
  const data = JSON.parse(match[2])[1];
  ws.send(`43/chat,${match[1]}${JSON.stringify([{ success: true, data: { generation, batchId: data.batchId, toSeq: data.toSeq } }])}`);
  assert.equal(data.messages[0].comment, 'V1 smoke');
  await ack(4, 'chat:leave', { generation });
  const again = await ack(5, 'chat:join', {});
  assert.equal((await ack(6, 'chat:history', { generation: again.generation })).messages[0].comment, 'V1 smoke');
  await ack(7, 'chat:leave', { generation: again.generation });
}

async function browserImport(origin, drive, preload, navigation = origin + '/chat/v2/') {
  const profile = await mkdtemp(path.join(tmpdir(), 'chat-v2-chrome-'));
  const browser = spawn(process.env.CHAT_TEST_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    ['--headless', '--no-first-run', '--no-proxy-server', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
    { windowsHide: true, stdio: 'ignore' });
  let cdp;
  let failure;
  browser.on('error', error => { failure = error; });
  try {
    let port;
    for (let i = 0; !port && i < 100; i++) {
      if (failure) throw failure;
      port = await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').then(v => v.split(/\s/)[0], () => null);
      if (!port) await sleep(100);
    }
    assert.ok(port, 'Chrome debugger unavailable');
    const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    cdp = new WebSocket(tab.webSocketDebuggerUrl);
    await once(cdp, 'open');
    let id = 0;
    const calls = new Map();
    cdp.on('message', bytes => { const reply = JSON.parse(String(bytes)); calls.get(reply.id)?.(reply); });
    const send = (method, params) => new Promise((resolve, reject) => {
      const key = ++id;
      const timer = setTimeout(() => reject(new Error(`CDP timeout: ${method}`)), drive ? 25000 : 10000);
      calls.set(key, reply => { clearTimeout(timer); calls.delete(key); reply.error ? reject(Error(reply.error.message)) : resolve(reply.result); });
      cdp.send(JSON.stringify({ id: key, method, params }));
    });
    if (preload) {
      await send('Page.enable', {});
      await send('Page.addScriptToEvaluateOnNewDocument', { source: preload });
    }
    await send('Page.navigate', { url: navigation });
    await sleep(400);
    if (drive) {
      if (preload) await send('Runtime.evaluate', { expression: preload, returnByValue: true });
      return await drive(send);
    }
    const result = await send('Runtime.evaluate', {
      expression: `(async () => {
        await new Promise(resolve => document.readyState === 'complete' ? resolve() : window.addEventListener('load', resolve, {once:true}));
        const violations = []; document.addEventListener('securitypolicyviolation', e => violations.push(e.violatedDirective));
        const {createChatV2Socket} = await import('/chat/v2/chatV2Socket.js');
        const socket = createChatV2Socket();
        await new Promise((resolve,reject) => { socket.once('connect',resolve); socket.once('connect_error',reject); socket.connect(); });
        const connected = socket.connected; socket.disconnect();
        return {connected, violations, title:document.title};
      })()`, awaitPromise: true, returnByValue: true,
    });
    assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
    assert.deepEqual(result.result.value, { connected: true, violations: [], title: 'チャットV2' });
    console.log('Chrome: same-origin ESM import and V2 connection under CSP passed');
  } finally {
    cdp?.close();
    if (browser.pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(browser.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
      else browser.kill();
    }
    assert.equal(path.dirname(path.resolve(profile)), path.resolve(tmpdir()));
    assert.ok(path.basename(profile).startsWith('chat-v2-chrome-'));
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

async function run() {
  for (const v1 of [false, true]) for (const v2 of [false, true]) {
    await withApp({ CHAT_ENABLED: String(v1), CHAT_V2_ENABLED: String(v2) }, async ({ send, origin, stats }) => {
      assert.equal((await stats()).socketServers, v2 ? 2 : 1, 'Disabled V2 must not construct a Server');
      const status = await send('/api/chat/v2/status');
      assert.equal(status.status, v2 ? 200 : 503);
      assert.equal(status.headers.get('cache-control'), 'no-store');
      const page = await send('/chat/v2/');
      assert.equal(page.status, v2 ? 200 : 503);
      const bundle = await send('/socket.io/chat-v2/socket.io.esm.min.js');
      assert.equal(bundle.status, v2 ? 200 : 503);
      if (v2) assert.match(bundle.headers.get('content-type'), /javascript/);
      assert.equal(await wrongHost(origin, '/api/chat/v2/status'), 503);
      assert.equal(await wrongHost(origin, '/socket.io/chat-v2/socket.io.esm.min.js'), 503);
      if (v2) assert.equal((await send('/socket.io/chat-v2/?EIO=4&transport=polling')).status, 400);
      for (const route of ['/CHAT/V2/', '/chat/%76%32/chatV2Socket.js', '/chat//v2/chatV2Socket.js', '/chat/v2/unknown', '/api/chat/v2/unknown', '/socket.io/chat-v2/unknown']) {
        const response = await send(route);
        assert.equal(response.status, v2 ? (route.includes('unknown') ? 404 : 200) : 503, route);
        assert.equal(response.headers.get('cache-control'), 'no-store');
      }
      const a = await connect(origin, '/socket.io/', '/chat');
      const b = await connect(origin, '/socket.io/chat-v2/', '/chat/v2');
      try {
        assert.equal(a.accepted, v1); assert.equal(b.accepted, v2);
        await sleep(1300); // Past Engine.IO's default unmatched-upgrade destruction timer.
        if (v1) { assert.equal(a.ws.readyState, WebSocket.OPEN); await v1Smoke(a); }
        if (v2) assert.equal(b.ws.readyState, WebSocket.OPEN);
        if (v1) assert.equal((await stats()).seats, 0);
      } finally { a.close(); b.close(); }
      for (const [route, namespace] of [['/socket.io/', '/chat'], ['/socket.io/chat-v2/', '/chat/v2']]) {
        for (const denied of ['http://untrusted.invalid', null, origin + '/']) {
          const connection = await connect(origin, route, namespace, denied);
          assert.equal(connection.accepted, false); connection.close();
        }
      }
      const unknown = await connect(origin, '/unknown-upgrade/', '/chat/v2');
      assert.equal(unknown.accepted, false); unknown.close();
      for (const [route, namespace] of [['/socket.io/', '/chat/v2'], ['/socket.io/chat-v2/', '/chat'], ['/socket.io/chat-v2/', '/unknown']]) {
        const crossed = await connect(origin, route, namespace);
        assert.equal(crossed.accepted, false, 'Independent namespace boundary'); crossed.close();
      }
      if (v2 && !v1) await browserImport(origin);
      for (const route of ['/', '/ai', '/ai/v2/', '/db-sample/new', '/chat']) assert.equal((await send(route)).status, 200, route);
      assert.equal((await send('/__unknown__')).status, 404);
      assert.equal((await send('/assets/chat/v2/chatV2Socket.js')).status, 404, 'Asset storage path must not be public');
      assert.equal((await send('/api/chat/history')).status, 404);
      assert.equal((await send('/api/chat/status')).status, v1 ? 200 : 503);
      console.log(`V1=${v1} V2=${v2}: HTTP/assets/101/Origin/shutdown; zero DB/SDK imports`);
    });
  }
  for (const settings of [
    { CHAT_V2_ENABLED: '' }, { CHAT_V2_ENABLED: 'TRUE' }, { CHAT_V2_ENABLED: '1' },
    { CHAT_V2_ENABLED: 'true', NODE_ENV: 'production' },
    { CHAT_V2_ENABLED: 'true', CHAT_V2_ALLOWED_ORIGINS: '' },
    { CHAT_V2_ENABLED: 'true', CHAT_V2_ALLOWED_ORIGINS: 'http://untrusted.invalid' },
    { CHAT_V2_ENABLED: 'true', VERCEL: '1', VERCEL_ENV: 'production' },
    { CHAT_V2_ENABLED: 'true', VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_URL: 'unlisted.vercel.app' },
    { CHAT_V2_ENABLED: 'true', VERCEL: '1', VERCEL_ENV: '' },
  ]) await withApp(settings, async ({ send, origin }) => {
    for (const route of ['/chat/v2/', '/api/chat/v2/status', '/socket.io/chat-v2/socket.io.esm.min.js',
      '/chat/v2/chatV2.js', '/chat/v2/chatV2Socket.js', '/chat/v2/chatV2Http.js', '/chat/v2/chatV2State.js',
      '/chat/v2/chatV2View.js', '/chat/v2/chatV2.css']) {
      assert.equal((await send(route)).status, 503, JSON.stringify(settings));
    }
    const connection = await connect(origin, '/socket.io/chat-v2/', '/chat/v2');
    assert.equal(connection.accepted, false); connection.close();
  });
  const active = [];
  await withApp({ CHAT_ENABLED: 'true', CHAT_V2_ENABLED: 'true' }, async ({ origin }) => {
    active.push(await connect(origin, '/socket.io/', '/chat'));
    active.push(await connect(origin, '/socket.io/chat-v2/', '/chat/v2'));
    assert.ok(active.every(connection => connection.accepted));
  });
  await until(() => active.every(connection => connection.ws.readyState === WebSocket.CLOSED));
  console.log('SIGTERM with both transports active: sockets and shared HTTP server closed');
  const { createChatV2Config } = require('../../../dist/src/apps/chat/v2/chatV2Config.js');
  const preview = createChatV2Config({ VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_URL: 'allowed.vercel.app',
    CHAT_V2_ENABLED: 'true', CHAT_V2_ALLOWED_PREVIEW_HOSTS: 'allowed.vercel.app', CHAT_V2_ALLOWED_ORIGINS: 'https://allowed.vercel.app' });
  assert.equal(preview.isEnabled(), true);
  assert.equal(preview.allowsRequest({ headers: { host: 'unlisted.vercel.app' } }), false);
  assert.equal(preview.allowsOrigin({ headers: { host: 'allowed.vercel.app', origin: 'https://allowed.vercel.app' } }), true);
  assert.equal(preview.allowsOrigin({ headers: { host: 'unlisted.vercel.app', origin: 'https://allowed.vercel.app' } }), false);
  const branchPreview = createChatV2Config({ VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_URL: 'unique.vercel.app',
    VERCEL_BRANCH_URL: 'branch.vercel.app', CHAT_V2_ENABLED: 'true',
    CHAT_V2_ALLOWED_PREVIEW_HOSTS: 'branch.vercel.app', CHAT_V2_ALLOWED_ORIGINS: 'https://branch.vercel.app' });
  assert.equal(branchPreview.isEnabled(), true);
  assert.equal(branchPreview.allowsRequest({ headers: { host: 'branch.vercel.app' } }), true);
  assert.equal(branchPreview.allowsRequest({ headers: { host: 'unique.vercel.app' } }), false);
  console.log('Production/unlisted Preview/unset/malformed config: denied. Preview config unit checks passed; cloud protection unverified.');
}

module.exports = { browserImport };
if (require.main === module) {
  if (process.argv[2] === '--serve') serve();
  else run().catch(error => { console.error(error); process.exitCode = 1; });
}
