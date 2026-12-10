import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { Socket } from 'socket.io';
import type { ChatErrorCode } from './chatError';
import { readRoomChanges } from './chatModel';
import type { ChatBatch, ChatBatchAck, Seat } from './chatTypes';
import { readChatPayload } from './chatValidation';

type PendingBatch = {
  batch: ChatBatch;
  attempt: 1 | 2;
  retryDue: boolean;
  hasMore: boolean;
};

export type ChatMember = {
  seat: Seat;
  generation: string;
  cursor?: bigint;
  pending?: PendingBatch;
  historyTimer?: ReturnType<typeof setTimeout>;
  loading: boolean;
  sending: boolean;
  lastSend: number;
};

const SYNC_MS = 5000;
const RENEW_MS = 10000;
const SEND_MARGIN_MS = 1000;
const ACK_MS = 3000;

function matchesAck(raw: unknown, batch: ChatBatch): raw is ChatBatchAck {
  try {
    const reply = readChatPayload(raw, ['success', 'data']);
    if (reply.success !== true) return false;
    const data = readChatPayload(reply.data, ['generation', 'batchId', 'toSeq']);
    return data.generation === batch.generation && data.batchId === batch.batchId && data.toSeq === batch.toSeq;
  } catch {
    return false;
  }
}

export function leaseDeadline(started: number, remainingMs: number): number {
  return started + remainingMs - SEND_MARGIN_MS;
}

export async function confirmSeat(seat: Seat): Promise<number> {
  const started = performance.now();
  const { authorized } = await readRoomChanges([{ seat }], false);
  return authorized[0] ? leaseDeadline(started, authorized[0].remainingMs) : -Infinity;
}

export function createChatSync(
  members: ReadonlyMap<Socket, ChatMember>,
  invalidate: (socket: Socket, code: ChatErrorCode) => void,
  instanceId: string,
  isEnabled: () => boolean,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let queued = false;
  let periodicQueued = false;
  let nextSyncAt = Infinity;
  let renewAt = Infinity;

  function deliver(socket: Socket, member: ChatMember, pending: PendingBatch): void {
    const attempt = pending.attempt;
    socket.timeout(ACK_MS).emit('chat:messages', pending.batch, (error: Error | null, reply: unknown) => {
      if (!isEnabled() || !socket.connected || members.get(socket) !== member
        || member.pending !== pending || pending.attempt !== attempt) return;

      if (!error && matchesAck(reply, pending.batch)) {
        member.cursor = BigInt(pending.batch.toSeq);
        member.pending = undefined;
        if (pending.hasMore) wake();
      } else if (attempt === 1) {
        pending.retryDue = true;
        wake();
      } else {
        invalidate(socket, 'SYNC_UNAVAILABLE');
      }
    });
  }

  async function drain(): Promise<void> {
    while (queued && members.size && isEnabled()) {
      queued = false;
      const periodic = periodicQueued;
      periodicQueued = false;
      const snapshot = [...members].map(([socket, member]) => ({
        socket, member, seat: member.seat, cursor: member.pending ? undefined : member.cursor,
        retry: member.pending?.retryDue ? member.pending : undefined,
      }));
      const started = performance.now();
      const plannedRenew = renewAt;
      const renew = periodic && started >= plannedRenew;
      try {
        const result = await readRoomChanges(snapshot, renew);
        if (!isEnabled()) return;
        if (renew) {
          console.log('chat lease renewal', JSON.stringify({
            instanceId, delayMs: Math.max(0, Math.round(started - plannedRenew)), seats: result.authorized.length,
          }));
          if (renewAt === plannedRenew) {
            const periods = Math.max(1, Math.floor((started - plannedRenew) / RENEW_MS) + 1);
            renewAt = plannedRenew + periods * RENEW_MS;
          }
        }
        const authorized = new Map(result.authorized.map(row => [row.ownerToken, leaseDeadline(started, row.remainingMs)]));
        const watermark = BigInt(result.watermark);
        let issued = false;
        for (const { socket, member, cursor, retry } of snapshot) {
          if (members.get(socket) !== member || !socket.connected) continue;
          const deadline = authorized.get(member.seat.ownerToken);
          if (deadline === undefined || performance.now() >= deadline) {
            invalidate(socket, 'SEAT_EXPIRED');
            continue;
          }
          if (member.pending) {
            member.pending.hasMore ||= BigInt(member.pending.batch.toSeq) < watermark;
            if (retry !== member.pending) continue;
            if (performance.now() >= deadline) {
              invalidate(socket, 'SEAT_EXPIRED');
              continue;
            }
            retry.attempt = 2;
            retry.retryDue = false;
            deliver(socket, member, retry);
            continue;
          }
          if (cursor === undefined || member.cursor !== cursor) {
            if (member.cursor !== undefined && member.cursor < watermark) queued = true;
            continue;
          }

          const messages = result.messages.filter(message => BigInt(message.seq) > cursor);
          if (messages.length === 0) continue;
          if (!messages.every((message, index) => BigInt(message.seq) === cursor + BigInt(index + 1))) {
            invalidate(socket, 'HISTORY_UNAVAILABLE');
            continue;
          }
          const batch: ChatBatch = {
            generation: member.generation,
            batchId: randomUUID(),
            fromSeq: messages[0].seq,
            toSeq: messages[messages.length - 1].seq,
            messages,
          };
          if (performance.now() >= deadline) {
            invalidate(socket, 'SEAT_EXPIRED');
            continue;
          }
          const pending: PendingBatch = { batch, attempt: 1, retryDue: false, hasMore: BigInt(batch.toSeq) < watermark };
          member.pending = pending;
          deliver(socket, member, pending);
          issued = true;
        }
        // A slower receiver waiting for an acknowledgement cannot block another receiver's newer cursor.
        if (issued && result.messages.length === 20 && snapshot.some(({ socket, member }) =>
          members.get(socket) === member && !member.pending && member.cursor !== undefined && member.cursor < watermark)) queued = true;
      } catch {
        console.error('chat sync failed', { instanceId, code: 'ROOM_UNAVAILABLE' });
        for (const { socket, member } of snapshot) {
          if (members.get(socket) === member) invalidate(socket, 'ROOM_UNAVAILABLE');
        }
      }
    }
  }

  function wake(periodic = false): void {
    if (!members.size || !isEnabled()) return;
    queued = true;
    periodicQueued ||= periodic;
    if (running) return;

    running = true;
    void drain().finally(() => {
      running = false;
      if (queued) wake();
    });
  }

  function schedule(): void {
    timer = setTimeout(() => {
      if (!members.size || !isEnabled()) return;
      const now = performance.now();
      if (now >= nextSyncAt) {
        nextSyncAt += (Math.floor((now - nextSyncAt) / SYNC_MS) + 1) * SYNC_MS;
        wake(true);
      }
      schedule();
    }, Math.max(1, Math.ceil(nextSyncAt - performance.now())));
  }

  function membershipChanged(): void {
    if (!members.size) {
      clearTimeout(timer);
      timer = undefined;
      queued = false;
      periodicQueued = false;
      nextSyncAt = Infinity;
      renewAt = Infinity;
    } else if (!timer) {
      const now = performance.now();
      nextSyncAt = now + SYNC_MS;
      renewAt = now + RENEW_MS;
      schedule();
    }
  }

  return { wake, membershipChanged };
}
