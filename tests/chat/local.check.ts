import assert from 'node:assert/strict';
import { fork, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'pg';

async function until<T>(description: string, check: () => Promise<T>, timeout = 15000): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await sleep(100);
  } while (Date.now() < deadline);
  throw new Error(`Timed out: ${description}`);
}

async function devtools(url: string) {
  const socket = new WebSocket(url);
  await once(socket, 'open');
  let nextId = 0;
  const requests = new Map<number, (reply: { result?: unknown; error?: { message: string } }) => void>();
  socket.addEventListener('message', ({ data }) => {
    const reply = JSON.parse(String(data));
    requests.get(reply.id)?.(reply);
    requests.delete(reply.id);
  });
  function send<Result>(method: string, params: object = {}): Promise<Result> {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => { requests.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 26000);
      requests.set(id, reply => {
        clearTimeout(timer);
        if (reply.error) reject(new Error(`CDP failed: ${method}`));
        else resolve(reply.result as Result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate<T>(expression: string): Promise<T> {
    const reply = await send<{ result: { value: T }; exceptionDetails?: object }>('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true,
    });
    if (reply.exceptionDetails) throw new Error('Browser evaluation failed');
    return reply.result.value;
  }
  return { send, evaluate, close: () => socket.close() };
}

async function run(): Promise<void> {
  const { DATABASE_URL, CHAT_TEST_DATABASE, CHAT_TEST_HOST } = process.env;
  assert.ok(DATABASE_URL && CHAT_TEST_DATABASE && CHAT_TEST_HOST);
  const url = new URL(DATABASE_URL);
  assert.match(CHAT_TEST_DATABASE, /^chat_(?:development|test)(?:_[a-z0-9]+)*$/);
  assert.equal(url.hostname, CHAT_TEST_HOST);
  assert.equal(url.pathname, `/${CHAT_TEST_DATABASE}`);

  const observer = new Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 10000, query_timeout: 10000 });
  const marker = `chat-ui-${randomUUID().slice(0, 13)}`;
  const port = 33212;
  const origin = `http://127.0.0.1:${port}`;
  let app: ChildProcess | undefined;
  let chrome: ChildProcess | undefined;
  let profile: string | undefined;
  let fixtureStarted = false;
  const tabs: Awaited<ReturnType<typeof devtools>>[] = [];

  async function seats(): Promise<number> {
    return (await observer.query('SELECT 1 FROM public.chat_seats')).rowCount ?? 0;
  }
  async function contents() {
    return (await observer.query<{ id: string; seq: string; userName: string; comment: string; createdAt: Date }>(
      `SELECT id::text, room_seq::text AS seq, user_name AS "userName", comment, created_at AS "createdAt"
       FROM public.chat_messages ORDER BY room_seq`,
    )).rows;
  }
  async function command(message: string): Promise<{ syncs: number; renewals: number }> {
    assert.ok(app?.connected);
    const reply = once(app, 'message');
    app.send(message);
    return (await reply)[0];
  }

  try {
    await observer.connect();
    const database = await observer.query('SELECT current_database() AS name, pg_try_advisory_lock(2026, 5002) AS locked');
    assert.deepEqual(database.rows, [{ name: CHAT_TEST_DATABASE, locked: true }]);
    assert.deepEqual(await contents(), []);
    assert.equal(await seats(), 0);
    assert.deepEqual((await observer.query('SELECT room_id, last_message_seq::text FROM public.chat_rooms')).rows,
      [{ room_id: 'general', last_message_seq: '0' }]);
    fixtureStarted = true;

    app = fork(path.resolve('tests/chat/local.fixture.cjs'), [], {
      execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
      env: {
        ...process.env, PORT: String(port), CHAT_ENABLED: 'true', CHAT_ALLOWED_ORIGINS: origin,
        AI_DEMO_ENABLED: 'false', AI_V2_DEMO_ENABLED: 'false', NODE_USE_SYSTEM_CA: '1',
      },
    });
    let log = '';
    app.stdout?.on('data', data => { log += String(data); });
    app.stderr?.on('data', data => { log += String(data); });
    await until('app listen', async () => {
      assert.equal(app?.exitCode, null, 'Test server exited');
      return log.includes('Server started:');
    });

    profile = await mkdtemp(path.join(tmpdir(), 'task-chat-03-chrome-'));
    const browser = process.env.CHAT_TEST_CHROME
      ?? path.join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe');
    chrome = spawn(browser, ['--headless', '--no-first-run', '--no-proxy-server', '--disable-background-networking',
      '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
    let chromeError = false;
    chrome.on('error', () => { chromeError = true; });
    const debuggerPort = await until('Chrome debug port', async () => {
      assert.equal(chromeError, false, 'Set CHAT_TEST_CHROME to a Chromium executable');
      return readFile(path.join(profile!, 'DevToolsActivePort'), 'utf8').then(text => text.split(/\s/)[0], () => null);
    });
    const debuggerOrigin = `http://127.0.0.1:${debuggerPort}`;
    async function open(route: string) {
      const response = await fetch(`${debuggerOrigin}/json/new?about:blank`, { method: 'PUT', signal: AbortSignal.timeout(5000) });
      assert.equal(response.ok, true);
      const { webSocketDebuggerUrl } = await response.json();
      const tab = await devtools(webSocketDebuggerUrl);
      tabs.push(tab);
      await tab.send('Page.navigate', { url: origin + route });
      return tab;
    }

    const [a, b, probe] = await Promise.all([open('/chat'), open('/chat'), open('/')]);
    const status = (tab: typeof a) => tab.evaluate<string>("document.querySelector('#chat-status')?.textContent");
    const posted = (tab: typeof a) => tab.evaluate<string>("document.querySelector('#send-status')?.textContent");
    const rows = (tab: typeof a) => tab.evaluate<Array<{ id: string; date: string; text: string; name: string }>>(
      `Array.from(document.querySelectorAll('#messages li'), row => ({ id: row.dataset.messageId,
         date: row.querySelector('time').dateTime, text: row.querySelector('span').textContent, name: row.querySelector('strong').textContent }))`,
    );
    const submit = (tab: typeof a, comment: string) => tab.evaluate(`(() => {
      document.querySelector('#user-name').value = ${JSON.stringify(` \u3000${marker} `)};
      document.querySelector('#comment').value = ${JSON.stringify(comment)};
      document.querySelector('#chat-form').requestSubmit();
    })()`);
    await Promise.all([a, b].map(tab => until('tab READY', async () => (await status(tab)) === '入室済み', 25000)));
    assert.equal(await seats(), 2);
    assert.deepEqual(await rows(a), []);
    assert.deepEqual(await rows(b), []);

    await until('probe document', () => probe.evaluate("document.readyState === 'complete' && location.pathname === '/'"));
    await probe.evaluate(`new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/socket.io/socket.io.js';
      script.onerror = reject;
      script.onload = () => {
        window.probe = io('/chat', { transports: ['websocket'] });
        window.broadcasts = 0;
        window.probe.on('chat:messages', () => window.broadcasts++);
        window.probe.once('connect', () => resolve(true));
        window.probe.once('connect_error', reject);
      };
      document.head.append(script);
    })`);
    const ask = (event: string, payload: object) => probe.evaluate<{ success: boolean; data?: { generation: string }; error?: { code: string } }>(
      `new Promise((resolve, reject) => window.probe.timeout(10000).emit(${JSON.stringify(event)}, ${JSON.stringify(payload)},
        (error, ack) => error ? reject(error) : resolve(ack)))`,
    );
    const generation = randomUUID();
    assert.equal((await ask('chat:history', { generation })).error?.code, 'NOT_JOINED');
    assert.equal((await ask('chat:send', { generation, userName: marker, comment: 'unjoined' })).error?.code, 'NOT_JOINED');
    await probe.evaluate("window.probe.emit('chat:join', {}), true");
    assert.equal((await ask('chat:join', { roomId: 'general' })).error?.code, 'INVALID_PAYLOAD');
    assert.equal(await seats(), 2);

    const first = '<img src=x onerror="window.chatXss = 1"> 🌱\n次の行';
    await submit(a, `  ${first}  `);
    await until('A saved', async () => (await posted(a)) === '保存しました');
    await Promise.all([a, b].map(tab => until('first delivery', async () => (await rows(tab)).length === 1)));
    assert.equal(await probe.evaluate('window.broadcasts'), 0);
    const second = 'B からの投稿';
    await submit(b, second);
    await until('B saved', async () => (await posted(b)) === '保存しました');
    await Promise.all([a, b].map(tab => until('second delivery', async () => (await rows(tab)).length === 2)));
    const stored = await contents();
    const expected = stored.map(message => ({ id: message.id, date: message.createdAt.toISOString(), text: message.comment, name: message.userName }));
    assert.deepEqual(stored.map(message => message.comment), [first, second]);
    assert.deepEqual(stored.map(message => message.seq), ['1', '2']);
    for (const tab of [a, b]) {
      assert.deepEqual(await rows(tab), expected);
      assert.equal(await tab.evaluate("document.querySelector('#messages img') === null && window.chatXss === undefined"), true);
    }
    assert.equal(await probe.evaluate('window.broadcasts'), 0);
    console.log('Two Chrome tabs: bidirectional delivery once per ID, matching DB timestamps, literal HTML and Unicode');

    const probeJoin = await ask('chat:join', {});
    assert.equal(probeJoin.success, true);
    const probeGeneration = probeJoin.data!.generation;
    assert.equal((await ask('chat:send', { generation: probeGeneration, userName: marker, comment: 'before history' })).error?.code, 'NOT_READY');
    assert.equal((await ask('chat:history', { generation: probeGeneration })).success, true);
    assert.equal((await ask('chat:send', { generation: probeGeneration, userName: 5, comment: 'wrong type' })).error?.code, 'INVALID_PAYLOAD');
    assert.equal((await ask('chat:send', { generation: probeGeneration, userName: marker, comment: '🌱'.repeat(1001) })).error?.code, 'VALIDATION_ERROR');
    await submit(a, '   ');
    assert.match(await posted(a), /1〜1,000文字/);
    assert.equal((await ask('chat:leave', { generation: probeGeneration })).success, true);
    await probe.evaluate('window.probe.disconnect(), true');
    assert.deepEqual(await contents(), stored);
    console.log('Missing ack, unjoined, not ready, incorrect type, empty and oversized text: no saved rows');

    await command('reject-insert');
    await submit(a, 'rollback fixture');
    await until('known save failure', async () => (await posted(a)) === '投稿を保存できませんでした');
    assert.deepEqual(await contents(), stored);
    assert.deepEqual(await rows(b), expected);

    await command('lose-commit');
    const unknown = 'commit acknowledgement fixture';
    await submit(b, unknown);
    await until('unknown result', async () => (await posted(b))?.includes('保存結果を確認できません'));
    assert.equal(await b.evaluate("document.querySelector('#comment').value"), unknown);
    await Promise.all([a, b].map(tab => until('periodic delivery of committed row', async () => (await rows(tab)).length === 3)));
    assert.equal((await contents()).filter(message => message.comment === unknown).length, 1);
    assert.equal((await contents()).length, 3);
    await until('lease renewal', async () => (await command('stats')).renewals > 0);
    await until('renewal log with delay', async () => /chat lease renewal.*delayMs/.test(log));
    console.log('Known rollback is not delivered; lost COMMIT ack is reported unknown and appears once via periodic sync');

    const probeSocketId = await probe.evaluate<string>(`new Promise(resolve => {
      window.probe.once('connect', () => resolve(window.probe.id));
      window.probe.connect();
    })`);
    assert.equal((await ask('chat:join', {})).success, true);
    const expired = await observer.query(
      `UPDATE public.chat_seats SET acquired_at = clock_timestamp() - interval '31 seconds',
       expires_at = clock_timestamp() - interval '1 second' WHERE room_id = 'general' AND socket_id = $1`,
      [probeSocketId],
    );
    assert.equal(expired.rowCount, 1);
    await until('expired socket disconnected', () => probe.evaluate<boolean>('!window.probe.connected'));
    await until('expiry log', async () => /chat lease expired/.test(log));
    assert.equal(await seats(), 2);
    console.log('Expired lease detected, logged and disconnected while both valid seats stay joined');

    for (const tab of [a, b]) await tab.evaluate("document.querySelector('#leave-button').click(), true");
    await Promise.all([a, b].map(tab => until('left chat', async () => (await status(tab)) === '退室しました')));
    await until('no seats', async () => (await seats()) === 0);
    // Let any sync already in flight settle, then observe longer than one scheduled interval.
    await sleep(300);
    const idle = await command('stats');
    await sleep(5500);
    assert.deepEqual(await command('stats'), idle);
    console.log('Last participant left: zero seats and no new sync or renewal transactions');
  } finally {
    for (const tab of tabs) tab.close();
    if (chrome?.pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(chrome.pid), '/t', '/f'], { stdio: 'ignore' });
      else chrome.kill();
    }
    if (app?.connected) {
      const exited = once(app, 'exit');
      app.send('finish');
      await exited;
    }
    try {
      if (fixtureStarted) {
        await until('seat release', async () => (await seats()) === 0);
        await observer.query('BEGIN');
        try {
          await observer.query("SELECT 1 FROM public.chat_rooms WHERE room_id = 'general' FOR UPDATE");
          assert.ok((await contents()).every(message => message.userName === marker), 'Other chat rows found; retaining fixture data');
          await observer.query('DELETE FROM public.chat_messages WHERE user_name = $1', [marker]);
          await observer.query("UPDATE public.chat_rooms SET last_message_seq = 0 WHERE room_id = 'general'");
          await observer.query('COMMIT');
        } catch (error) {
          await observer.query('ROLLBACK');
          throw error;
        }
        assert.deepEqual(await contents(), []);
      }
    } finally {
      await observer.end();
      if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof assert.AssertionError ? error.message : 'Local chat check did not complete',
    error instanceof Error && error.message.startsWith('Timed out:') ? error.message : '');
  process.exitCode = 1;
});
