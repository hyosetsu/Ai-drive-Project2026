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

export async function confirmSeat(seat: Seat): Promise<number> {
  const started = performance.now();
  const { authorized } = await readRoomChanges([{ seat }], false);
  return authorized[0] ? started + authorized[0].remainingMs - SEND_MARGIN_MS : -Infinity;
}

export function createChatSync(
  members: ReadonlyMap<Socket, ChatMember>,
  invalidate: (socket: Socket, code: ChatErrorCode) => void,
  instanceId: string,
  isEnabled: () => boolean,
) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let running = false;
  let queued = false;
  let periodicQueued = false;
  let renewAt = Infinity;

  async function drain(): Promise<void> {
    while (queued && members.size && isEnabled()) {
      queued = false;
      const periodic = periodicQueued;
      periodicQueued = false;
      const snapshot = [...members].map(([socket, member]) => ({ socket, member, seat: member.seat, cursor: member.cursor }));
      const started = performance.now();
      const plannedRenew = renewAt;
      const renew = periodic && started >= plannedRenew - 25;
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
        const authorized = new Map(result.authorized.map(row => [row.ownerToken, started + row.remainingMs - SEND_MARGIN_MS]));
        let advanced = false;
        for (const { socket, member, cursor } of snapshot) {
          if (members.get(socket) !== member || !socket.connected) continue;
          const deadline = authorized.get(member.seat.ownerToken);
          if (deadline === undefined) {
            invalidate(socket, 'SEAT_EXPIRED');
            continue;
          }
          if (cursor === undefined || member.cursor !== cursor || performance.now() >= deadline) continue;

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
          if (performance.now() >= deadline) continue;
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

  function membershipChanged(): void {
    if (!members.size) {
      clearInterval(timer);
      timer = undefined;
      queued = false;
      periodicQueued = false;
      renewAt = Infinity;
    } else if (!timer) {
      renewAt = performance.now() + RENEW_MS;
      timer = setInterval(() => wake(true), SYNC_MS);
    }
  }

  return { wake, membershipChanged };
}
