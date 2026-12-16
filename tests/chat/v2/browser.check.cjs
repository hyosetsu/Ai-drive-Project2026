'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { browserImport } = require('./regression.check.cjs');
const { configFor, start } = require('./seats.check.cjs');

async function run() {
  const url = new URL(process.env.CHAT_V2_DATABASE_URL);
  assert.equal(url.hostname, process.env.CHAT_V2_TEST_HOST);
  assert.equal(url.pathname, '/chat_v2_development');
  const children = [];
  const name = '<img src=x onerror=alert(1)> ' + randomUUID().slice(0, 8);
  const body = '<script>alert(1)</script>';
  const config = configFor('http://127.0.0.1');
  const pool = config.databasePool();
  try {
    const preview = process.env.CHAT_V2_PREVIEW_SHARE_URL && new URL(process.env.CHAT_V2_PREVIEW_SHARE_URL);
    if (preview) {
      assert.equal(preview.protocol, 'https:');
      assert.match(preview.hostname, /^ai-drive-project2026-git-(feature-chat-v2|codex-chat09)-hyosetsus-projects\.vercel\.app$/);
    }
    const origin = preview ? preview.origin : await start(children);
    await browserImport(origin, async cdp => {
      const evaluate = async expression => {
        const reply = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        assert.equal(reply.exceptionDetails, undefined, JSON.stringify(reply.exceptionDetails));
        return reply.result.value;
      };
      const scenario = (steps, values = {}) => evaluate(`(async ({name, body} = {}) => {
        const byId = id => document.getElementById(id);
        const wait = async check => {
          const deadline = performance.now() + 18000;
          while (performance.now() < deadline) {
            if (check()) return;
            await new Promise(resolve => setTimeout(resolve, 40));
          }
          throw new Error('UI timeout: ' + byId('notice')?.textContent);
        };
        ${steps}
      })(${JSON.stringify(values)})`);
      await scenario(`
        await wait(() => byId('rooms-status')?.textContent !== '読み込み中…');
        window.violations = [];
        document.addEventListener('securitypolicyviolation', event => window.violations.push(event.violatedDirective));
        const form = byId('create');
        form.elements.name.value = name;
        form.elements.password.value = 'valid-pass-123';
        form.requestSubmit();
        await wait(() => byId('rooms').textContent.includes(name));
        if (byId('rooms').querySelector('img') || !byId('conversation').hidden) throw Error('Creation rendered unsafe HTML or auto-joined');
        [...byId('rooms').querySelectorAll('button')].find(button => button.getAttribute('aria-label') === name + 'を選択').click();
        const join = byId('join');
        join.elements.password.value = 'incorrect-pass';
        join.requestSubmit();
        await wait(() => byId('notice').textContent.includes('一致しません'));
        if (sessionStorage.getItem('chatV2.seat')) throw Error('Rejected join retained a token');
      `, { name });
      await scenario(`
        byId('join').elements.password.value = 'valid-pass-123';
        byId('join').requestSubmit();
        await wait(() => !byId('conversation').hidden && !byId('send').querySelector('button').disabled);
        const state = JSON.parse(sessionStorage.getItem('chatV2.seat'));
        if (!state || Object.keys(state).sort().join() !== 'leaving,roomId,token' || state.token.length !== 43) throw Error('Unexpected persisted data');
        byId('send').elements.body.value = body;
        window.chatFault.dropNextAck = true;
        byId('send').requestSubmit();
        await wait(() => byId('messages').textContent.includes(body));
        await wait(() => window.chatFault.dropped === 1 && byId('notice').textContent.includes('送信結果が不明'));
        if (byId('send').elements.body.value !== body) throw Error('Uncertain send lost its draft');
        if (byId('messages').querySelector('script') || window.violations.length) throw Error('Unsafe message or CSP violation');
        window.chatFault.socket.close();
        await wait(() => byId('send').querySelector('button').disabled);
        await wait(() => !byId('send').querySelector('button').disabled && byId('messages').textContent.includes(body));
      `, { body });
      const written = await pool.query(`SELECT count(*)::int AS count FROM public.chat_v2_messages m
        JOIN public.chat_v2_rooms r ON r.id = m.room_id WHERE r.name = $1 AND m.body = $2`, [name, body]);
      assert.equal(written.rows[0].count, 1, 'Lost send ACK cannot cause automatic resend');
      await scenario(`
        await wait(() => byId('messages')?.textContent.includes(body) && !byId('send').querySelector('button').disabled);
        byId('history').click();
        await wait(() => byId('notice').textContent.includes('履歴を更新'));
        window.chatFault.dropNextAck = true;
        byId('leave').click();
        await wait(() => window.chatFault.dropped === 2);
        if (!JSON.parse(sessionStorage.getItem('chatV2.seat'))?.leaving) throw Error('Unknown leave lost the recovery credential');
        await wait(() => byId('conversation').hidden && !sessionStorage.getItem('chatV2.seat'));
        if (byId('messages').children.length) throw Error('Conversation remained after leaving');
      `, { body });
      await scenario(`
        await wait(() => [...byId('rooms').querySelectorAll('button')].some(button => button.getAttribute('aria-label') === name + 'を選択'));
        [...byId('rooms').querySelectorAll('button')].find(button => button.getAttribute('aria-label') === name + 'を選択').click();
        byId('join').elements.password.value = 'valid-pass-123';
        byId('join').requestSubmit();
        await wait(() => !byId('conversation').hidden && !byId('send').querySelector('button').disabled);
        const { createChatState } = await import('/chat/v2/chatV2State.js');
        const state = createChatState();
        state.admission = { roomId: '11', generation: '2' };
        if (state.apply({ roomId: '11', generation: '1', messages: [{ id: '1', seq: '1' }], cursor: '1' })
          || state.apply({ roomId: '12', generation: '2', messages: [{ id: '1', seq: '1' }], cursor: '1' })) {
          throw Error('Stale or foreign batch applied');
        }
      `, { name });
      await cdp('Page.reload', {});
      await scenario(`
        await wait(() => byId('messages')?.textContent.includes(body) && !byId('send').querySelector('button').disabled);
      `, { body });
      await pool.query(`UPDATE public.chat_v2_rooms SET created_at = now() - interval '61 seconds',
        ends_at = now() - interval '1 second' WHERE name = $1`, [name]);
      await scenario(`
        await wait(() => byId('conversation').hidden && byId('notice').textContent.includes('終了'));
        if (sessionStorage.getItem('chatV2.seat') || byId('messages').children.length || !byId('send').querySelector('button').disabled) {
          throw Error('Expired conversation retained credentials, messages or send access');
        }
      `);
    }, `if (!window.chatFault) {
      window.chatFault = { dropNextAck: false, dropped: 0, socket: null };
      const BrowserWebSocket = window.WebSocket;
      window.WebSocket = class extends BrowserWebSocket {
        constructor(...args) {
          super(...args);
          if (!String(args[0]).includes('/socket.io/chat-v2/')) return;
          window.chatFault.socket = this;
          this.addEventListener('message', event => {
            if (window.chatFault.dropNextAck && typeof event.data === 'string' && event.data.startsWith('43/chat/v2,')) {
              window.chatFault.dropNextAck = false;
              window.chatFault.dropped++;
              event.stopImmediatePropagation();
            }
          }, true);
        }
      };
    }`, preview?.href);
    for (const child of children) {
      for (const secret of [process.env.CHAT_V2_DATABASE_URL, process.env.CHAT_V2_SOURCE_KEY, 'valid-pass-123', body]) {
        assert.ok(!secret || !child.chatLogs.includes(secret), 'Application log contains a test secret or message');
      }
    }
    console.log('PASS Chrome creation, join, wrong password, safe rendering, posting, reload resume, history, leave and expiry');
  } finally {
    try {
      for (const table of ['password_attempts', 'messages', 'seats']) {
        await pool.query(`DELETE FROM public.chat_v2_${table}
          WHERE room_id IN (SELECT id FROM public.chat_v2_rooms WHERE name = $1)`, [name]);
      }
      await pool.query('DELETE FROM public.chat_v2_rooms WHERE name = $1', [name]);
    } finally {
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
}

run().catch(error => { console.error(error.stack); process.exitCode = 1; });
