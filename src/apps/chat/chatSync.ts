import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { Socket } from 'socket.io';
import type { ChatErrorCode } from './chatError';
import { readRoomChanges } from './chatModel';
import type { ChatBatch, Seat } from './chatTypes';

export type ChatMember = {
  seat: Seat;
  generation: string;
  cursor?: bigint;
  historyTimer?: ReturnType<typeof setTimeout>;
  loading: boolean;
  sending: boolean;
  lastSend: number;
};

const SYNC_MS = 5000;
const RENEW_MS = 10000;
const SEND_MARGIN_MS = 1000;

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

  async function drain(): Promise<void> {
    while (queued && members.size && isEnabled()) {
      queued = false;
      const periodic = periodicQueued;
      periodicQueued = false;
      const snapshot = [...members].map(([socket, member]) => ({ socket, member, seat: member.seat, cursor: member.cursor }));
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
        let advanced = false;
        for (const { socket, member, cursor } of snapshot) {
          if (members.get(socket) !== member || !socket.connected) continue;
          const deadline = authorized.get(member.seat.ownerToken);
          if (deadline === undefined || performance.now() >= deadline) {
            invalidate(socket, 'SEAT_EXPIRED');
            continue;
          }
          if (cursor === undefined || member.cursor !== cursor) continue;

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
          socket.emit('chat:messages', batch);
          member.cursor = BigInt(batch.toSeq);
          advanced = true;
        }
        if (advanced && result.messages.length === 20) queued = true;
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
