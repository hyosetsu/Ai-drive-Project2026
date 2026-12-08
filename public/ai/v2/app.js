(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const ui = Object.fromEntries(['demo-status', 'conversation-count', 'new-conversation', 'conversations-reload',
    'list-status', 'list-error', 'conversation-list', 'conversation-heading', 'conversation-meta', 'history-reload',
    'history-status', 'history-error', 'turn-list', 'question-form', 'prompt', 'prompt-count', 'question-submit',
    'submit-status', 'submit-error', 'unknown-save', 'unknown-guide', 'unknown-list', 'unknown-history'].map(id => [id, $(id)]));
  const state = { conversations: [], selectedId: null, turns: [], listReady: false, historyReady: false,
    loadingList: false, loadingHistory: false, disabled: false, processing: false, listSequence: 0, historySequence: 0,
    submitting: false, sendSequence: 0, unknown: null };
  const pending = new Set();
  const idValid = id => typeof id === 'string' && /^[1-9][0-9]{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;
  const textValid = text => typeof text === 'string' && text.trim().length > 0 && Array.from(text).every(char => {
    const code = char.codePointAt(0); return code !== 0 && (code < 0xD800 || code > 0xDFFF);
  });
  const dateValid = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
  const dateText = value => new Date(value).toLocaleString('ja-JP', { hour12: false });
  const normalized = value => value.replace(/^[\s\u200B]+|[\s\u200B]+$/gu, '');
  const promptValid = value => textValid(normalized(value)) && Array.from(normalized(value)).length <= 2000;
  const unknownReviewed = () => !state.unknown || (state.unknown.id === null ? state.unknown.listChecked : state.unknown.historyChecked);
  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function error(area, message = '') { ui[area + '-error'].textContent = message; ui[area + '-error'].hidden = !message; }
  function controls() {
    const ready = state.listReady && !state.loadingList && !state.disabled && !state.submitting;
    ui['new-conversation'].disabled = !ready;
    ui['conversations-reload'].disabled = state.loadingList || state.disabled || state.submitting;
    ui['history-reload'].disabled = !ready || !state.selectedId || state.loadingHistory;
    ui.prompt.disabled = !ready;
    ui['question-submit'].disabled = !ready || !promptValid(ui.prompt.value) || state.loadingHistory
      || (state.selectedId !== null && (!state.historyReady || state.processing)) || !unknownReviewed();
    ui['unknown-list'].disabled = state.disabled || state.submitting || state.loadingList;
    ui['unknown-history'].disabled = !ready || !state.unknown?.id || state.loadingHistory;
    for (const button of ui['conversation-list'].querySelectorAll('button')) button.disabled = !ready;
  }
  function countPrompt() { ui['prompt-count'].textContent = Array.from(normalized(ui.prompt.value)).length + ' / 2,000文字'; controls(); }
  function renderUnknown() {
    ui['unknown-save'].hidden = !state.unknown;
    ui['unknown-guide'].textContent = !state.unknown ? '' : state.unknown.id === null
      ? 'まず会話一覧を再取得し、保存された会話がないか確認してください。見つかった会話は選択して再開できます。'
      : '対象は会話ID ' + state.unknown.id + 'です。最新の履歴を確認し、処理中の表示が消えてから通常送信できます。';
    controls();
  }
  function renderList() {
    ui['conversation-list'].replaceChildren();
    ui['conversation-count'].textContent = state.listReady ? String(state.conversations.length) : '—';
    for (const conversation of state.conversations) {
      const item = node('li'), button = node('button', undefined, 'conversation-choice');
      button.type = 'button'; button.dataset.conversationId = conversation.id;
      button.setAttribute('aria-current', String(conversation.id === state.selectedId));
      button.append(node('span', conversation.title, 'conversation-title'), node('span', 'ID ' + conversation.id + ' · ' + dateText(conversation.createdAt), 'meta'));
      button.addEventListener('click', () => selectConversation(conversation.id));
      item.append(button); ui['conversation-list'].append(item);
    }
    controls();
  }
  function renderHeading() {
    const conversation = state.conversations.find(item => item.id === state.selectedId);
    ui['conversation-heading'].textContent = conversation ? conversation.title : '新しい会話（未保存）';
    ui['conversation-meta'].textContent = conversation ? 'ID ' + conversation.id + ' · ' + dateText(conversation.createdAt) : '';
  }
  function renderTurns() {
    ui['turn-list'].replaceChildren();
    // The API returns descending order. Copy it; never mutate or re-sort it.
    for (const turn of [...state.turns].reverse()) {
      const item = node('li', undefined, 'turn');
      item.append(node('h3', 'あなたの質問'), node('p', turn.prompt, 'message question'),
        node('h3', 'AIの回答', 'answer-heading'), node('p', turn.response, 'message'), node('p', dateText(turn.createdAt), 'meta'));
      ui['turn-list'].append(item);
    }
  }
  function clearHistory() {
    state.historySequence++; state.turns = []; state.historyReady = false; state.loadingHistory = false; state.processing = false;
    ui['turn-list'].replaceChildren(); ui['history-status'].textContent = ''; error('history');
  }
  function erase() {
    state.listSequence++; state.sendSequence++; state.submitting = false; state.unknown = null;
    clearHistory(); state.conversations = []; state.selectedId = null; state.listReady = false;
    state.loadingList = false; ui.prompt.value = ''; countPrompt(); error('list');
    ui['list-status'].textContent = ''; ui['submit-status'].textContent = ''; error('submit'); renderUnknown(); renderList(); renderHeading();
    for (const controller of pending) controller.abort();
  }
  function stop() {
    state.disabled = true; erase();
    ui['demo-status'].textContent = '現在AI機能は利用できません。'; controls();
  }
  async function fetchJson(path, init = {}, timeoutMs = 10000) {
    const controller = new AbortController(); pending.add(controller);
    let rejectAbort;
    const onAbort = () => rejectAbort(new Error('Wait exceeded'));
    const aborted = new Promise((_resolve, reject) => { rejectAbort = reject; });
    controller.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await Promise.race([aborted, (async () => {
        const response = await fetch('/api/ai/v2/conversations' + path, { method: 'GET', ...init, cache: 'no-store', signal: controller.signal });
        if (!(response.headers.get('content-type') || '').includes('application/json')) throw new Error('Invalid response');
        const data = await response.json();
        if (data?.error?.code === 'DEMO_DISABLED') { stop(); throw new Error('Disabled'); }
        return { response, data };
      })()]);
    } finally { clearTimeout(timer); controller.signal.removeEventListener('abort', onAbort); pending.delete(controller); }
  }
  async function request(path) {
    const { response, data } = await fetchJson(path);
    if (response.status !== 200 || data?.success !== true) throw new Error('Read unavailable');
    return data;
  }
  async function loadList(afterSave = false) {
    if (state.disabled || state.loadingList || (state.submitting && !afterSave)) return;
    const sequence = ++state.listSequence;
    state.loadingList = true; controls(); error('list'); ui['list-status'].textContent = '会話一覧を読み込んでいます…';
    try {
      const data = await request('');
      if (state.disabled || sequence !== state.listSequence) return;
      if (!Array.isArray(data.items) || data.items.some(item => !item || !idValid(item.id) || !textValid(item.title)
        || Array.from(item.title).length > 40 || !dateValid(item.createdAt)) || new Set(data.items.map(item => item.id)).size !== data.items.length) throw new Error('Invalid list');
      if (afterSave && !data.items.some(item => item.id === state.selectedId)) throw new Error('Saved conversation missing');
      state.conversations = data.items; state.listReady = true;
      if (state.unknown?.id === null) state.unknown.listChecked = true;
      if (state.selectedId && !data.items.some(item => item.id === state.selectedId)) {
        clearHistory(); state.selectedId = null; ui.prompt.value = ''; countPrompt();
        ui['history-status'].textContent = '選択していた会話は一覧にありません。会話を選び直してください。';
      } else if (!state.selectedId) ui['history-status'].textContent = '一覧から会話を選ぶか、新しい会話の下書きを始めてください。';
      ui['list-status'].textContent = data.items.length ? data.items.length + '件の保存済み会話' : '保存した会話はまだありません。';
      ui['demo-status'].textContent = '会話一覧を確認しました。保存した会話を選ぶと履歴を表示します。';
      renderList(); renderHeading(); renderUnknown();
    } catch {
      if (state.disabled || sequence !== state.listSequence) return;
      if (!afterSave) {
        // Block submission until recovery while keeping the draft tied to its selected conversation.
        state.listReady = false;
        renderList();
      }
      ui['list-status'].textContent = ''; ui['demo-status'].textContent = '会話一覧を確認できませんでした。再取得してください。';
      error('list', '会話一覧を取得できませんでした。「一覧を再取得」で確認してください。');
    } finally {
      if (sequence === state.listSequence) { state.loadingList = false; controls(); }
    }
  }
  async function loadHistory(id, afterSave = false) {
    if (state.disabled || (state.submitting && !afterSave)) return;
    const savedTurns = afterSave ? state.turns : [];
    clearHistory(); if (afterSave) { state.turns = savedTurns; renderTurns(); }
    const sequence = state.historySequence;
    if (state.unknown?.id === id) state.unknown.historyChecked = false;
    state.loadingHistory = true; controls(); ui['history-status'].textContent = '履歴を読み込んでいます…';
    try {
      const data = await request('/' + id + '/turns');
      if (state.disabled || state.selectedId !== id || sequence !== state.historySequence) return;
      if (data.conversationId !== id || typeof data.processing !== 'boolean' || !Array.isArray(data.items) || data.items.length > 20
        || data.items.some(item => !item || !idValid(item.id) || item.conversationId !== id || !textValid(item.prompt)
          || !textValid(item.response) || !dateValid(item.createdAt)) || new Set(data.items.map(item => item.id)).size !== data.items.length) throw new Error('Invalid history');
      state.turns = data.items; state.historyReady = true; state.processing = data.processing; renderTurns();
      if (state.unknown?.id === id) state.unknown.historyChecked = !data.processing;
      ui['history-status'].textContent = data.processing ? 'この会話は処理中です。しばらくして履歴を再取得してください。'
        : data.items.length ? '最新' + data.items.length + '往復を表示しています。' : 'この会話には保存済みのやり取りがありません。';
    } catch {
      if (state.disabled || state.selectedId !== id || sequence !== state.historySequence) return;
      state.turns = savedTurns; state.historyReady = false; renderTurns(); ui['history-status'].textContent = '';
      error('history', '履歴を取得できませんでした。「履歴を再取得」で確認してください。');
    } finally {
      if (sequence === state.historySequence) { state.loadingHistory = false; controls(); }
    }
  }
  function discardAllowed() { return !ui.prompt.value || window.confirm('未送信の下書きを破棄して移動しますか？'); }
  function selectConversation(id) {
    if (state.disabled || state.submitting || !state.listReady || state.loadingList) return;
    if (state.selectedId === id) return;
    if (!discardAllowed()) return;
    if (!state.unknown) { ui['submit-status'].textContent = ''; error('submit'); }
    ui.prompt.value = ''; countPrompt(); state.selectedId = id; renderHeading(); renderList(); void loadHistory(id);
  }
  function startNew() {
    if (state.disabled || state.submitting || !state.listReady || state.loadingList || !discardAllowed()) return;
    if (!state.unknown) { ui['submit-status'].textContent = ''; error('submit'); }
    clearHistory(); state.selectedId = null; state.historyReady = true; ui.prompt.value = ''; countPrompt(); renderHeading(); renderList();
    ui['history-status'].textContent = 'まだ保存されていない新しい会話です。';
  }
  const failures = {
    INVALID_BODY: [400, '質問の形式を確認してください。'],
    INVALID_PROMPT: [400, '質問は保存可能な文字で1～2,000文字を入力してください。'],
    INVALID_CONVERSATION_ID: [400, '会話を一覧から選び直してください。'],
    CONVERSATION_NOT_FOUND: [404, '会話が見つかりません。一覧を確認するか新しい会話を開始してください。'],
    CONVERSATION_BUSY: [409, 'この会話は処理中です。履歴を確認してから質問してください。'],
    CONTEXT_LIMIT_EXCEEDED: [422, '会話が入力上限を超えています。質問を短くするか新しい会話を開始してください。'],
    PAYLOAD_TOO_LARGE: [413, '質問が大きすぎます。短くしてください。'],
    UNSUPPORTED_CONTENT_ENCODING: [415, '質問の送信形式に対応していません。'],
    CONTEXT_UNAVAILABLE: [503, '文脈を取得できませんでした。履歴を確認してください。'],
    AI_OUTPUT_LIMIT: [503, '回答が出力上限に達しました。質問を修正するか新しい会話を開始してください。'],
    AI_UNAVAILABLE: [503, 'AIの回答を取得できませんでした。質問を修正して通常送信できます。'],
    SAVE_FAILED: [503, '質問と回答は保存されませんでした。入力を確認して通常送信できます。'],
    AI_TIMEOUT: [504, 'AIの待機時間を超えました。今回は保存されていません。'],
    REQUEST_TIMEOUT: [504, '処理期限を超えました。今回は保存されていません。'],
  };
  function validSavedTurn(item, id, prompt) {
    return item && idValid(item.id) && item.conversationId === id && item.prompt === prompt
      && textValid(item.response) && dateValid(item.createdAt);
  }
  async function submit(event) {
    event.preventDefault();
    if (state.disabled || state.submitting || !state.listReady || state.loadingList) return;
    if (!promptValid(ui.prompt.value)) { error('submit', failures.INVALID_PROMPT[1]); return; }
    if (state.loadingHistory || (state.selectedId && (!state.historyReady || state.processing)) || !unknownReviewed()) {
      error('submit', '先に会話一覧・対象会話の最新履歴と処理状態を確認してください。'); return;
    }
    if (state.unknown && !window.confirm('質問や会話がすでに保存されている可能性があります。同じ内容が重複して保存されるリスクを理解したうえで、通常送信しますか？')) return;
    const id = state.selectedId, prompt = normalized(ui.prompt.value), sequence = ++state.sendSequence;
    let saved = false;
    state.historySequence++; state.unknown = null; state.submitting = true; renderUnknown(); controls(); error('submit');
    ui['submit-status'].textContent = '質問を送信しています。画面を切り替えずにお待ちください…';
    try {
      const { response, data } = await fetchJson(id === null ? '' : '/' + id + '/turns', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }),
      }, 45000);
      if (state.disabled || sequence !== state.sendSequence) return;
      if (response.status !== 201 || data?.success !== true) {
        const failure = data?.success === false && data.error?.saveState === 'not_saved'
          && typeof data.error.requestId === 'string' && data.error.requestId.length > 0 && failures[data.error.code];
        if (failure && failure[0] === response.status) {
          error('submit', failure[1]); ui['submit-status'].textContent = '今回は保存されていません。下書きは保持しています。';
          if (data.error.code === 'CONVERSATION_BUSY' || data.error.code === 'CONVERSATION_NOT_FOUND') {
            state.historyReady = false; state.processing = data.error.code === 'CONVERSATION_BUSY';
          }
          return;
        }
        throw new Error('Save result unknown');
      }
      const savedId = id === null ? data.conversation?.id : id;
      if (!idValid(savedId) || !validSavedTurn(data.item, savedId, prompt)
        || (id === null && (!textValid(data.conversation.title) || Array.from(data.conversation.title).length > 40
          || !dateValid(data.conversation.createdAt)))) throw new Error('Invalid success');
      saved = true;
      state.selectedId = savedId;
      if (id === null) state.conversations = [data.conversation, ...state.conversations.filter(item => item.id !== savedId)];
      state.turns = [data.item, ...state.turns.filter(item => item.id !== data.item.id)].slice(0, 20);
      state.processing = false; state.historyReady = true; ui.prompt.value = ''; countPrompt();
      renderList(); renderHeading(); renderTurns();
      ui['submit-status'].textContent = '保存が完了しました（会話ID ' + savedId + '）。一覧・履歴の再取得に失敗しても、この保存は完了しています。';
      await loadList(true);
      if (!state.disabled && sequence === state.sendSequence) await loadHistory(savedId, true);
    } catch {
      if (state.disabled || sequence !== state.sendSequence) return;
      if (saved) { state.historyReady = false; error('history', '保存は完了しました。最新履歴を再取得してください。'); return; }
      state.unknown = { id, listChecked: false, historyChecked: false };
      if (id !== null) state.historyReady = false;
      ui['submit-status'].textContent = ''; error('submit'); renderUnknown();
    } finally {
      if (sequence === state.sendSequence) { state.submitting = false; controls(); }
    }
  }
  function initialize() {
    state.disabled = false; erase(); ui['demo-status'].textContent = '利用状態を確認しています…'; void loadList();
  }
  ui['new-conversation'].addEventListener('click', startNew);
  ui['conversations-reload'].addEventListener('click', () => { void loadList(); });
  ui['history-reload'].addEventListener('click', () => {
    if (!state.disabled && !state.submitting && state.listReady && state.selectedId && !state.loadingHistory) void loadHistory(state.selectedId);
  });
  ui.prompt.addEventListener('input', countPrompt);
  ui['question-form'].addEventListener('submit', event => { void submit(event); });
  ui['unknown-list'].addEventListener('click', () => { void loadList(); });
  ui['unknown-history'].addEventListener('click', () => {
    if (state.disabled || state.submitting || !state.unknown?.id || state.loadingHistory || !state.listReady || state.loadingList) return;
    if (state.selectedId === state.unknown.id) void loadHistory(state.selectedId);
    else selectConversation(state.unknown.id);
  });
  window.addEventListener('pagehide', () => { state.disabled = true; erase(); ui['demo-status'].textContent = '利用状態を再確認してください。'; });
  window.addEventListener('pageshow', event => { if (event.persisted) initialize(); });
  initialize();
})();
