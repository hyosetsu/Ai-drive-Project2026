'use strict';

require('tsx/cjs');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createServer } = require('node:http');
const test = require('node:test');
const { DatabaseError } = require('pg');

process.env.DATABASE_URL = 'postgresql://test@127.0.0.1:1/unused';
process.env.GEMINI_API_KEY = 'TASK09_ISOLATED_KEY';
process.env.NODE_ENV = 'development';
process.env.AI_DEMO_ENABLED = 'true';
delete process.env.VERCEL_ENV;

const { pool } = require('../../db.ts');
const { askAi, listAiHistory } = require('../../src/apps/ai/aiController.ts');

const answer = 'TASK09_ISOLATED_ANSWER';
let replies;
let geminiCalls;
let gemini;

test.before(async () => {
  gemini = createServer(async (req, res) => {
    for await (const _chunk of req) { /* Drain the request body. */ }
    geminiCalls++;
    const { status, body } = replies;
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve, reject) => {
    gemini.once('error', reject);
    gemini.listen(0, '127.0.0.1', resolve);
  });
  process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${gemini.address().port}`;
});

test.beforeEach(() => {
  geminiCalls = 0;
  replies = {
    status: 200,
    body: { candidates: [{ content: { parts: [{ text: answer }] } }] },
  };
});

test.after(async () => {
  if (gemini) await new Promise(resolve => gemini.close(resolve));
});

function response() {
  return {
    locals: { requestId: 'test-request-id' },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; },
  };
}

async function ask(res = response()) {
  const req = { body: { question: 'TASK09_ISOLATED_QUESTION' }, socket: { remoteAddress: '127.0.0.1' } };
  await askAi(req, res);
  return res;
}

function expectError(res, status, code) {
  assert.equal(res.statusCode, status);
  assert.equal(res.payload.success, false);
  assert.equal(res.payload.error.code, code);
  assert.equal(res.payload.error.requestId, 'test-request-id');
  assert.equal('data' in res.payload, false);
  assert.ok(!JSON.stringify(res.payload).includes(answer));
}

for (const [label, response, status, code] of [
  ['upstream HTTP 503', { status: 503, body: { error: { code: 503, message: answer } } }, 502, 'AI_UNAVAILABLE'],
  ['no answer', { status: 200, body: { candidates: [] } }, 502, 'AI_UNAVAILABLE'],
  ['upstream HTTP 504', { status: 504, body: { error: { code: 504, message: answer } } }, 504, 'AI_TIMEOUT'],
]) {
  test(label + ' issues one Gemini request and no DB calls', async t => {
    replies = response;
    const connect = t.mock.method(pool, 'connect', async () => assert.fail('unexpected DB connection'));
    expectError(await ask(), status, code);
    assert.equal(geminiCalls, 1);
    assert.equal(connect.mock.callCount(), 0);
  });
}

function postgresError(code, severity = 'ERROR') {
  return Object.assign(new DatabaseError(answer, 0, 'error'), { code, severity });
}

for (const [label, error, expectedStatus, expectedCode, discard] of [
  ['TEST-AI-D005-01 INSERT is refused with 42501', postgresError('42501'), 500, 'SAVE_FAILED', false],
  ['TEST-AI-D005-01 INSERT is refused with P0001', postgresError('P0001'), 500, 'SAVE_FAILED', false],
  ['connection-class SQLSTATE', postgresError('08006'), 503, 'SAVE_RESULT_UNKNOWN', true],
  ['server shutdown', postgresError('57P01', 'FATAL'), 503, 'SAVE_RESULT_UNKNOWN', true],
  ['resource exhaustion', postgresError('53300'), 503, 'SAVE_RESULT_UNKNOWN', true],
  ['unknown class', postgresError('XX000'), 503, 'SAVE_RESULT_UNKNOWN', true],
  ['invalid SQLSTATE', postgresError('42'), 503, 'SAVE_RESULT_UNKNOWN', true],
  ['matching properties without a driver response', { code: '42501', severity: 'ERROR' }, 503, 'SAVE_RESULT_UNKNOWN', true],
  ['TEST-AI-D005-02b INSERT response is lost', new Error(answer), 503, 'SAVE_RESULT_UNKNOWN', true],
]) {
  test(label, async t => {
    const client = new EventEmitter();
    client.query = t.mock.fn(async () => { throw error; });
    client.release = t.mock.fn();
    t.mock.method(pool, 'connect', async () => client);
    const select = t.mock.method(pool, 'query', async () => assert.fail('unexpected follow-up query'));
    expectError(await ask(), expectedStatus, expectedCode);
    assert.equal(geminiCalls, 1);
    assert.equal(client.query.mock.callCount(), 1);
    assert.match(client.query.mock.calls[0].arguments[0], /^INSERT INTO ai_qa_logs/);
    assert.equal(select.mock.callCount(), 0);
    assert.deepEqual(client.release.mock.calls.map(call => call.arguments), [[discard]]);
  });
}

test('TEST-AI-D005-02a failure before INSERT stays unknown', async t => {
  const connect = t.mock.method(pool, 'connect', async () => { throw postgresError('42501'); });
  const query = t.mock.method(pool, 'query', async () => assert.fail('unexpected query'));
  expectError(await ask(), 503, 'SAVE_RESULT_UNKNOWN');
  assert.equal(geminiCalls, 1);
  assert.equal(connect.mock.callCount(), 1);
  assert.equal(query.mock.callCount(), 0);
});

test('history SELECT outage uses HISTORY_UNAVAILABLE', async t => {
  const query = t.mock.method(pool, 'query', async () => { throw postgresError('08006'); });
  const res = response();
  await listAiHistory({}, res);
  expectError(res, 503, 'HISTORY_UNAVAILABLE');
  assert.equal(query.mock.callCount(), 1);
  assert.equal(geminiCalls, 0);
});

test('TEST-AI-N007-02 a failure sending 201 leaves the completed INSERT alone', async t => {
  const client = new EventEmitter();
  client.query = t.mock.fn(async (_sql, [prompt, responseText]) => ({
    rows: [{ id: '1', prompt, response_text: responseText, created_at: new Date() }],
  }));
  client.release = t.mock.fn();
  t.mock.method(pool, 'connect', async () => client);
  const res = response();
  const transportFailure = new Error('HTTP response lost');
  const send = t.mock.method(res, 'json', () => { throw transportFailure; });

  await assert.rejects(ask(res), error => error === transportFailure);
  assert.equal(res.statusCode, 201);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(geminiCalls, 1);
  assert.equal(client.query.mock.callCount(), 1);
  assert.deepEqual(client.release.mock.calls.map(call => call.arguments), [[false]]);
});
