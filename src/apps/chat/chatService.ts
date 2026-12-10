import { randomUUID } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { performance } from 'node:perf_hooks';
import { Server, type Socket } from 'socket.io';
import { ChatRequestError, chatError, classifyChatError, type ChatErrorCode } from './chatError';
import { acquireSeat, getHistoryWithLease, releaseSeat, saveMessage } from './chatModel';
import { confirmSeat, createChatSync, leaseDeadline, type ChatMember } from './chatSync';
import { CHAT_MAX_PAYLOAD_BYTES, CHAT_ROOM_ID, type Message } from './chatTypes';
import { readChatPayload, readGeneration } from './chatValidation';

type SuccessData = { roomId: string; generation: string }
  | { generation: string; messages: Message[]; watermark: string }
  | { generation: string; id: string; seq: string }
  | { left: true };

type Ack = (response: { success: true; data: SuccessData }
  | { success: false; error: ReturnType<typeof chatError>; outcome?: 'not_saved' | 'unknown' }) => void;
type ConfirmedReply = SuccessData & { validUntil?: number };

export function attachChat(
  httpServer: HttpServer,
  isEnabled: () => boolean,
  allowedOrigins: ReadonlySet<string>,
  socketPath: string,
): Server {
  const canConnect = (origin: string | undefined) =>
    isEnabled() && origin !== undefined && allowedOrigins.has(origin);

  const io = new Server(httpServer, {
    path: socketPath,
    transports: ['websocket'],
    maxHttpBufferSize: CHAT_MAX_PAYLOAD_BYTES,
    allowRequest: (req, done) => done(null, canConnect(req.headers.origin)),
  });

  const instanceId = randomUUID();
  const chat = io.of('/chat');
  const members = new Map<Socket, ChatMember>();
  const sync = createChatSync(members, invalidate, instanceId, isEnabled);

  async function removeMember(socket: Socket): Promise<void> {
    const member = members.get(socket);
    if (!member) return;

    members.delete(socket);
    clearTimeout(member.historyTimer);
    member.pending = undefined;
    sync.membershipChanged();
    try {
      await socket.leave(CHAT_ROOM_ID);
    } finally {
      await releaseSeat(member.seat).catch(() => {
        console.error('chat seat release failed', { instanceId, code: 'ROOM_UNAVAILABLE' });
      });
    }
  }

  function invalidate(socket: Socket, code: ChatErrorCode): void {
    const generation = members.get(socket)?.generation;
    void removeMember(socket).catch(() => {
      console.error('chat room leave failed', { instanceId, code: 'ROOM_UNAVAILABLE' });
    });
    if (code === 'SEAT_EXPIRED') console.warn('chat lease expired', { instanceId, code });
    if (socket.connected) {
      socket.emit('chat:error', { generation, ...chatError(code) });
      socket.disconnect(true);
    }
  }

  chat.use((socket, next) => {
    if (!canConnect(socket.handshake.headers.origin)) {
      return next(new Error('CHAT_DISABLED_OR_FORBIDDEN'));
    }
    next();
  });
  chat.on('connection', socket => {
    console.log('chat connected', { instanceId });

    let joining = false;
    let leaving = false;

    function sameMember(member: ChatMember): boolean {
      return isEnabled() && socket.connected && members.get(socket) === member;
    }

    function requireMember(rawGeneration: unknown): ChatMember {
      const generation = readGeneration(rawGeneration);
      const member = members.get(socket);
      if (!member || !sameMember(member) || generation !== member.generation) throw new ChatRequestError('NOT_JOINED');
      return member;
    }

    async function confirmMember(member: ChatMember): Promise<number> {
      const deadline = await confirmSeat(member.seat).catch(() => { throw new ChatRequestError('ROOM_UNAVAILABLE'); });
      if (!sameMember(member)) throw new ChatRequestError('NOT_JOINED');
      if (performance.now() >= deadline) throw new ChatRequestError('SEAT_EXPIRED');
      return deadline;
    }

    function register(event: string, handle: (raw: unknown) => Promise<ConfirmedReply>): void {
      socket.on(event, async (...args: unknown[]) => {
        const response = args.at(-1);
        if (typeof response !== 'function') return;
        const ack = response as Ack;
        const originalMember = members.get(socket);
        let reply: ConfirmedReply;
        try {
          if (args.length !== 2) throw new ChatRequestError('INVALID_PAYLOAD');
          if (!isEnabled()) throw new ChatRequestError('CHAT_DISABLED');
          reply = await handle(args[0]);
        } catch (error) {
          const code = classifyChatError(error);
          if (['INTERNAL_SERVER_ERROR', 'ROOM_UNAVAILABLE', 'HISTORY_UNAVAILABLE', 'SAVE_FAILED', 'SAVE_UNKNOWN'].includes(code)) {
            console.error('chat event failed', { instanceId, event, code });
          }
          const outcome = event === 'chat:send' ? (code === 'SAVE_UNKNOWN' ? 'unknown' : 'not_saved') : undefined;
          if (socket.connected) ack({ success: false, error: chatError(code), ...(outcome && { outcome }) });
          if (socket.connected && originalMember && members.get(socket) === originalMember
            && ['SEAT_EXPIRED', 'HISTORY_UNAVAILABLE', 'ROOM_UNAVAILABLE'].includes(code)) {
            invalidate(socket, code);
          }
          return;
        }

        if (!isEnabled() || !socket.connected) return;
        const { validUntil, ...data } = reply;
        if ('generation' in data && members.get(socket)?.generation !== data.generation) return;
        if (validUntil !== undefined && performance.now() >= validUntil) {
          if (event === 'chat:send') ack({ success: false, error: chatError('SAVE_UNKNOWN'), outcome: 'unknown' });
          else ack({ success: false, error: chatError('SEAT_EXPIRED') });
          invalidate(socket, 'SEAT_EXPIRED');
          return;
        }
        ack({ success: true, data });
      });
    }

    register('chat:join', async raw => {
      readChatPayload(raw, []);
      if (joining || leaving) throw new ChatRequestError('BUSY');
      joining = true;
      try {
        const existing = members.get(socket);
        if (existing) {
          const validUntil = await confirmMember(existing);
          return { roomId: CHAT_ROOM_ID, generation: existing.generation, validUntil };
        }

        const seat = await acquireSeat(instanceId, socket.id);
        try {
          if (!isEnabled() || !socket.connected) throw new ChatRequestError('NOT_JOINED');
          await socket.join(CHAT_ROOM_ID);
          if (!isEnabled() || !socket.connected) throw new ChatRequestError('NOT_JOINED');
          const member: ChatMember = {
            seat, generation: randomUUID(), loading: false, sending: false, lastSend: -Infinity,
          };
          member.historyTimer = setTimeout(() => {
            if (sameMember(member)) invalidate(socket, 'HISTORY_UNAVAILABLE');
          }, 15000);
          members.set(socket, member);
          sync.membershipChanged();
          return { roomId: CHAT_ROOM_ID, generation: member.generation };
        } catch (error) {
          await releaseSeat(seat).catch(() => {
            console.error('chat seat release failed', { instanceId, code: 'ROOM_UNAVAILABLE' });
          });
          throw error;
        }
      } finally {
        joining = false;
      }
    });

    register('chat:history', async raw => {
      const payload = readChatPayload(raw, ['generation']);
      const member = requireMember(payload.generation);
      if (member.loading || member.cursor !== undefined) throw new ChatRequestError('NOT_READY');
      member.loading = true;
      clearTimeout(member.historyTimer);
      const started = performance.now();
      member.historyTimer = setTimeout(() => {
        if (sameMember(member)) invalidate(socket, 'HISTORY_UNAVAILABLE');
      }, 10000);
      try {
        const { messages, watermark, remainingMs } = await getHistoryWithLease(member.seat);
        if (!sameMember(member)) throw new ChatRequestError('NOT_JOINED');
        const validUntil = leaseDeadline(started, remainingMs);
        if (performance.now() >= validUntil) throw new ChatRequestError('SEAT_EXPIRED');
        member.cursor = BigInt(watermark);
        sync.wake();
        return { generation: member.generation, messages, watermark, validUntil };
      } finally {
        clearTimeout(member.historyTimer);
        member.loading = false;
      }
    });

    register('chat:send', async raw => {
      const payload = readChatPayload(raw, ['generation', 'userName', 'comment']);
      if (typeof payload.userName !== 'string' || typeof payload.comment !== 'string') throw new ChatRequestError('INVALID_PAYLOAD');
      const member = requireMember(payload.generation);
      if (member.cursor === undefined) throw new ChatRequestError('NOT_READY');
      if (member.sending) throw new ChatRequestError('BUSY');
      const now = performance.now();
      if (now - member.lastSend < 1000) throw new ChatRequestError('RATE_LIMITED');

      member.sending = true;
      member.lastSend = now;
      try {
        const saved = await saveMessage(member.seat, payload.userName, payload.comment);
        sync.wake();
        if (!sameMember(member)) throw new ChatRequestError('SAVE_UNKNOWN');
        try {
          const validUntil = await confirmMember(member);
          return { generation: member.generation, id: saved.id, seq: saved.seq, validUntil };
        } catch (error) {
          const code = classifyChatError(error);
          if (sameMember(member)) invalidate(socket, code);
          throw new ChatRequestError('SAVE_UNKNOWN');
        }
      } finally {
        member.sending = false;
      }
    });

    register('chat:leave', async raw => {
      const payload = readChatPayload(raw, ['generation']);
      const generation = readGeneration(payload.generation);
      if (joining || leaving) throw new ChatRequestError('BUSY');
      if (!members.has(socket)) return { left: true };
      requireMember(generation);
      leaving = true;
      try {
        await removeMember(socket);
        return { left: true };
      } finally {
        leaving = false;
      }
    });

    socket.on('disconnect', () => {
      void removeMember(socket).catch(() => {
        console.error('chat room leave failed', { instanceId, code: 'ROOM_UNAVAILABLE' });
      });
    });
  });

  return io;
}
