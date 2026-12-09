import { randomUUID } from 'node:crypto';
import { ChatModelError, warmChatDb, withRoomTx, type ChatQuery } from './chatDb';
import { CHAT_ROOM_ID, type Message, type Seat } from './chatTypes';
import { normalizeChatMessage } from './chatValidation';

type MessageRow = Omit<Message, 'createdAt'> & { createdAt: Date };
type SeatRenewal = { seatNo: number; expiresAt: Date };

const messageColumns = `id::text AS id, room_id AS "roomId", room_seq::text AS seq,
  user_name AS "userName", comment, created_at AS "createdAt"`;

const seatOwner = `room_id = $1 AND seat_no = $2 AND owner_token = $3
  AND instance_id = $4 AND socket_id = $5`;

const activeLease = `tstzrange(acquired_at, expires_at) @> clock_timestamp()`;

function seatValues(seat: Seat): unknown[] {
  if (seat.roomId !== CHAT_ROOM_ID) throw new ChatModelError('SEAT_EXPIRED');
  return [seat.roomId, seat.seatNo, seat.ownerToken, seat.instanceId, seat.socketId];
}

function toMessage(row: MessageRow): Message {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

async function assertSeat(query: ChatQuery, seat: Seat): Promise<void> {
  const active = await query(
    `SELECT 1 FROM public.chat_seats WHERE ${seatOwner} AND ${activeLease}`,
    seatValues(seat),
  );
  if (active.rows.length === 0) throw new ChatModelError('SEAT_EXPIRED');
}

export async function acquireSeat(instanceId: string, socketId: string): Promise<Seat> {
  await warmChatDb();
  let newSeat: Seat | undefined;
  const ownerToken = randomUUID();

  try {
    return await withRoomTx(async query => {
      await query('DELETE FROM public.chat_seats WHERE room_id = $1 AND expires_at <= clock_timestamp()', [CHAT_ROOM_ID]);
      const existing = await query<Pick<Seat, 'seatNo' | 'ownerToken'>>(
        `SELECT seat_no AS "seatNo", owner_token AS "ownerToken"
         FROM public.chat_seats WHERE room_id = $1 AND instance_id = $2 AND socket_id = $3`,
        [CHAT_ROOM_ID, instanceId, socketId],
      );
      if (existing.rows[0]) return { roomId: CHAT_ROOM_ID, instanceId, socketId, ...existing.rows[0] };

      const inserted = await query<{ seatNo: number }>(
        `WITH free_seat AS (
           SELECT seat_no FROM generate_series(1, 5) AS candidates(seat_no)
           WHERE NOT EXISTS (
             SELECT 1 FROM public.chat_seats AS s WHERE s.room_id = $1 AND s.seat_no = candidates.seat_no
           )
           ORDER BY seat_no LIMIT 1
         ), lease AS (SELECT clock_timestamp() AS acquired_at)
         INSERT INTO public.chat_seats (room_id, seat_no, owner_token, instance_id, socket_id, acquired_at, expires_at)
         SELECT $1, seat_no, $2, $3, $4, acquired_at, acquired_at + interval '30 seconds'
         FROM free_seat CROSS JOIN lease RETURNING seat_no AS "seatNo"`,
        [CHAT_ROOM_ID, ownerToken, instanceId, socketId],
      );
      if (!inserted.rows[0]) throw new ChatModelError('ROOM_FULL');

      newSeat = { roomId: CHAT_ROOM_ID, seatNo: inserted.rows[0].seatNo, ownerToken, instanceId, socketId };
      return newSeat;
    });
  } catch (error) {
    if (error instanceof ChatModelError && error.code === 'ROOM_FULL') throw error;
    if (error instanceof ChatModelError && error.code === 'COMMIT_UNKNOWN' && newSeat) {
      // The owner token confines cleanup to the seat this request attempted to create.
      await releaseSeat(newSeat).catch(() => { /* the lease will expire */ });
    }
    throw new ChatModelError('ROOM_UNAVAILABLE', error);
  }
}

export async function saveMessage(seat: Seat, userName: unknown, comment: unknown): Promise<Message> {
  const message = normalizeChatMessage(userName, comment);
  if (!message) throw new ChatModelError('VALIDATION_ERROR');

  try {
    return await withRoomTx(async query => {
      await assertSeat(query, seat);
      const counter = await query<{ seq: string }>(
        `UPDATE public.chat_rooms SET last_message_seq = last_message_seq + 1
         WHERE room_id = $1 RETURNING last_message_seq::text AS seq`,
        [seat.roomId],
      );

      // Recheck expiry in the INSERT so time spent after the first check cannot authorize a stale seat.
      const inserted = await query<MessageRow>(
        `INSERT INTO public.chat_messages (room_id, room_seq, user_name, comment, created_at)
         SELECT $1, $6, $7, $8, clock_timestamp()
         FROM public.chat_seats WHERE ${seatOwner} AND ${activeLease}
         RETURNING ${messageColumns}`,
        [...seatValues(seat), counter.rows[0].seq, message.userName, message.comment],
      );
      if (!inserted.rows[0]) throw new ChatModelError('SEAT_EXPIRED');
      return toMessage(inserted.rows[0]);
    });
  } catch (error) {
    if (error instanceof ChatModelError && error.code === 'SEAT_EXPIRED') throw error;
    if (error instanceof ChatModelError && error.code === 'COMMIT_UNKNOWN') throw new ChatModelError('SAVE_UNKNOWN', error);
    throw new ChatModelError('SAVE_FAILED', error);
  }
}

export async function getInitialHistory(seat: Seat): Promise<{ messages: Message[]; watermark: string }> {
  try {
    return await withRoomTx(async (query, watermark) => {
      await assertSeat(query, seat);
      const result = await query<MessageRow>(
        `SELECT ${messageColumns} FROM public.chat_messages
         WHERE room_id = $1 ORDER BY chat_messages.created_at DESC, chat_messages.id DESC LIMIT 20`,
        [seat.roomId],
      );
      return { messages: result.rows.reverse().map(toMessage), watermark };
    });
  } catch (error) {
    if (error instanceof ChatModelError && error.code === 'SEAT_EXPIRED') throw error;
    throw new ChatModelError('HISTORY_UNAVAILABLE', error);
  }
}

export async function getMessagesAfter(seat: Seat, cursor: string): Promise<Message[]> {
  if (!/^(?:0|[1-9]\d{0,18})$/.test(cursor) || BigInt(cursor) > 9223372036854775807n) {
    throw new ChatModelError('VALIDATION_ERROR');
  }
  return withRoomTx(async query => {
    await assertSeat(query, seat);
    const result = await query<MessageRow>(
      `SELECT ${messageColumns} FROM public.chat_messages
       WHERE room_id = $1 AND room_seq > $2 ORDER BY room_seq ASC LIMIT 20`,
      [seat.roomId, cursor],
    );
    return result.rows.map(toMessage);
  });
}

export async function renewSeats(seats: readonly Seat[]): Promise<SeatRenewal[]> {
  if (seats.length === 0) return [];
  const owners = seats.map(seat => {
    seatValues(seat);
    return { seat_no: seat.seatNo, owner_token: seat.ownerToken, instance_id: seat.instanceId, socket_id: seat.socketId };
  });
  return withRoomTx(async query => {
    const renewed = await query<SeatRenewal>(
      `WITH lease AS (SELECT clock_timestamp() AS db_now)
       UPDATE public.chat_seats AS s
       SET expires_at = lease.db_now + interval '30 seconds'
       FROM jsonb_to_recordset($2::jsonb) AS owner(seat_no smallint, owner_token uuid, instance_id uuid, socket_id text)
       CROSS JOIN lease
       WHERE s.room_id = $1 AND s.seat_no = owner.seat_no AND s.owner_token = owner.owner_token
         AND s.instance_id = owner.instance_id AND s.socket_id = owner.socket_id
         AND s.expires_at > lease.db_now AND lease.db_now >= s.acquired_at
       RETURNING s.seat_no AS "seatNo", s.expires_at AS "expiresAt"`,
      [CHAT_ROOM_ID, JSON.stringify(owners)],
    );
    return renewed.rows;
  });
}

export async function releaseSeat(seat: Seat): Promise<boolean> {
  return withRoomTx(async query => {
    const removed = await query(`DELETE FROM public.chat_seats WHERE ${seatOwner}`, seatValues(seat));
    return removed.rowCount === 1;
  });
}
