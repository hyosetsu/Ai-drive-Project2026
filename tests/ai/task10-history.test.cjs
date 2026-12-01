'use strict';

require('tsx/cjs');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { setImmediate } = require('node:timers/promises');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

process.env.DATABASE_URL = 'postgresql://test@127.0.0.1:1/unused';
const { pool } = require('../../db.ts');
const { listAiHistory } = require('../../src/apps/ai/aiController.ts');

const sentinel = 'TASK10_PRIVATE_FAILURE';
const source = readFileSync(path.resolve(__dirname, '../../public/ai/app.js'), 'utf8');

function screen(fetch) {
  const elements = new Map();
  function element() {
    return {
      textContent: '', hidden: false, disabled: false, dataset: {}, children: [], handlers: {},
      addEventListener(name, handler) { this.handlers[name] = handler; },
      replaceChildren() { this.children = []; },
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); },
    };
  }
  function get(id) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  }
  const document = {
    getElementById: get,
    addEventListener(_name, start) { start(); },
    createElement: element,
    createDocumentFragment: element,
  };
  runInNewContext(source, { document, fetch });
  return {
    status: get('history-status'), error: get('history-error'), list: get('history-list'),
    reload: get('history-reload'),
  };
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
}

for (const [label, reply, message] of [
  ['database 500', () => json({ success: false, error: { code: 'HISTORY_UNAVAILABLE', message: sentinel } }, 500), '履歴を取得できませんでした。'],
  ['database 503', () => json({ success: false, error: { code: 'HISTORY_UNAVAILABLE', message: sentinel } }, 503), '履歴を取得できませんでした。'],
  ['disabled demo', () => json({ success: false, error: { code: 'DEMO_DISABLED' } }, 503), '現在、AI履歴機能は利用できません。'],
  ['HTML login page', () => new Response('<html>Login</html>', { headers: { 'Content-Type': 'text/html' } }), '履歴の取得に失敗しました。'],
  ['broken JSON', () => new Response('{', { headers: { 'Content-Type': 'application/json' } }), '履歴の取得に失敗しました。'],
  ['missing items array', () => json({ success: true, data: [] }), '履歴の取得に失敗しました。'],
  ['non-array items', () => json({ success: true, items: {} }), '履歴の取得に失敗しました。'],
  ['invalid item', () => json({ success: true, items: [{ id: 1 }] }), '履歴の取得に失敗しました。'],
  ['unexpected successful HTTP status', () => json({ success: true, items: [] }, 201), '履歴の取得に失敗しました。'],
]) {
  test(label + ' shows an error and supports manual recovery', async () => {
    let calls = 0;
    const page = screen(async () => ++calls === 1 ? reply() : json({ success: true, items: [] }));
    await setImmediate();
    assert.equal(page.status.textContent, '');
    assert.equal(page.error.hidden, false);
    assert.ok(page.error.textContent.startsWith(message));
    assert.ok(!page.error.textContent.includes(sentinel));
    assert.equal(page.list.children.length, 0);
    assert.equal(page.reload.disabled, false);
    assert.equal(calls, 1);

    page.reload.handlers.click();
    await setImmediate();
    assert.equal(page.error.hidden, true);
    assert.equal(page.status.textContent, '履歴なし');
    assert.equal(calls, 2);
  });
}

test('an older JSON body cannot overwrite the latest history error', async () => {
  let resolveBody;
  const olderBody = new Promise(resolve => { resolveBody = resolve; });
  let calls = 0;
  const page = screen(async () => {
    if (++calls === 1) {
      return { status: 200, ok: true, headers: new Headers({ 'Content-Type': 'application/json' }), json: () => olderBody };
    }
    return json({ success: false, error: { code: 'HISTORY_UNAVAILABLE' } }, 503);
  });
  await setImmediate();
  // The successful ask flow can start a new history request while a previous body is pending.
  page.reload.handlers.click();
  await setImmediate();
  resolveBody({ success: true, items: [] });
  await setImmediate();
  assert.equal(page.status.textContent, '');
  assert.equal(page.error.hidden, false);
  assert.ok(page.error.textContent.startsWith('履歴を取得できませんでした。'));
});

for (const [label, failure, status] of [
  ['closed connection', new Error('Connection terminated unexpectedly'), 503],
  ['connection timeout', new Error('Connection terminated due to connection timeout'), 503],
  ['socket reset', Object.assign(new Error(sentinel), { code: 'ECONNRESET' }), 503],
  ['invalid SQL', Object.assign(new Error(sentinel), { code: '42P01' }), 500],
]) {
  test(label + ' returns HISTORY_UNAVAILABLE without an items array', async t => {
    const query = t.mock.method(pool, 'query', async () => { throw failure; });
    const res = {
      locals: { requestId: 'test-request-id' },
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; },
    };
    await listAiHistory({}, res);
    assert.equal(query.mock.callCount(), 1);
    assert.equal(res.statusCode, status);
    assert.deepEqual(res.body, {
      success: false,
      error: { code: 'HISTORY_UNAVAILABLE', message: '履歴を取得できませんでした', requestId: 'test-request-id' },
    });
  });
}
