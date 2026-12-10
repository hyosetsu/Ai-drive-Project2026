import { io } from '/socket.io/chat-v2/socket.io.esm.min.js';

// The page coordinator will explicitly connect and authorize a room in TASK-07.
export function createChatV2Socket() {
  return io('/chat/v2', {
    path: '/socket.io/chat-v2/',
    transports: ['websocket'],
    autoConnect: false,
    reconnection: false,
  });
}
