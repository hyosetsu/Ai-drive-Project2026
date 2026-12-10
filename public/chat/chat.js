(() => {
  const status = document.querySelector('#chat-status');
  const form = document.querySelector('#chat-form');
  const nameInput = document.querySelector('#user-name');
  const commentInput = document.querySelector('#comment');
  const send = document.querySelector('#send-button');
  const leave = document.querySelector('#leave-button');
  const rejoin = document.querySelector('#rejoin-button');
  const sendStatus = document.querySelector('#send-status');
  const empty = document.querySelector('#chat-empty');
  const list = document.querySelector('#messages');
  if (typeof io !== 'function') {
    status.textContent = '接続できません';
    return;
  }

  const socket = io('/chat', {
    path: status.dataset.socketPath,
    transports: ['websocket'],
    autoConnect: false,
    timeout: 10000,
    reconnectionAttempts: 5,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    randomizationFactor: 0,
  });

  const messages = new Map();
  const dateFormat = new Intl.DateTimeFormat('ja', { dateStyle: 'short', timeStyle: 'medium' });
  const unknownResult = '保存結果を確認できません。再送すると重複する可能性があるため、履歴を確認してください。';
  const positiveInteger = /^[1-9]\d{0,18}$/;
  let connection = 0;
  let generation = null;
  let cursor = 0n;
  const buffered = new Map();
  let phase = 'connecting';
  let sending = false;
  let notifiedDisconnect = false;
  let resumeOnShow = false;

  function controls() {
    nameInput.disabled = commentInput.disabled = send.disabled = phase !== 'ready' || sending;
    leave.disabled = phase !== 'ready' && phase !== 'loading';
    rejoin.hidden = phase !== 'manual' && phase !== 'full';
    empty.hidden = phase !== 'ready' || messages.size !== 0;
  }

  function setPhase(next, text) {
    phase = next;
    status.textContent = text;
    controls();
  }

  function reset() {
    if (sending) sendStatus.textContent = unknownResult;
    else if (sendStatus.textContent === '保存しました') sendStatus.textContent = '';
    sending = false;
    connection += 1;
    generation = null;
    cursor = 0n;
    buffered.clear();
    messages.clear();
    list.replaceChildren();
  }

  function stop(text, next = 'manual') {
    notifiedDisconnect = true;
    socket.disconnect();
    reset();
    setPhase(next, text);
  }

  function renderMessages() {
    const ordered = [...messages.values()].sort((left, right) => {
      const byTime = Date.parse(left.createdAt) - Date.parse(right.createdAt);
      if (byTime) return byTime;
      if (left.id === right.id) return 0;
      return BigInt(left.id) < BigInt(right.id) ? -1 : 1;
    });
    for (const { id } of ordered.splice(0, Math.max(0, ordered.length - 200))) messages.delete(id);

    const fragment = document.createDocumentFragment();
    for (const message of ordered) {
      const item = document.createElement('li');
      item.dataset.messageId = message.id;
      const name = document.createElement('strong');
      name.textContent = message.userName;
      const time = document.createElement('time');
      time.dateTime = message.createdAt;
      time.textContent = dateFormat.format(new Date(message.createdAt));
      const comment = document.createElement('span');
      comment.className = 'message-body';
      comment.textContent = message.comment;
      item.append(name, time, comment);
      fragment.append(item);
    }
    list.replaceChildren(fragment);
    empty.hidden = phase !== 'ready' || messages.size !== 0;
  }

  function validMessage(message) {
    return message && typeof message.id === 'string' && positiveInteger.test(message.id)
      && typeof message.seq === 'string' && positiveInteger.test(message.seq) && message.roomId === 'general'
      && typeof message.userName === 'string' && typeof message.comment === 'string'
      && typeof message.createdAt === 'string' && Number.isFinite(Date.parse(message.createdAt))
      && new Date(message.createdAt).toISOString() === message.createdAt;
  }

  function validBatch(batch) {
    if (typeof batch.batchId !== 'string' || !Array.isArray(batch.messages) || batch.messages.length === 0
      || batch.messages.length > 20 || !batch.messages.every(validMessage)
      || batch.fromSeq !== batch.messages[0].seq || batch.toSeq !== batch.messages.at(-1).seq) return false;

    const first = BigInt(batch.fromSeq);
    return new Set(batch.messages.map(message => message.id)).size === batch.messages.length
      && batch.messages.every((message, index) => BigInt(message.seq) === first + BigInt(index));
  }

  function validHistory(data) {
    if (!data || data.generation !== generation || !Array.isArray(data.messages) || data.messages.length > 20
      || typeof data.watermark !== 'string' || !(data.watermark === '0' || positiveInteger.test(data.watermark))
      || !data.messages.every(validMessage)) return false;

    const watermark = BigInt(data.watermark);
    return new Set(data.messages.map(message => message.id)).size === data.messages.length
      && new Set(data.messages.map(message => message.seq)).size === data.messages.length
      && data.messages.every(message => BigInt(message.seq) <= watermark);
  }

  function mergeBatch(batch) {
    let last = cursor;
    const fresh = [];
    for (const message of batch.messages) {
      const seq = BigInt(message.seq);
      const existing = messages.get(message.id);
      if (existing && existing.seq !== message.seq) return false;
      if (seq <= cursor) continue;
      if (seq !== last + 1n) return false;
      fresh.push(message);
      last = seq;
    }
    for (const message of fresh) messages.set(message.id, message);
    cursor = last;
    return true;
  }

  function acknowledge(batch, ack) {
    ack({ success: true, data: { generation: batch.generation, batchId: batch.batchId, toSeq: batch.toSeq } });
  }

  socket.on('connect', () => {
    notifiedDisconnect = false;
    reset();
    const current = connection;
    setPhase('joining', '入室を確認しています');
    socket.timeout(25000).emit('chat:join', {}, (error, reply) => {
      if (connection !== current || !socket.connected) return;
      if (error || !reply?.success || typeof reply.data?.generation !== 'string') {
        const next = reply?.error?.code === 'ROOM_FULL' ? 'full' : 'manual';
        stop(reply?.error?.message || '入室を確認できません。再入室してください', next);
        return;
      }

      generation = reply.data.generation;
      setPhase('loading', '履歴を読み込んでいます');
      socket.timeout(10000).emit('chat:history', { generation }, (historyError, result) => {
        if (connection !== current || phase !== 'loading' || !socket.connected) return;
        const data = result?.data;
        if (historyError || !result?.success || !validHistory(data)) {
          stop(result?.error?.message || '履歴を読み込めません。再入室してください');
          return;
        }
        cursor = BigInt(data.watermark);
        for (const message of data.messages) messages.set(message.id, message);
        const received = [...buffered.values()];
        if (!received.every(({ batch }) => mergeBatch(batch))) {
          stop('新着を確認できません。再入室してください');
          return;
        }
        buffered.clear();
        renderMessages();
        setPhase('ready', '入室済み');
        for (const { batch, ack } of received) acknowledge(batch, ack);
      });
    });
  });

  socket.on('chat:messages', (batch, ack) => {
    if (!generation || batch?.generation !== generation) return;
    if (typeof ack !== 'function' || !validBatch(batch)) {
      stop('新着を読み込めません。再入室してください');
      return;
    }
    if (phase === 'loading') {
      const prior = buffered.get(batch.batchId);
      if (prior && JSON.stringify(prior.batch) !== JSON.stringify(batch)) {
        stop('新着を確認できません。再入室してください');
        return;
      }
      buffered.set(batch.batchId, { batch, ack });
      if ([...buffered.values()].reduce((total, value) => total + value.batch.messages.length, 0) > 20) {
        stop('新着を確認できません。再入室してください');
      }
      return;
    }
    if (phase !== 'ready') return;
    if (!mergeBatch(batch)) {
      stop('新着が欠けています。再入室してください');
      return;
    }
    renderMessages();
    acknowledge(batch, ack);
  });

  socket.on('chat:error', error => {
    if (error?.generation && error.generation !== generation) return;
    stop(error?.message || 'チャットを利用できません。再入室してください');
  });

  socket.on('disconnect', () => {
    if (phase === 'leaving' && !notifiedDisconnect) {
      stop('退室しました');
      return;
    }
    reset();
    if (notifiedDisconnect) return;
    if (socket.active) setPhase('connecting', '切断されました。再接続しています');
    else setPhase('manual', '切断されました。再入室してください');
  });

  socket.on('connect_error', () => {
    reset();
    if (socket.active) setPhase('connecting', '接続できません。再試行しています');
    else setPhase('manual', '接続できません。再入室してください');
  });
  socket.io.on('reconnect_failed', () => setPhase('manual', '再接続できません。再入室してください'));

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!socket.connected || phase !== 'ready' || sending || !generation) return;
    const userName = nameInput.value.trim();
    const comment = commentInput.value.trim();
    if (!userName || [...userName].length > 30) {
      sendStatus.textContent = '名前を1〜30文字で入力してください';
      return;
    }
    if (!comment || [...comment].length > 1000) {
      sendStatus.textContent = 'コメントを1〜1,000文字で入力してください';
      return;
    }

    const current = connection;
    sending = true;
    sendStatus.textContent = '保存しています';
    controls();
    socket.volatile.timeout(12000).emit('chat:send', { generation, userName, comment }, (error, reply) => {
      if (connection !== current || phase !== 'ready') return;
      sending = false;
      controls();
      if (error || !reply || reply.outcome === 'unknown' || (reply.success && reply.data?.generation !== generation)) {
        sendStatus.textContent = unknownResult;
      } else if (!reply.success) {
        sendStatus.textContent = reply.error?.message || '投稿を保存できませんでした';
      } else {
        commentInput.value = '';
        sendStatus.textContent = '保存しました';
      }
    });
  });

  leave.addEventListener('click', () => {
    if (!socket.connected || !generation) return;
    const leavingGeneration = generation;
    reset();
    const current = connection;
    setPhase('leaving', '退室しています');
    socket.timeout(10000).emit('chat:leave', { generation: leavingGeneration }, () => {
      if (current === connection) stop('退室しました');
    });
  });

  rejoin.addEventListener('click', () => {
    setPhase('connecting', '接続しています');
    socket.connect();
  });
  window.addEventListener('pagehide', () => {
    resumeOnShow = phase !== 'leaving' && phase !== 'manual' && phase !== 'full';
    socket.disconnect();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && resumeOnShow) socket.connect();
  });
  socket.connect();
})();
