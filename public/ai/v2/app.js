(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const ui = Object.fromEntries(['demo-status', 'conversation-count', 'new-conversation', 'conversations-reload',
    'list-status', 'list-error', 'conversation-list', 'conversation-heading', 'conversation-meta', 'history-reload',
    'history-status', 'history-error', 'turn-list', 'question-form', 'prompt', 'prompt-count', 'question-submit'].map(id => [id, $(id)]));
  const state = { conversations: [], selectedId: null, turns: [], listReady: false, historyReady: false,
    loadingList: false, loadingHistory: false, disabled: false, processing: false, listSequence: 0, historySequence: 0 };
  const pending = new Set();
  const idValid = id => typeof id === 'string' && /^[1-9][0-9]{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;
  const textValid = text => typeof text === 'string' && text.trim().length > 0 && Array.from(text).every(char => {
    const code = char.codePointAt(0); return code !== 0 && (code < 0xD800 || code > 0xDFFF);
  });
  const dateValid = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
  const dateText = value => new Date(value).toLocaleString('ja-JP', { hour12: false });
  const normalized = value => value.replace(/^[\s\u200B]+|[\s\u200B]+$/gu, '');
  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function error(area, message = '') { ui[area + '-error'].textContent = message; ui[area + '-error'].hidden = !message; }
  function controls() {
    const ready = state.listReady && !state.loadingList && !state.disabled;
    ui['new-conversation'].disabled = !ready;
    ui['conversations-reload'].disabled = state.loadingList || state.disabled;
    ui['history-reload'].disabled = !ready || !state.selectedId || state.loadingHistory;
    ui.prompt.disabled = !ready;
    // Question submission and unknown-save recovery belong to TASK-V2-10.
    ui['question-submit'].disabled = true;
    for (const button of ui['conversation-list'].querySelectorAll('button')) button.disabled = !ready;
  }
  function countPrompt() { ui['prompt-count'].textContent = Array.from(normalized(ui.prompt.value)).length + ' / 2,000文字'; }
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
    state.listSequence++; clearHistory(); state.conversations = []; state.selectedId = null; state.listReady = false;
    state.loadingList = false; ui.prompt.value = ''; countPrompt(); error('list');
    ui['list-status'].textContent = ''; renderList(); renderHeading();
    for (const controller of pending) controller.abort();
  }
  function stop() {
    state.disabled = true; erase();
    ui['demo-status'].textContent = '現在AI機能は利用できません。'; controls();
  }
  async function request(path) {
    const controller = new AbortController(); pending.add(controller);
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch('/api/ai/v2/conversations' + path, { method: 'GET', cache: 'no-store', signal: controller.signal });
      if (!(response.headers.get('content-type') || '').includes('application/json')) throw new Error('Invalid response');
      const data = await response.json();
      // A stop response invalidates all outstanding reads, even from an old view.
      if (data?.error?.code === 'DEMO_DISABLED') { stop(); throw new Error('Disabled'); }
      if (response.status !== 200 || data?.success !== true) throw new Error('Read unavailable');
      return data;
    } finally { clearTimeout(timer); pending.delete(controller); }
  }
  async function loadList() {
    if (state.disabled || state.loadingList) return;
    const sequence = ++state.listSequence;
    state.loadingList = true; controls(); error('list'); ui['list-status'].textContent = '会話一覧を読み込んでいます…';
    try {
      const data = await request('');
      if (state.disabled || sequence !== state.listSequence) return;
      if (!Array.isArray(data.items) || data.items.some(item => !item || !idValid(item.id) || !textValid(item.title)
        || Array.from(item.title).length > 40 || !dateValid(item.createdAt)) || new Set(data.items.map(item => item.id)).size !== data.items.length) throw new Error('Invalid list');
      state.conversations = data.items; state.listReady = true;
      if (state.selectedId && !data.items.some(item => item.id === state.selectedId)) {
        clearHistory(); state.selectedId = null; ui.prompt.value = ''; countPrompt();
        ui['history-status'].textContent = '選択していた会話は一覧にありません。会話を選び直してください。';
      } else if (!state.selectedId) ui['history-status'].textContent = '一覧から会話を選ぶか、新しい会話の下書きを始めてください。';
      ui['list-status'].textContent = data.items.length ? data.items.length + '件の保存済み会話' : '保存した会話はまだありません。';
      ui['demo-status'].textContent = '会話一覧を確認しました。保存した会話を選ぶと履歴を表示します。';
      renderList(); renderHeading();
    } catch {
      if (state.disabled || sequence !== state.listSequence) return;
      state.listReady = false; state.conversations = []; state.selectedId = null; clearHistory(); renderList(); renderHeading();
      ui['list-status'].textContent = ''; ui['demo-status'].textContent = '会話一覧を確認できませんでした。再取得してください。';
      error('list', '会話一覧を取得できませんでした。「一覧を再取得」で確認してください。');
    } finally {
      if (sequence === state.listSequence) { state.loadingList = false; controls(); }
    }
  }
  async function loadHistory(id) {
    clearHistory(); const sequence = state.historySequence;
    state.loadingHistory = true; controls(); ui['history-status'].textContent = '履歴を読み込んでいます…';
    try {
      const data = await request('/' + id + '/turns');
      if (state.disabled || state.selectedId !== id || sequence !== state.historySequence) return;
      if (data.conversationId !== id || typeof data.processing !== 'boolean' || !Array.isArray(data.items) || data.items.length > 20
        || data.items.some(item => !item || !idValid(item.id) || item.conversationId !== id || !textValid(item.prompt)
          || !textValid(item.response) || !dateValid(item.createdAt)) || new Set(data.items.map(item => item.id)).size !== data.items.length) throw new Error('Invalid history');
      state.turns = data.items; state.historyReady = true; state.processing = data.processing; renderTurns();
      ui['history-status'].textContent = data.processing ? 'この会話は処理中です。しばらくして履歴を再取得してください。'
        : data.items.length ? '最新' + data.items.length + '往復を表示しています。' : 'この会話には保存済みのやり取りがありません。';
    } catch {
      if (state.disabled || state.selectedId !== id || sequence !== state.historySequence) return;
      state.turns = []; state.historyReady = false; renderTurns(); ui['history-status'].textContent = '';
      error('history', '履歴を取得できませんでした。「履歴を再取得」で確認してください。');
    } finally {
      if (sequence === state.historySequence) { state.loadingHistory = false; controls(); }
    }
  }
  function discardAllowed() { return !ui.prompt.value || window.confirm('未送信の下書きを破棄して移動しますか？'); }
  function selectConversation(id) {
    if (state.disabled || !state.listReady || state.loadingList) return;
    if (state.selectedId === id) return;
    if (!discardAllowed()) return;
    ui.prompt.value = ''; countPrompt(); state.selectedId = id; renderHeading(); renderList(); void loadHistory(id);
  }
  function startNew() {
    if (state.disabled || !state.listReady || state.loadingList || !discardAllowed()) return;
    clearHistory(); state.selectedId = null; state.historyReady = true; ui.prompt.value = ''; countPrompt(); renderHeading(); renderList();
    ui['history-status'].textContent = 'まだ保存されていない新しい会話です。';
  }
  function initialize() {
    state.disabled = false; erase(); ui['demo-status'].textContent = '利用状態を確認しています…'; void loadList();
  }
  ui['new-conversation'].addEventListener('click', startNew);
  ui['conversations-reload'].addEventListener('click', () => { void loadList(); });
  ui['history-reload'].addEventListener('click', () => {
    if (!state.disabled && state.listReady && state.selectedId && !state.loadingHistory) void loadHistory(state.selectedId);
  });
  ui.prompt.addEventListener('input', countPrompt);
  ui['question-form'].addEventListener('submit', event => event.preventDefault());
  window.addEventListener('pagehide', () => { state.disabled = true; erase(); ui['demo-status'].textContent = '利用状態を再確認してください。'; });
  window.addEventListener('pageshow', event => { if (event.persisted) initialize(); });
  initialize();
})();
