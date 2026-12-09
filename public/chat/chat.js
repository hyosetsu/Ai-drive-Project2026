(() => {
  const status = document.querySelector('#chat-status');
  if (typeof io !== 'function') {
    status.textContent = '接続できません';
    return;
  }

  const socket = io('/chat', {
    path: '/socket.io/',
    transports: ['websocket'],
    autoConnect: false,
    timeout: 10000,
    reconnectionAttempts: 5,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    randomizationFactor: 0,
  });

  socket.on('connect', () => { status.textContent = '接続済み・未入室'; });
  socket.on('connect_error', () => { status.textContent = '接続できません'; });
  socket.on('disconnect', () => { status.textContent = '切断しました'; });
  socket.connect();
})();
