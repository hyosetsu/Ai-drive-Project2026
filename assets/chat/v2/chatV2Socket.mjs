import { io } from '/socket.io/chat-v2/socket.io.esm.min.js';

export function createChatV2Socket() {
  return io('/chat/v2', {
    path: '/socket.io/chat-v2/',
    transports: ['websocket'],
    autoConnect: false,
    reconnection: false,
    timeout: 10000,
  });
}

export function connectChatSocket(socket) {
  if (socket.connected) return Promise.resolve(true);
  return new Promise(resolve => {
    const finish = connected => {
      clearTimeout(timer);
      socket.off('connect', connectedHandler);
      socket.off('connect_error', failedHandler);
      resolve(connected);
    };
    const connectedHandler = () => finish(true);
    const failedHandler = () => finish(false);
    const timer = setTimeout(failedHandler, 10000);
    socket.once('connect', connectedHandler);
    socket.once('connect_error', failedHandler);
    socket.connect();
  });
}

export function chatAck(socket, event, payload) {
  const unknown = { success: false, error: { code: 'RESULT_UNKNOWN' } };
  if (!socket.connected) return Promise.resolve(unknown);
  return new Promise(resolve => {
    const disconnected = () => resolve(unknown);
    socket.once('disconnect', disconnected);
    socket.volatile.timeout(10000).emit('chat:v2:' + event, payload, (error, reply) => {
      socket.off('disconnect', disconnected);
      resolve(error || typeof reply?.success !== 'boolean' ? unknown : reply);
    });
  });
}
