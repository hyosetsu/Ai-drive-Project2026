import { randomUUID } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';

export const CHAT_MAX_PAYLOAD_BYTES = 16 * 1024;

export function attachChat(
  httpServer: HttpServer,
  isEnabled: () => boolean,
  allowedOrigins: ReadonlySet<string>,
): Server {
  const canConnect = (origin: string | undefined) =>
    isEnabled() && origin !== undefined && allowedOrigins.has(origin);

  const io = new Server(httpServer, {
    transports: ['websocket'],
    maxHttpBufferSize: CHAT_MAX_PAYLOAD_BYTES,
    allowRequest: (req, done) => done(null, canConnect(req.headers.origin)),
  });

  const instanceId = randomUUID();
  const chat = io.of('/chat');
  chat.use((socket, next) => {
    if (!canConnect(socket.handshake.headers.origin)) {
      return next(new Error('CHAT_DISABLED_OR_FORBIDDEN'));
    }
    next();
  });
  chat.on('connection', () => {
    console.log('chat connected', { instanceId });
  });

  return io;
}
