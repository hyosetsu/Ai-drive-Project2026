'use strict';

require('tsx/cjs');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createServer, request } = require('node:http');
const test = require('node:test');
const express = require('express');

process.env.DATABASE_URL = 'postgresql://test@127.0.0.1:1/unused';
const { pool } = require('../../db.ts');
const { aiRouter } = require('../../src/apps/ai/aiRouter.ts');
const canonical = 'example-preview.vercel.app';
const branchAlias = 'example-git-feature-ai-app.vercel.app';
let server;
let peerAddress;

test.before(async () => {
  const app = express();
  app.use((req, _res, next) => {
    if (peerAddress !== undefined) {
      Object.defineProperty(req.socket, 'remoteAddress', { configurable: true, value: peerAddress });
    }
    next();
  });
  app.use('/api/ai', aiRouter);
  await new Promise((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', resolve);
    server.once('error', reject);
  });
});

test.beforeEach(() => {
  peerAddress = undefined;
  Object.assign(process.env, {
    NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'feature/ai-app', VERCEL_URL: canonical,
    VERCEL_BRANCH_URL: branchAlias, AI_PREVIEW_ENABLED: 'true', AI_DEMO_ENABLED: 'true',
  });
});

test.after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

function send(path, host, body, extraHeaders = {}) {
  const headers = { Host: host, ...extraHeaders };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port: server.address().port, path, headers,
      method: body === undefined ? 'GET' : 'POST',
    }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, cache: res.headers['cache-control'], json: JSON.parse(text) }); }
        catch (err) { reject(err); }
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}

for (const host of [canonical, branchAlias]) {
  test('Vercel Preview opt-in permits expected routes on ' + host, async t => {
    peerAddress = '192.0.2.10';
    const query = t.mock.method(pool, 'query', async () => ({ rows: [] }));
    assert.deepEqual(await send('/api/ai/history', host), {
      status: 200, cache: 'no-store', json: { success: true, items: [] },
    });
    assert.equal(query.mock.callCount(), 1);
    const result = await send('/api/ai/ask', host, '{"question":123}');
    assert.equal(result.status, 400);
    assert.equal(result.json.error.code, 'INVALID_BODY');
    assert.equal(query.mock.callCount(), 1);
  });
}

for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
  test('local development permits both AI routes from ' + address, async t => {
    process.env.NODE_ENV = 'development';
    delete process.env.VERCEL_ENV;
    peerAddress = address;
    const query = t.mock.method(pool, 'query', async () => ({ rows: [] }));

    const history = await send('/api/ai/history', 'localhost');
    assert.equal(history.status, 200);
    assert.deepEqual(history.json.items, []);
    assert.equal(query.mock.callCount(), 1);

    const ask = await send('/api/ai/ask', 'localhost', '{"question":123}');
    assert.equal(ask.status, 400);
    assert.equal(ask.json.error.code, 'INVALID_BODY');
  });
}

test('the opt-in Preview generation path saves a mock answer before returning 201', async t => {
  let generated = 0;
  const gemini = createServer(async (req, res) => {
    for await (const _chunk of req) { /* Drain the mock request body. */ }
    generated++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'mock answer' }] } }] }));
  });
  await new Promise((resolve, reject) => {
    gemini.listen(0, '127.0.0.1', resolve);
    gemini.once('error', reject);
  });
  t.after(async () => {
    delete process.env.GOOGLE_GEMINI_BASE_URL;
    delete process.env.GEMINI_API_KEY;
    await new Promise(resolve => gemini.close(resolve));
  });
  process.env.GEMINI_API_KEY = 'fixture-only-key';
  process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${gemini.address().port}`;

  const client = new EventEmitter();
  client.query = t.mock.fn(async (_sql, [prompt, response]) => ({
    rows: [{ id: '1', prompt, response_text: response, created_at: new Date('2026-12-01T00:00:00Z') }],
  }));
  client.release = t.mock.fn();
  t.mock.method(pool, 'connect', async () => client);
  const result = await send('/api/ai/ask', branchAlias, '{"question":"preview test"}');
  assert.equal(result.status, 201);
  assert.equal(result.cache, 'no-store');
  assert.equal(result.json.data.response, 'mock answer');
  assert.equal(generated, 1);
  assert.equal(client.query.mock.callCount(), 1);
  assert.match(client.query.mock.calls[0].arguments[0], /^INSERT INTO ai_qa_logs/);
  assert.equal(client.release.mock.callCount(), 1);
});

for (const [label, change, host = canonical] of [
  ['local development with a non-loopback peer', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.VERCEL_ENV;
    peerAddress = '192.0.2.10';
  }, 'localhost'],
  ['local loopback with NODE_ENV unset', () => {
    delete process.env.NODE_ENV;
    delete process.env.VERCEL_ENV;
  }, 'localhost'],
  ['Production with both opt-ins set', () => { process.env.VERCEL_ENV = 'production'; }],
  ['Preview opt-in missing', () => { delete process.env.AI_PREVIEW_ENABLED; }],
  ['non-Vercel runtime', () => { delete process.env.VERCEL; }],
  ['different Git branch', () => { process.env.VERCEL_GIT_COMMIT_REF = 'main'; }],
  ['unlisted host with a claimed forwarded host', () => {}, 'unlisted.example'],
  ['empty host and missing Vercel URLs', () => {
    delete process.env.VERCEL_URL;
    delete process.env.VERCEL_BRANCH_URL;
  }, ''],
]) {
  test(label + ' rejects both AI APIs before parsing or database access', async t => {
    change();
    const query = t.mock.method(pool, 'query', async () => assert.fail('unexpected DB query'));
    const connect = t.mock.method(pool, 'connect', async () => assert.fail('unexpected DB connection'));
    for (const [path, body] of [['/api/ai/history', undefined], ['/api/ai/ask', '{invalid']]) {
      const result = await send(path, host, body, {
        'X-Forwarded-Host': canonical,
        'X-Forwarded-For': '127.0.0.1',
      });
      assert.equal(result.status, 503);
      assert.equal(result.cache, 'no-store');
      assert.equal(result.json.error.code, 'DEMO_DISABLED');
    }
    assert.equal(query.mock.callCount(), 0);
    assert.equal(connect.mock.callCount(), 0);
  });
}
