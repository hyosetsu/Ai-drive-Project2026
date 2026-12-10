import assert from 'node:assert/strict';
import { fork, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'pg';

export async function until<T>(description: string, check: () => Promise<T>, timeout = 15000): Promise<NonNullable<T>> {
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
    const reply = await send<{
      result: { value: T };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    }>('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true,
    });
    if (reply.exceptionDetails) {
      const detail = reply.exceptionDetails.exception?.description?.split('\n')[0] ?? reply.exceptionDetails.text;
      throw new Error(`Browser evaluation failed: ${detail}`);
    }
    return reply.result.value;
  }
  return { send, evaluate, close: () => socket.close() };
}

export type ChatTab = Awaited<ReturnType<typeof devtools>>;
type StoredMessage = { id: string; seq: string; userName: string; comment: string; createdAt: Date };
export type SyncSample = {
  seats: number; renew: boolean; begins: number; commits: number; locks: number; authorizations: number;
  updates: number; differences: number; poolMs: number; lockMs: number; elapsedMs: number;
};
type FixtureStats = { syncs: number; renewals: number; samples?: SyncSample[]; standaloneRenewals?: number };
export type LocalServer = {
  origin: string;
  pid: number;
  command(message: string): Promise<FixtureStats>;
  log(): string;
  forceStop(): Promise<void>;
};
export type LocalChat = {
  observer: Client;
  marker: string;
  origin: string;
  open(route: string, script?: string, server?: LocalServer): Promise<ChatTab>;
  seats(): Promise<number>;
  contents(): Promise<StoredMessage[]>;
  command(message: string): Promise<FixtureStats>;
  log(): string;
  servers: LocalServer[];
};

export const status = (tab: ChatTab) => tab.evaluate<string>("document.querySelector('#chat-status')?.textContent");
export const posted = (tab: ChatTab) => tab.evaluate<string>("document.querySelector('#send-status')?.textContent");
export const rows = (tab: ChatTab) => tab.evaluate<Array<{ id: string; date: string; text: string; name: string }>>(
  `Array.from(document.querySelectorAll('#messages li'), row => ({ id: row.dataset.messageId,
     date: row.querySelector('time').dateTime, text: row.querySelector('span').textContent, name: row.querySelector('strong').textContent }))`,
);
export const submit = (tab: ChatTab, marker: string, comment: string) => tab.evaluate(`(() => {
  document.querySelector('#user-name').value = ${JSON.stringify(` \u3000${marker} `)};
  document.querySelector('#comment').value = ${JSON.stringify(comment)};
  document.querySelector('#chat-form').requestSubmit();
})()`);
export async function withLocalChat(check: (chat: LocalChat) => Promise<void>, ports = [33212]): Promise<void> {
  const { DATABASE_URL, CHAT_TEST_DATABASE, CHAT_TEST_HOST } = process.env;
  assert.ok(DATABASE_URL && CHAT_TEST_DATABASE && CHAT_TEST_HOST);
  const url = new URL(DATABASE_URL);
  assert.match(CHAT_TEST_DATABASE, /^chat_(?:development|test)(?:_[a-z0-9]+)*$/);
  assert.equal(url.hostname, CHAT_TEST_HOST);
  assert.equal(url.pathname, `/${CHAT_TEST_DATABASE}`);

  const observer = new Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 10000, query_timeout: 10000 });
  const marker = `chat-ui-${randomUUID().slice(0, 13)}`;
  const apps: ChildProcess[] = [];
  const forcedInstances = new Set<string>();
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
  async function startServer(port: number): Promise<LocalServer> {
    const origin = `http://127.0.0.1:${port}`;
    const app = fork(path.resolve('tests/chat/local.fixture.cjs'), [], {
      execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
      env: {
        ...process.env, PORT: String(port), CHAT_ENABLED: 'true', CHAT_ALLOWED_ORIGINS: origin,
        AI_DEMO_ENABLED: 'false', AI_V2_DEMO_ENABLED: 'false', NODE_USE_SYSTEM_CA: '1',
      },
    });
    apps.push(app);
    let log = '';
    app.stdout?.on('data', data => { log += String(data); });
    app.stderr?.on('data', data => { log += String(data); });
    await until('app listen', async () => {
      assert.equal(app.exitCode, null, 'Test server exited');
      return log.includes('Server started:');
    });
    assert.ok(app.pid);
    return {
      origin, pid: app.pid, log: () => log,
      async command(message) {
        assert.ok(app.connected);
        const reply = once(app, 'message', { signal: AbortSignal.timeout(5000) });
        app.send(message);
        return (await reply)[0];
      },
      async forceStop() {
        assert.ok(app.connected);
        const instanceId = /chat connected \{ instanceId: '([a-f0-9-]{36})'/.exec(log)?.[1];
        assert.ok(instanceId, 'Match the running child to its recorded instance before stopping');
        forcedInstances.add(instanceId);
        const ended = once(app, 'exit');
        assert.equal(app.kill('SIGKILL'), true);
        assert.equal((await ended)[1], 'SIGKILL');
      },
    };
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

    const servers = await Promise.all(ports.map(startServer));
    const primary = servers[0];

    profile = await mkdtemp(path.join(tmpdir(), 'task-chat-chrome-'));
    const browser = process.env.CHAT_TEST_CHROME
      ?? path.join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe');
    chrome = spawn(browser, ['--headless', '--no-first-run', '--no-proxy-server', '--disable-background-networking',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
    let chromeError = false;
    chrome.on('error', () => { chromeError = true; });
    const debuggerPort = await until('Chrome debug port', async () => {
      assert.equal(chromeError, false, 'Set CHAT_TEST_CHROME to a Chromium executable');
      return readFile(path.join(profile!, 'DevToolsActivePort'), 'utf8').then(text => text.split(/\s/)[0], () => null);
    });
    const debuggerOrigin = `http://127.0.0.1:${debuggerPort}`;
    async function open(route: string, script?: string, server = primary) {
      const response = await fetch(`${debuggerOrigin}/json/new?about:blank`, { method: 'PUT', signal: AbortSignal.timeout(5000) });
      assert.equal(response.ok, true);
      const { webSocketDebuggerUrl } = await response.json();
      const tab = await devtools(webSocketDebuggerUrl);
      tabs.push(tab);
      if (script) {
        await tab.send('Page.enable');
        await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: script, runImmediately: true });
      }
      await tab.send('Page.navigate', { url: server.origin + route });
      return tab;
    }

    await check({ observer, marker, origin: primary.origin, open, seats, contents, command: primary.command, log: primary.log, servers });
  } finally {
    for (const tab of tabs) tab.close();
    if (chrome?.pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(chrome.pid), '/t', '/f'], { stdio: 'ignore' });
      else chrome.kill();
    }
    await Promise.all(apps.filter(app => app.connected).map(async app => {
      const exited = once(app, 'exit');
      app.send('finish');
      await exited;
    }));
    try {
      if (fixtureStarted) {
        await until('seat release', async () => {
          if (forcedInstances.size) await observer.query(
            'DELETE FROM public.chat_seats WHERE instance_id = ANY($1::uuid[]) AND expires_at <= clock_timestamp()',
            [[...forcedInstances]],
          );
          return (await seats()) === 0;
        }, 35000);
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
