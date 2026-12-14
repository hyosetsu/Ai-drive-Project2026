import type { RequestListener, Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { CHAT_V2_NAMESPACE, CHAT_V2_PATH, isChatV2Path, type ChatV2Config } from './chatV2Config';

export function attachChatV2(httpServer: HttpServer, app: RequestListener, config: ChatV2Config): (() => Promise<void>) {
  // Engine.IO matches prefixes: V1 /socket.io/ also matches V2. Dispatch once,
  // rather than letting two upgrade handlers act on the same TCP socket.
  const v1Requests = httpServer.listeners('request') as RequestListener[];
  const v1Upgrades = httpServer.listeners('upgrade');
  httpServer.removeAllListeners('request');
  httpServer.removeAllListeners('upgrade');
  let io: Server | undefined;
  if (config.isEnabled()) {
    io = new Server(httpServer, {
      path: CHAT_V2_PATH, serveClient: false, transports: ['websocket'],
      destroyUpgrade: false, maxHttpBufferSize: 32 * 1024, perMessageDeflate: false,
      allowRequest: (req, done) => done(null, config.allowsRequest(req) && config.allowsOrigin(req)),
    });
    io.use((_socket, next) => next(new Error('NOT_JOINED')));
    io.of(CHAT_V2_NAMESPACE).use((socket, next) => {
      next(config.allowsRequest(socket.request) && config.allowsOrigin(socket.request)
        ? undefined : new Error('CHAT_V2_DISABLED_OR_FORBIDDEN'));
    });
  }
  const v2Requests = httpServer.listeners('request') as RequestListener[];
  const v2Upgrades = httpServer.listeners('upgrade');
  httpServer.removeAllListeners('request');
  httpServer.removeAllListeners('upgrade');
  const isEnginePath = (url: string) => url.split('?')[0] === CHAT_V2_PATH;
  httpServer.on('request', (req, res) => {
    if (isChatV2Path(req.url ?? '')) {
      if (config.allowsRequest(req) && isEnginePath(req.url ?? '') && io) {
        for (const listener of v2Requests) listener.call(httpServer, req, res);
      } else app(req, res);
    } else for (const listener of v1Requests) listener.call(httpServer, req, res);
  });
  httpServer.on('upgrade', (req, socket, head) => {
    // A client may reset a rejected upgrade before our HTTP response is flushed.
    socket.on('error', () => socket.destroy());
    if (isChatV2Path(req.url ?? '')) {
      if (!io || !config.allowsRequest(req) || !isEnginePath(req.url ?? '')) {
        socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      for (const listener of v2Upgrades) listener.call(httpServer, req, socket, head);
    } else if ((req.url ?? '').split('?')[0] === '/socket.io/') {
      for (const listener of v1Upgrades) listener.call(httpServer, req, socket, head);
    } else socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  return () => {
    const stop = config.stop();
    // V1 io.close() owns the single shared HTTP close. Stop only V2 transports.
    io?.disconnectSockets(true);
    io?.engine.close();
    return stop;
  };
}
