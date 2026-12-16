import { chatHttp } from './chatV2Http.js';
import { chatAck, connectChatSocket, createChatV2Socket } from './chatV2Socket.js';
import { createChatState } from './chatV2State.js';
import { createChatView } from './chatV2View.js';

const state = createChatState();
const socket = createChatV2Socket();
const definitive = new Set(['SEAT_INVALID', 'ROOM_ENDED', 'ROOM_NOT_FOUND', 'STALE_CONNECTION', 'CHAT_V2_DISABLED']);
let rooms = [];
let selected;
let roomName;
let listError = '';
let enabled = true;
let busy = false;
let revision = 0;
let refreshing = false;
let refreshQueued = false;
let refreshTimer;
let retryTimer;
let backoff = 1000;
let snapshotPending = false;
let snapshots = [];

const errorText = (reply, fallback) => reply.error?.message || fallback;
const remaining = () => state.deadline === undefined ? undefined : Math.ceil((state.deadline - performance.now()) / 1000);
const ready = () => socket.connected && !!state.admission && remaining() > 0;

function render() {
  const inRoom = !!state.admission || (!!state.credential && !selected);
  view.layout(inRoom, roomName, ready(), busy || !enabled, inRoom && !ready());
  view.clock(inRoom ? remaining() : undefined);
}

function finish(message) {
  revision++;
  clearTimeout(retryTimer);
  retryTimer = undefined;
  backoff = 1000;
  state.store(undefined);
  state.admission = undefined;
  state.deadline = undefined;
  state.messages.clear();
  snapshots = [];
  selected = undefined;
  roomName = undefined;
  busy = false;
  socket.disconnect();
  view.clearDraft();
  view.messages([]);
  view.rooms(rooms, undefined, listError);
  view.notice(message);
  render();
  void refresh();
}

async function refresh() {
  clearTimeout(refreshTimer);
  if (state.credential || document.hidden) return;
  if (refreshing) { refreshQueued = true; return; }
  refreshing = true;
  try {
    const reply = await chatHttp.rooms();
    if (reply.success) {
      rooms = reply.data.rooms;
      listError = '';
      enabled = true;
      if (selected && !rooms.some(room => room.id === selected.id)) selected = undefined;
    } else {
      enabled = reply.error.code !== 'CHAT_V2_DISABLED';
      listError = errorText(reply, '一覧を取得できません。接続を確認してください。');
      if (!enabled) { rooms = []; selected = undefined; }
    }
    view.rooms(rooms, selected, listError);
    render();
  } finally {
    refreshing = false;
    const wait = refreshQueued ? 0 : 2000;
    refreshQueued = false;
    if (!state.credential && !document.hidden) refreshTimer = setTimeout(refresh, wait);
  }
}

function scheduleRecovery() {
  if (!state.credential || retryTimer || ready()) return;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    if (busy) scheduleRecovery();
    else void recover();
  }, Math.max(1000, backoff * (0.9 + Math.random() * 0.2)));
  backoff = Math.min(9000, backoff * 2);
}

async function operation(run) {
  if (busy || !enabled) return;
  busy = true;
  const version = revision;
  const active = () => version === revision;
  render();
  try {
    await run(active);
  } catch {
    if (active()) view.notice('操作を完了できませんでした。状態を確認してください。');
  } finally {
    if (active()) {
      busy = false;
      render();
    }
  }
}

function accept(data) {
  state.admit(data);
  backoff = 1000;
  selected = undefined;
  view.messages(state.messages.values());
}

async function recover() {
  if (busy || !state.credential) return;
  clearTimeout(retryTimer);
  retryTimer = undefined;
  await operation(async active => {
    const { roomId, token, leaving } = state.credential;
    view.notice('入室状態を確認しています…');
    const connected = await connectChatSocket(socket);
    if (!active()) return;
    if (!connected) {
      const status = await chatHttp.status();
      if (!active()) return;
      if (status.error?.code === 'CHAT_V2_DISABLED') {
        enabled = false;
        finish(errorText(status, 'チャットV2は停止中です。'));
        return;
      }
    }
    const reply = connected && await chatAck(socket, 'resume', { roomId, token });
    if (!active()) return;
    if (reply?.success) {
      accept(reply.data);
      if (!roomName) {
        void chatHttp.rooms().then(list => {
          if (active() && state.credential?.roomId === roomId && list.success) {
            roomName = list.data.rooms.find(room => room.id === roomId)?.name;
            render();
          }
        });
      }
      if (leaving) {
        state.store({ roomId, token, leaving: false });
        view.notice('席はまだ確保されています。退出する場合は、退出ボタンを押してください。');
      } else view.notice('接続が復旧しました。送信結果が不明な場合は履歴を確認してください。');
    } else if (definitive.has(reply?.error?.code)) {
      finish(leaving && reply.error.code === 'SEAT_INVALID'
        ? '席が解放されていることを確認しました。'
        : errorText(reply, '入室資格を確認できませんでした。'));
    } else {
      view.notice('接続できません。入室状態の確認を続けます。');
      scheduleRecovery();
    }
  });
}

function suspended(message) {
  state.admission = undefined;
  selected = undefined;
  socket.disconnect();
  view.notice(message);
  render();
  scheduleRecovery();
}

const view = createChatView({
  refresh,
  recover,
  select(room) {
    if (busy || state.credential || !enabled) return;
    selected = room;
    view.clearSelection();
    view.rooms(rooms, selected, listError);
    view.focusPassword();
  },
  create: input => operation(async active => {
    const reply = await chatHttp.create({ ...input, durationMinutes: Number(input.durationMinutes) });
    if (!active()) return;
    view.notice(reply.success ? 'ルームを作成しました。一覧から入室できます。'
      : errorText(reply, '作成結果が不明です。一覧で確認してください。'));
    void refresh();
  }),
  join: input => operation(async active => {
    if (!selected) return;
    roomName = selected.name;
    const connected = await connectChatSocket(socket);
    if (!active()) return;
    if (!connected) { view.notice('接続できません。時間をおいて再試行してください。'); return; }
    if (!selected) return;
    state.begin(selected.id);
    const { roomId, token } = state.credential;
    const reply = await chatAck(socket, 'join', { roomId, token, password: input.password });
    if (!active()) return;
    if (reply.success) {
      accept(reply.data);
      view.notice('');
    } else if (reply.error.code === 'RESULT_UNKNOWN' || reply.error.code === 'ALREADY_JOINED') {
      suspended('入室結果が不明です。同じ資格で入室状態を確認します。');
    } else {
      state.store(undefined);
      socket.disconnect();
      view.notice(errorText(reply, '入室できませんでした。'));
      void refresh();
    }
  }),
  history: () => operation(async active => {
    if (!ready()) return;
    snapshotPending = true;
    snapshots = [];
    const reply = await chatAck(socket, 'history', {});
    snapshotPending = false;
    if (!active() || !ready()) return;
    if (reply.success) {
      state.snapshot(reply.data);
      for (const data of snapshots) state.apply(data);
      view.messages(state.messages.values());
      view.notice('履歴を更新しました。');
    } else {
      for (const data of snapshots) state.apply(data);
      view.messages(state.messages.values());
      view.notice(errorText(reply, '履歴を取得できませんでした。'));
    }
    snapshots = [];
  }),
  send: input => operation(async active => {
    if (!ready()) return;
    const reply = await chatAck(socket, 'send', input);
    if (!active()) return;
    if (reply.success && ready()) {
      state.merge([reply.data.message]);
      view.messages(state.messages.values());
      view.clearDraft();
      view.notice('');
    } else view.notice(errorText(reply, '送信結果が不明です。再送する前に履歴を確認してください。'));
  }),
  leave: () => operation(async active => {
    if (!ready()) return;
    state.store({ ...state.credential, leaving: true });
    const reply = await chatAck(socket, 'leave', {});
    if (!active()) return;
    if (reply.success) finish('退出しました。');
    else if (definitive.has(reply.error.code)) finish(errorText(reply, '入室資格が失効しました。'));
    else suspended('退出結果が不明です。席の状態を確認します。');
  }),
});

socket.on('disconnect', () => {
  if (!state.credential) return;
  state.admission = undefined;
  selected = undefined;
  view.notice('接続が切れました。入室状態を確認します。');
  render();
  scheduleRecovery();
});
socket.on('chat:v2:messages', data => {
  if (!ready()) return;
  if (data.roomId !== state.admission.roomId || data.generation !== state.admission.generation) return;
  if (snapshotPending) snapshots.push(data);
  else if (state.apply(data)) view.messages(state.messages.values());
  else suspended('新着の続きが確認できません。同じ席で履歴を取得し直します。');
});
socket.on('chat:v2:ended', data => {
  if (data.roomId === state.admission?.roomId && data.generation === state.admission.generation) finish('ルームは終了しました。');
});
socket.on('chat:v2:error', error => {
  if (state.credential && definitive.has(error.code)) finish(error.message || '入室資格が失効しました。');
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(refreshTimer);
  else void refresh();
});
setInterval(() => {
  const seconds = remaining();
  if (state.credential && seconds !== undefined && seconds <= 0) finish('ルームは終了しました。');
  else view.clock(seconds);
}, 250);

render();
const status = await chatHttp.status();
if (!status.success && status.error.code === 'CHAT_V2_DISABLED') {
  enabled = false;
  finish(errorText(status, 'チャットV2は停止中です。'));
} else if (state.credential) void recover();
else void refresh();
