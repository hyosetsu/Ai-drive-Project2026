import type { RequestListener, Server as HttpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server, type Socket } from 'socket.io';
import { CHAT_V2_NAMESPACE, CHAT_V2_PATH, isChatV2Path, type ChatV2Config } from './chatV2Config';
import { authorizeChatV2Seat, ChatV2SeatError, readChatV2Snapshot, releaseChatV2Seat, type ChatV2SyncSeat } from './chatV2Model';
import { admitChatV2Seat, chatV2SeatFailure, chatV2SeatMessages, postChatV2Message, type ChatV2SeatCode } from './chatV2Service';
import { createChatV2Sync } from './chatV2Sync';
import { hasChatV2Fields } from './chatV2Validation';

function attachSeatEvents(socket: Socket, config: ChatV2Config, sync: ReturnType<typeof createChatV2Sync>, instanceId?: string) {
  let current: ChatV2SyncSeat | undefined;
  let pending: symbol | undefined;

  function clearSeat() {
    if (current) void socket.leave(`v2:room:${current.roomId}`);
    current = undefined;
    sync.remove(socket.id);
  }

  function subscribe() {
    sync.add(socket.id, {
      seat: () => !pending && socket.connected && config.isEnabled() ? current : undefined,
      emit: (seat, messages, cursor, serverNow) => {
        socket.emit('chat:v2:messages', { roomId: seat.roomId, generation: seat.generation, messages, cursor, serverNow });
        seat.cursor = cursor;
      },
      stop: (code, reason) => {
        if (reason && current) socket.emit('chat:v2:ended', { roomId: current.roomId, generation: current.generation, reason });
        else socket.emit('chat:v2:error', { code, message: chatV2SeatMessages[code] });
        clearSeat();
        socket.disconnect(true);
      },
    });
  }

  for (const action of ['join', 'resume', 'leave', 'history', 'send'] as const) {
    socket.on(`chat:v2:${action}`, async (payload: unknown, ack: unknown) => {
      if (typeof ack !== 'function') return;
      const operation = Symbol();
      const started = performance.now();
      let replied = false;
      const respond = (response: object) => {
        if (replied || !socket.connected) return;
        replied = true;
        if (pending === operation) pending = undefined;
        if (instanceId) {
          const result = response as { error?: { code: string } };
          console.info(JSON.stringify({ event: 'chat-v2-operation', instanceId, operation: action,
            code: result.error?.code ?? 'OK', elapsedMs: Math.round(performance.now() - started) }));
        }
        ack(response);
      };
      const deny = (code: ChatV2SeatCode) => respond({ success: false, error: { code, message: chatV2SeatMessages[code] } });
      if (!config.allowsOrigin(socket.request)) return deny('CHAT_V2_DISABLED');
      if (pending) return deny('BUSY');
      pending = operation;
      let admitted = false;
      let saved = false;
      try {
        if (action === 'join' || action === 'resume') {
          if (current) return deny('ALREADY_JOINED');
          const result = await admitChatV2Seat(config, action, payload, config.sourceAddress(socket.request));
          if (result.code) return deny(result.code);
          admitted = true;
          if (!socket.connected) return;
          await readChatV2Snapshot(config, result.seat, (data, snapshot) => {
            if (!socket.connected || !config.isEnabled()) return;
            current = { ...result.seat, cursor: snapshot.cursor };
            void socket.join(`v2:room:${data.roomId}`);
            respond({ success: true, data: { ...data, ...snapshot } });
            subscribe();
          });
        } else {
          if (!current) return deny('NOT_JOINED');
          if (action === 'leave') {
            if (!hasChatV2Fields(payload, [])) return deny('INVALID_INPUT');
            await releaseChatV2Seat(config, current);
            clearSeat();
            respond({ success: true, data: { released: true } });
          } else if (action === 'history') {
            if (!hasChatV2Fields(payload, [])) return deny('INVALID_INPUT');
            const seat = current;
            await readChatV2Snapshot(config, seat, (_state, snapshot) => {
              if (current !== seat || !socket.connected || !config.isEnabled()) return;
              seat.cursor = snapshot.cursor;
              respond({ success: true, data: snapshot });
            });
          } else {
            const seat = current;
            const result = await postChatV2Message(config, seat, payload);
            if (result.code) return deny(result.code);
            saved = true;
            await authorizeChatV2Seat(config, seat, () => {
              if (current === seat && config.isEnabled()) respond({ success: true, data: { message: result.message } });
            });
          }
        }
      } catch (error) {
        const failure = chatV2SeatFailure(error);
        const code = saved || (admitted && failure === 'DB_UNAVAILABLE') ? 'RESULT_UNKNOWN' : failure;
        const endedConnection = !!current && failure === 'ROOM_ENDED';
        if (current && endedConnection) {
          const reason = error instanceof ChatV2SeatError ? error.endReason ?? 'expired' : 'expired';
          socket.emit('chat:v2:ended', { roomId: current.roomId, generation: current.generation, reason });
        }
        if (code === 'STALE_CONNECTION' || code === 'SEAT_INVALID' || code === 'ROOM_ENDED' || code === 'ROOM_NOT_FOUND') clearSeat();
        deny(code);
        if (code === 'DB_UNAVAILABLE' || code === 'RESULT_UNKNOWN' || code === 'STALE_CONNECTION' || endedConnection) socket.disconnect(true);
      } finally {
        if (pending === operation) pending = undefined;
      }
    });
  }
  socket.on('disconnect', clearSeat);
}

export function attachChatV2(httpServer: HttpServer, app: RequestListener, config: ChatV2Config): (() => Promise<void>) {
  // Engine.IO matches prefixes: V1 /socket.io/ also matches V2. Dispatch once,
  // rather than letting two upgrade handlers act on the same TCP socket.
  const v1Requests = httpServer.listeners('request') as RequestListener[];
  const v1Upgrades = httpServer.listeners('upgrade');
  httpServer.removeAllListeners('request');
  httpServer.removeAllListeners('upgrade');
  let io: Server | undefined;
  const sync = createChatV2Sync(config);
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
    const instanceId = process.env.VERCEL_ENV === 'preview' ? randomUUID() : undefined;
    io.of(CHAT_V2_NAMESPACE).on('connection', socket => attachSeatEvents(socket, config, sync, instanceId));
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
    sync.stop();
    const stop = config.stop();
    // V1 io.close() owns the single shared HTTP close. Stop only V2 transports.
    io?.disconnectSockets(true);
    io?.engine.close();
    return stop;
  };
}
