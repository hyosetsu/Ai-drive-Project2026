'use strict';

// TASK-V2-01: run only against the independently verified isolated DB.
// No DDL, retry, mock AI, secret values, prompts or answers in the evidence.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { Pool } = require('pg');
require('dotenv').config({ quiet: true });

const root = path.resolve(__dirname, '../../..');
const output = path.join(root, 'docs/ai/v2/evidence/task-v2-01-baseline.json');
const report = { task: 'TASK-V2-01', startedAt: new Date().toISOString(), checks: [], status: 'incomplete' };
let server;
let pool;
let todoId;
let stage = 'preflight';
function check(name, ok, details = {}) {
  report.checks.push({ name, status: ok ? 'pass' : 'fail', ...details });
  if (!ok) throw new Error('BASELINE_CHECK_FAILED');
}
async function request(route, method = 'GET', body) {
  const started = performance.now();
  const response = await fetch('http://127.0.0.1:3000' + route, {
    method, redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(45000),
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* HTML routes and 204 */ }
  return { status: response.status, json, text, cache: response.headers.get('cache-control'), elapsedMs: Math.round(performance.now() - started) };
}
async function stop() {
  if (!server) return;
  const child = server;
  server = undefined;
  if (child.exitCode === null && child.signalCode === null) {
    const ended = once(child, 'exit');
    child.kill();
    await ended;
  }
}
async function start(enabled) {
  const env = { ...process.env, NODE_ENV: 'development', AI_DEMO_ENABLED: String(enabled), AI_PREVIEW_ENABLED: 'false', AI_V2_DEMO_ENABLED: 'false', AI_V2_PREVIEW_ENABLED: 'false' };
  for (const key of Object.keys(env)) if (key.startsWith('VERCEL')) delete env[key];
  // This Windows workstation uses enterprise/system certificate authorities.
  // Node 24 supports the system store without disabling TLS verification.
  const args = process.platform === 'win32' ? ['--use-system-ca', 'dist/index.js'] : ['dist/index.js'];
  server = spawn(process.execPath, args, { cwd: root, env, windowsHide: true, stdio: 'ignore' });
  const ready = await new Promise(resolve => {
    let finished = false;
    const finish = value => { if (!finished) { finished = true; resolve(value); } };
    server.once('error', () => finish(false));
    server.once('exit', () => finish(false));
    (async () => {
      for (let i = 0; i < 50 && !finished; i++) {
        try {
          const response = await fetch('http://127.0.0.1:3000/', { signal: AbortSignal.timeout(500) });
          if (response.status === 200) return finish(true);
        } catch { /* startup only: no AI requests are retried */ }
        await new Promise(r => setTimeout(r, 100));
      }
      finish(false);
    })();
  });
  check(enabled ? 'start-enabled' : 'start-disabled', ready);
}
async function main() {
  report.commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  report.branch = execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  report.node = process.version;
  check('configuration-present', Boolean(process.env.DATABASE_URL
    && process.env.V1_BASELINE_DB_HOST && process.env.V1_BASELINE_DB_NAME));
  const dbUrl = new URL(process.env.DATABASE_URL);
  check('isolated-target-match', dbUrl.hostname === process.env.V1_BASELINE_DB_HOST
    && decodeURIComponent(dbUrl.pathname.slice(1)) === process.env.V1_BASELINE_DB_NAME);
  // A caller must verify this exact host/database against Neon before running.
  check('isolation-confirmed', process.env.V1_BASELINE_ISOLATION_CONFIRMED === 'true');
  check('build-present', fs.existsSync(path.join(root, 'dist/index.js')));
  const free = await new Promise(resolve => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(3000, () => probe.close(() => resolve(true)));
  });
  check('port-3000-free', free);
  pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 10000, query_timeout: 10000 });
  pool.on('error', () => {});
  const identity = await pool.query('SELECT current_database() AS name');
  check('database-identity', identity.rows[0].name === process.env.V1_BASELINE_DB_NAME);
  const before = await pool.query('SELECT (SELECT count(*) FROM ai_qa_logs)::int AS ai, (SELECT count(*) FROM todo_tasks)::int AS todo, (SELECT count(*) FROM products)::int AS products');
  report.before = before.rows[0];
  stage = 'enabled-http';
  await start(true);
  for (const route of ['/', '/todo', '/db-sample', '/ai', '/ai/']) {
    const response = await request(route);
    check('page:' + route, response.status === 200 && response.text.includes('<html'), { http: response.status });
  }
  const db = await request('/api/db-check');
  check('db-check', db.status === 200 && db.json?.database === 'connected', { http: db.status });
  const todos = await request('/api/v1/todos');
  check('todo-list', todos.status === 200 && todos.json?.success === true && Array.isArray(todos.json.data), { http: todos.status });
  const created = await request('/api/v1/todos', 'POST', { title: 'TASK-V2-01 baseline ' + Date.now() });
  todoId = created.json?.data?.id;
  check('todo-create', created.status === 201 && Number.isInteger(todoId), { http: created.status });
  try {
    const updated = await request('/api/v1/todos/' + todoId, 'PATCH', { completed: true });
    check('todo-update', updated.status === 200 && updated.json?.data?.completed === true, { http: updated.status });
    const listed = await request('/api/v1/todos');
    check('todo-read-created', listed.status === 200 && listed.json?.data?.some(t => t.id === todoId && t.completed === true));
  } finally {
    if (todoId) {
      const removed = await request('/api/v1/todos/' + todoId, 'DELETE');
      check('todo-delete-created-only', removed.status === 204, { http: removed.status });
      todoId = undefined;
    }
  }
  const initialHistory = await request('/api/ai/history');
  check('history-enabled', initialHistory.status === 200 && initialHistory.json?.success === true
    && Array.isArray(initialHistory.json.items) && initialHistory.json.items.length <= 20,
  { http: initialHistory.status });
  stage = 'real-ai';
  const hasAiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  if (hasAiKey) {
  const generated = await request('/api/ai/ask', 'POST', { question: '1+1は何ですか？' });
  check('real-ai-201', generated.status === 201 && generated.json?.success === true
    && typeof generated.json?.data?.response === 'string' && generated.json.data.response.trim().length > 0,
  { http: generated.status, elapsedMs: generated.elapsedMs, ...(generated.json?.error?.code ? { errorCode: generated.json.error.code } : {}) });
  const item = generated.json.data;
  const history = await request('/api/ai/history');
  check('history-matches-201', history.status === 200 && history.json?.items?.some(t =>
    t.id === item.id && t.prompt === item.prompt && t.response === item.response && t.createdAt === item.createdAt), { http: history.status });
  const saved = await pool.query('SELECT id, prompt, response_text, created_at FROM ai_qa_logs WHERE id=$1', [item.id]);
  check('saved-row-matches-201', saved.rowCount === 1 && saved.rows[0].prompt === item.prompt
    && saved.rows[0].response_text === item.response && saved.rows[0].created_at.toISOString() === item.createdAt);
  report.savedId = item.id;
  } else {
    report.checks.push({ name: 'real-ai-201', status: 'not_run', reason: 'GEMINI_API_KEY is empty' });
  }
  await stop();
  stage = 'disabled-http';
  await start(false);
  for (const [route, method, body] of [['/api/ai/ask', 'POST', { question: 'test' }], ['/api/ai/history', 'GET'], ['/api/ai/unknown', 'GET']]) {
    const response = await request(route, method, body);
    check('disabled:' + route, response.status === 503 && response.json?.error?.code === 'DEMO_DISABLED' && response.cache === 'no-store', { http: response.status });
  }
  const after = await pool.query('SELECT (SELECT count(*) FROM ai_qa_logs)::int AS ai, (SELECT count(*) FROM todo_tasks)::int AS todo, (SELECT count(*) FROM products)::int AS products');
  report.after = after.rows[0];
  check('row-count-deltas', report.after.ai === report.before.ai + (hasAiKey ? 1 : 0) && report.after.todo === report.before.todo && report.after.products === report.before.products);
  report.status = hasAiKey ? 'pass' : 'incomplete';
  if (!hasAiKey) process.exitCode = 1;
}
main().catch(() => {
  report.failureStage = stage;
  process.exitCode = 1;
}).finally(async () => {
  // Stop only the child owned by this script. Never kill an existing server.
  await stop();
  if (pool) await pool.end();
  report.finishedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
});
