import type { ChatV2Config } from './chatV2Config';
import { expireChatV2Room, readChatV2Diff, type ChatV2SyncSeat } from './chatV2Model';
import { chatV2SeatFailure, type ChatV2SeatCode } from './chatV2Service';
import type { ChatV2EndReason, ChatV2Message } from './chatV2Types';

const POLL_MS = 2000;
const FRAME_BYTES = 32 * 1024;
// Reserve space for the event envelope, IDs, timestamps, separators and Engine.IO framing.
const ENVELOPE_BYTES = 512;

type Subscription = {
  seat: () => ChatV2SyncSeat | undefined;
  emit: (seat: ChatV2SyncSeat, messages: ChatV2Message[], cursor: string, serverNow: Date) => void;
  stop: (code: ChatV2SeatCode, reason?: ChatV2EndReason) => void;
};

export function createChatV2Sync(config: ChatV2Config) {
  const subscriptions = new Map<string, Subscription>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let polling = false;
  let stopped = false;

  function schedule(delay = POLL_MS) {
    if (stopped || !subscriptions.size || timer || polling) return;
    timer = setTimeout(() => {
      timer = undefined;
      void poll();
    }, delay);
  }

  async function poll() {
    polling = true;
    let more = false;
    try {
      const rooms = new Map<string, { subscription: Subscription; seat: ChatV2SyncSeat }[]>();
      for (const subscription of subscriptions.values()) {
        const seat = subscription.seat();
        if (!seat) continue;
        const group = rooms.get(seat.roomId) ?? [];
        group.push({ subscription, seat });
        rooms.set(seat.roomId, group);
      }
      for (const [room, group] of rooms) {
        if (stopped) break;
        try {
          let expire = false;
          const full = await readChatV2Diff(config, room, group.map(entry => entry.seat), (messages, states) => {
            if (stopped) return;
            expire = states.some(state => !state.open && state.reason === null);
            const bySeat = new Map(states.map(state => [state.seatId, state]));
            for (const { subscription, seat } of group) {
              if (subscription.seat() !== seat) continue;
              const state = bySeat.get(seat.seatId);
              if (state && !state.open) { subscription.stop('ROOM_ENDED', state.reason ?? 'expired'); continue; }
              if (!state || state.released) { subscription.stop('SEAT_INVALID'); continue; }
              if (state.generation !== seat.generation) { subscription.stop('STALE_CONNECTION'); continue; }
              let frame: ChatV2Message[] = [];
              let bytes = ENVELOPE_BYTES;
              let next = BigInt(seat.cursor) + 1n;
              const flush = () => {
                if (!frame.length) return;
                subscription.emit(seat, frame, frame[frame.length - 1].seq, state.serverNow);
                frame = [];
                bytes = ENVELOPE_BYTES;
              };
              for (const message of messages) {
                const seq = BigInt(message.seq);
                if (seq < next) continue;
                if (seq !== next) {
                  flush();
                  subscription.stop('DB_UNAVAILABLE');
                  break;
                }
                next++;
                const size = Buffer.byteLength(JSON.stringify(message)) + 1;
                if (bytes + size > FRAME_BYTES) flush();
                frame.push(message);
                bytes += size;
              }
              flush();
            }
          });
          if (expire && !stopped) await expireChatV2Room(config, room);
          more ||= full;
        } catch (error) {
          for (const { subscription, seat } of group) {
            if (subscription.seat() === seat) subscription.stop(chatV2SeatFailure(error));
          }
        }
      }
    } finally {
      polling = false;
      schedule(more ? 0 : POLL_MS);
    }
  }

  return {
    add(id: string, subscription: Subscription) {
      if (stopped) return;
      subscriptions.set(id, subscription);
      schedule();
    },
    remove(id: string) {
      subscriptions.delete(id);
      if (!subscriptions.size) {
        clearTimeout(timer);
        timer = undefined;
      }
    },
    stop() {
      stopped = true;
      subscriptions.clear();
      clearTimeout(timer);
    },
  };
}
