import { performance } from 'node:perf_hooks';
import type { PoolClient, QueryResultRow } from 'pg';
import type { ChatV2Config } from './chatV2Config';
import type { ChatV2Admission, ChatV2EndReason, ChatV2Id, ChatV2Message, ChatV2Query, ChatV2Seat, ChatV2Snapshot } from './chatV2Types';

export class ChatV2SeatError extends Error {
  constructor(readonly code: 'ROOM_NOT_FOUND' | 'ROOM_ENDED' | 'ROOM_FULL' | 'RATE_LIMITED'
    | 'ALREADY_JOINED' | 'SEAT_INVALID' | 'STALE_CONNECTION', readonly endReason?: ChatV2EndReason) { super(code); }
}

const TRANSACTION_MS = 8000;

class DeadlineExceeded extends Error {}

export class ChatV2DbError extends Error {
  constructor(readonly code: 'DB_UNAVAILABLE' | 'COMMIT_UNKNOWN') {
    super(code);
  }
}

export async function withChatV2Transaction<T>(
  config: ChatV2Config,
  operation: (query: ChatV2Query) => Promise<T>,
): Promise<T> {
  const deadline = performance.now() + TRANSACTION_MS;
  let client: PoolClient;
  try {
    client = await config.databasePool().connect();
  } catch {
    throw new ChatV2DbError('DB_UNAVAILABLE');
  }

  let discard = false;
  let committing = false;
  let active = true;
  const onError = () => { discard = true; };
  client.on('error', onError);

  const remaining = () => {
    const ms = deadline - performance.now();
    if (ms <= 0) throw new DeadlineExceeded();
    return ms;
  };

  const query: ChatV2Query = <Row extends QueryResultRow>(text: string, values?: unknown[]) => {
    if (!active || discard) throw new ChatV2DbError('DB_UNAVAILABLE');
    remaining();
    return client.query<Row>(text, values);
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      active = false;
      reject(new DeadlineExceeded());
    }, Math.max(0, deadline - performance.now()));
  });
  try {
    return await Promise.race([timedOut, (async () => {
      remaining();
      await query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await query(`SET LOCAL lock_timeout = '2s';
        SET LOCAL statement_timeout = '3s';
        SET LOCAL idle_in_transaction_session_timeout = '8s'`);
      const result = await operation(query);
      const pendingCommit = query('COMMIT');
      committing = true;
      active = false;
      const commit = await pendingCommit;
      committing = false;
      if (commit.command !== 'COMMIT') throw new ChatV2DbError('DB_UNAVAILABLE');
      return result;
    })()]);
  } catch (error) {
    active = false;
    discard ||= error instanceof DeadlineExceeded || committing;
    if (!discard) {
      try {
        remaining();
        await Promise.race([client.query('ROLLBACK'), timedOut]);
      } catch {
        discard = true;
      }
    }
    if (committing) throw new ChatV2DbError('COMMIT_UNKNOWN');
    if (discard) throw new ChatV2DbError('DB_UNAVAILABLE');
    throw error;
  } finally {
    active = false;
    clearTimeout(timer);
    client.release(discard);
    client.removeListener('error', onError);
  }
}

export async function readChatV2RoomTiming(query: ChatV2Query, roomId: ChatV2Id) {
  const { rows } = await query<{ endsAt: string; open: boolean }>(
    `SELECT ends_at::text AS "endsAt", ended_at IS NULL AND ends_at > clock_timestamp() AS open
     FROM public.chat_v2_rooms WHERE id = $1`,
    [roomId],
  );
  return rows[0] ?? null;
}

type RoomRow = { id: ChatV2Id; name: string; endsAt: Date; usedSeats: number };
type ListedRoom = Omit<RoomRow, 'endsAt'> & { endsAt: string };

export function listChatV2Rooms(config: ChatV2Config) {
  return withChatV2Transaction(config, async query => {
    const candidates = await query('SELECT 1 FROM public.chat_v2_rooms WHERE ended_at IS NULL AND ends_at <= clock_timestamp() LIMIT 1');
    if (candidates.rowCount) {
      await lockGuard(query);
      await expireRooms(query);
    }
    const { rows: [result] } = await query<{ serverNow: Date; rooms: ListedRoom[] }>(`
      WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now),
      open_rooms AS (
        SELECT r.id, r.name, r.ends_at AS "endsAt", count(s.id)::int AS "usedSeats"
        FROM public.chat_v2_rooms r CROSS JOIN clock
        LEFT JOIN public.chat_v2_seats s ON s.room_id = r.id AND s.released_at IS NULL
        WHERE r.ended_at IS NULL AND r.ends_at > clock.now
        GROUP BY r.id
      )
      SELECT clock.now AS "serverNow",
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id::text, 'name', name,
          'endsAt', "endsAt", 'usedSeats', "usedSeats") ORDER BY id) FROM open_rooms), '[]'::jsonb) AS rooms
      FROM clock`);
    return {
      serverNow: result.serverNow,
      rooms: result.rooms.map(room => ({ ...room, endsAt: new Date(room.endsAt).toISOString() })),
    };
  });
}

export function insertChatV2Room(config: ChatV2Config, name: string, hash: string, duration: number) {
  return withChatV2Transaction(config, async query => {
    await lockGuard(query);
    await expireRooms(query);
    const { rows: [state] } = await query<{ count: number; exists: boolean; now: string }>(`
      WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now)
      SELECT (SELECT count(*)::int FROM public.chat_v2_rooms WHERE ended_at IS NULL AND ends_at > clock.now),
        EXISTS (SELECT 1 FROM public.chat_v2_rooms WHERE ended_at IS NULL AND ends_at > clock.now AND name = $1),
        clock.now::text AS now FROM clock`, [name]);
    if (state.exists) return { code: 'ROOM_NAME_EXISTS' } as const;
    if (state.count >= 5) return { code: 'ROOM_LIMIT' } as const;
    const { rows: [room] } = await query<RoomRow>(`
      INSERT INTO public.chat_v2_rooms (name, password_hash, created_at, ends_at)
      VALUES ($1, $2, $3::timestamptz, $3::timestamptz + make_interval(mins => $4))
      RETURNING id::text, name, ends_at AS "endsAt", 0 AS "usedSeats"`, [name, hash, state.now, duration]);
    return { data: { room, serverNow: new Date(state.now) } };
  });
}

async function lockGuard(query: ChatV2Query) {
  const guard = await query('SELECT id FROM public.chat_v2_guard WHERE id = 1 FOR UPDATE');
  if (guard.rowCount !== 1) throw new ChatV2DbError('DB_UNAVAILABLE');
}

async function lockRoom(query: ChatV2Query, roomId: ChatV2Id) {
  if (!(await query('SELECT id FROM public.chat_v2_rooms WHERE id = $1 FOR UPDATE', [roomId])).rowCount) {
    throw new ChatV2SeatError('ROOM_NOT_FOUND');
  }
}

async function expireRooms(query: ChatV2Query, roomId: ChatV2Id | null = null) {
  const { rows } = await query<{ id: string }>(`
    SELECT id FROM public.chat_v2_rooms
    WHERE ended_at IS NULL AND ends_at <= clock_timestamp() AND ($1::bigint IS NULL OR id = $1)
    ORDER BY id FOR UPDATE`, [roomId]);
  if (rows.length) await finishRooms(query, rows.map(row => row.id), false);
}

async function finishRooms(query: ChatV2Query, ids: ChatV2Id[], admin: boolean) {
  await query(`
    WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now),
    ended AS (
      UPDATE public.chat_v2_rooms r
      SET ended_at = LEAST(r.ends_at, clock.now),
        end_reason = CASE WHEN r.ends_at <= clock.now THEN 'expired' ELSE 'admin' END
      FROM clock WHERE r.id = ANY($1::bigint[]) AND r.ended_at IS NULL
        AND ($2::boolean OR r.ends_at <= clock.now)
      RETURNING r.id, r.ended_at
    )
    UPDATE public.chat_v2_seats s SET released_at = ended.ended_at
    FROM ended WHERE s.room_id = ended.id AND s.released_at IS NULL`, [ids, admin]);
}

export function expireChatV2Room(config: ChatV2Config, roomId: ChatV2Id) {
  return withChatV2Transaction(config, async query => {
    await lockGuard(query);
    await expireRooms(query, roomId);
  });
}

async function readAdminRoom(query: ChatV2Query, roomId: ChatV2Id, expectedDatabase: string) {
  const { rows: [row] } = await query<{
    database: string; id: string | null; name: string; open: boolean; endedAt: Date | null; reason: ChatV2EndReason | null;
  }>(`
    SELECT current_database() AS database, r.id, r.name,
      r.ended_at IS NULL AND r.ends_at > clock_timestamp() AS open,
      r.ended_at AS "endedAt", r.end_reason AS reason
    FROM (SELECT 1) AS target LEFT JOIN public.chat_v2_rooms r ON r.id = $1`, [roomId]);
  if (row.database !== expectedDatabase) throw new ChatV2DbError('DB_UNAVAILABLE');
  if (row.id === null) throw new ChatV2SeatError('ROOM_NOT_FOUND');
  return { ...row, id: row.id };
}

export function inspectChatV2Room(config: ChatV2Config, roomId: ChatV2Id, database: string) {
  return withChatV2Transaction(config, query => readAdminRoom(query, roomId, database));
}

export function manageChatV2Room(config: ChatV2Config, roomId: ChatV2Id, database: string, action: 'end' | 'delete') {
  return withChatV2Transaction(config, async query => {
    await lockGuard(query);
    await lockRoom(query, roomId);
    const room = await readAdminRoom(query, roomId, database);
    if (action === 'end') {
      await finishRooms(query, [roomId], true);
      return { room: await readAdminRoom(query, roomId, database) };
    }
    if (room.open) return { code: 'ROOM_STILL_OPEN' } as const;
    for (const table of ['password_attempts', 'messages', 'seats', 'rooms']) {
      const column = table === 'rooms' ? 'id' : 'room_id';
      await query(`DELETE FROM public.chat_v2_${table} WHERE ${column} = $1`, [roomId]);
    }
    return { deleted: roomId };
  });
}

async function readJoinPolicy(query: ChatV2Query, roomId: ChatV2Id, source: Buffer) {
  const { rows: [policy] } = await query<{ hash: string; open: boolean; limited: boolean }>(`
    WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now)
    SELECT password_hash AS hash, r.ended_at IS NULL AND r.ends_at > clock.now AS open,
      (SELECT count(*) >= 5 FROM public.chat_v2_password_attempts
        WHERE room_id = r.id AND source_hash = $2 AND failed_at > clock.now - interval '60 seconds') AS limited
    FROM public.chat_v2_rooms r CROSS JOIN clock WHERE r.id = $1`, [roomId, source]);
  if (!policy) throw new ChatV2SeatError('ROOM_NOT_FOUND');
  if (!policy.open) throw new ChatV2SeatError('ROOM_ENDED');
  if (policy.limited) throw new ChatV2SeatError('RATE_LIMITED');
  return policy.hash;
}

export function readChatV2JoinHash(config: ChatV2Config, roomId: ChatV2Id, source: Buffer) {
  return withChatV2Transaction(config, query => readJoinPolicy(query, roomId, source));
}

export function joinChatV2Seat(config: ChatV2Config, roomId: ChatV2Id, token: Buffer, source: Buffer,
  verifiedHash: string, matches: boolean) {
  return withChatV2Transaction(config, async query => {
    await lockGuard(query);
    await lockRoom(query, roomId);
    if (await readJoinPolicy(query, roomId, source) !== verifiedHash) throw new ChatV2DbError('DB_UNAVAILABLE');
    if (!matches) {
      await query(`DELETE FROM public.chat_v2_password_attempts
        WHERE room_id = $1 AND source_hash = $2 AND failed_at <= clock_timestamp() - interval '60 seconds'`, [roomId, source]);
      const failure = await query(`
        WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now)
        INSERT INTO public.chat_v2_password_attempts (room_id, source_hash, failed_at)
        SELECT r.id, $2, clock.now FROM public.chat_v2_rooms r CROSS JOIN clock
        WHERE r.id = $1 AND r.ended_at IS NULL AND r.ends_at > clock.now`, [roomId, source]);
      if (!failure.rowCount) throw new ChatV2SeatError('ROOM_ENDED');
      return null;
    }
    if ((await query('SELECT 1 FROM public.chat_v2_seats WHERE token_hash = $1', [token])).rowCount) {
      throw new ChatV2SeatError('ALREADY_JOINED');
    }
    const { rows: [seat] } = await query<ChatV2Seat>(`
      WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now)
      INSERT INTO public.chat_v2_seats (room_id, slot, token_hash, generation, joined_at)
      SELECT r.id, candidate.slot, $2, 1, clock.now
      FROM public.chat_v2_rooms r CROSS JOIN clock CROSS JOIN generate_series(1, 5) AS candidate(slot)
      WHERE r.id = $1 AND r.ended_at IS NULL AND r.ends_at > clock.now
        AND NOT EXISTS (SELECT 1 FROM public.chat_v2_seats s
          WHERE s.room_id = r.id AND s.slot = candidate.slot AND s.released_at IS NULL)
      ORDER BY candidate.slot LIMIT 1
      RETURNING room_id AS "roomId", id AS "seatId", generation`, [roomId, token]);
    if (seat) return seat;
    throw new ChatV2SeatError((await readChatV2RoomTiming(query, roomId))?.open ? 'ROOM_FULL' : 'ROOM_ENDED');
  });
}

export function resumeChatV2Seat(config: ChatV2Config, roomId: ChatV2Id, token: Buffer) {
  return withChatV2Transaction(config, async query => {
    await lockGuard(query);
    await lockRoom(query, roomId);
    const { rows: [seat] } = await query<ChatV2Seat>(`
      UPDATE public.chat_v2_seats s SET generation = s.generation + 1
      FROM public.chat_v2_rooms r
      WHERE r.id = $1 AND s.room_id = r.id AND s.token_hash = $2 AND s.released_at IS NULL
        AND r.ended_at IS NULL AND r.ends_at > clock_timestamp()
      RETURNING s.room_id AS "roomId", s.id AS "seatId", s.generation`, [roomId, token]);
    if (seat) return seat;
    throw new ChatV2SeatError((await readChatV2RoomTiming(query, roomId))?.open ? 'SEAT_INVALID' : 'ROOM_ENDED');
  });
}

async function readChatV2SeatAuthorization(query: ChatV2Query, seat: ChatV2Seat): Promise<ChatV2Admission> {
  const { rows: [state] } = await query<{
    open: boolean; generation: string | null; released: boolean; endsAt: Date; serverNow: Date; reason: ChatV2EndReason | null;
  }>(`
    WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now)
    SELECT r.ended_at IS NULL AND r.ends_at > clock.now AS open,
      s.generation, s.released_at IS NOT NULL AS released, r.ends_at AS "endsAt", clock.now AS "serverNow",
      r.end_reason AS reason
    FROM public.chat_v2_rooms r CROSS JOIN clock
    LEFT JOIN public.chat_v2_seats s ON s.room_id = r.id AND s.id = $2 WHERE r.id = $1`, [seat.roomId, seat.seatId]);
  if (!state) throw new ChatV2SeatError('ROOM_NOT_FOUND');
  if (!state.open) throw new ChatV2SeatError('ROOM_ENDED', state.reason ?? 'expired');
  if (state.generation === null || state.released) throw new ChatV2SeatError('SEAT_INVALID');
  if (state.generation !== seat.generation) throw new ChatV2SeatError('STALE_CONNECTION');
  return { ...seat, endsAt: state.endsAt, serverNow: state.serverNow };
}

export function releaseChatV2Seat(config: ChatV2Config, seat: ChatV2Seat) {
  return withChatV2Transaction(config, async query => {
    await lockGuard(query);
    await lockRoom(query, seat.roomId);
    await readChatV2SeatAuthorization(query, seat);
    const released = await query(`
      WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now)
      UPDATE public.chat_v2_seats s SET released_at = clock.now
      FROM public.chat_v2_rooms r CROSS JOIN clock
      WHERE r.id = $1 AND s.room_id = r.id AND s.id = $2 AND s.generation = $3 AND s.released_at IS NULL
        AND r.ended_at IS NULL AND r.ends_at > clock.now`, [seat.roomId, seat.seatId, seat.generation]);
    if (!released.rowCount) throw new ChatV2SeatError('ROOM_ENDED');
  });
}

export function authorizeChatV2Seat(config: ChatV2Config, seat: ChatV2Seat, send: (state: ChatV2Admission) => void) {
  return withChatV2Transaction(config, async query => {
    await lockRoom(query, seat.roomId);
    // Enqueue synchronously while the room lock still fences resume and leave.
    send(await readChatV2SeatAuthorization(query, seat));
  });
}

const messageColumns = 'm.id, m.seq, m.body, s.slot AS "senderSlot", m.created_at AS "createdAt"';
const messageSeat = 'JOIN public.chat_v2_seats s ON s.room_id = m.room_id AND s.id = m.seat_id';

export function readChatV2Snapshot(config: ChatV2Config, seat: ChatV2Seat,
  send: (state: ChatV2Admission, snapshot: ChatV2Snapshot) => void) {
  return withChatV2Transaction(config, async query => {
    await lockRoom(query, seat.roomId);
    await readChatV2SeatAuthorization(query, seat);
    const { rows } = await query<ChatV2Message>(`
      SELECT ${messageColumns} FROM public.chat_v2_messages m ${messageSeat}
      WHERE m.room_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT 20`, [seat.roomId]);
    const { rows: [{ cursor }] } = await query<{ cursor: string }>(
      'SELECT next_message_seq AS cursor FROM public.chat_v2_rooms WHERE id = $1', [seat.roomId]);
    const state = await readChatV2SeatAuthorization(query, seat);
    send(state, { messages: rows.reverse(), cursor, serverNow: state.serverNow });
  });
}

export function saveChatV2Message(config: ChatV2Config, seat: ChatV2Seat, body: string) {
  return withChatV2Transaction(config, async query => {
    await lockRoom(query, seat.roomId);
    await readChatV2SeatAuthorization(query, seat);
    const { rows: [message] } = await query<ChatV2Message>(`
      WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now),
      allocated AS (
        UPDATE public.chat_v2_rooms r SET next_message_seq = next_message_seq + 1 FROM clock
        WHERE r.id = $1 AND r.ended_at IS NULL AND r.ends_at > clock.now RETURNING r.next_message_seq
      ), inserted AS (
        INSERT INTO public.chat_v2_messages (room_id, seat_id, seq, body, created_at)
        SELECT $1, $2, allocated.next_message_seq, $3,
          GREATEST(clock.now, (SELECT created_at FROM public.chat_v2_messages
            WHERE room_id = $1 ORDER BY seq DESC LIMIT 1))
        FROM allocated CROSS JOIN clock RETURNING *
      )
      SELECT ${messageColumns} FROM inserted m ${messageSeat}`, [seat.roomId, seat.seatId, body]);
    if (!message) throw new ChatV2SeatError('ROOM_ENDED');
    return message;
  });
}

export type ChatV2SyncSeat = ChatV2Seat & { cursor: string };
type SyncAuthorization = {
  seatId: string; generation: string; serverNow: Date; open: boolean; released: boolean; reason: ChatV2EndReason | null;
};
export const CHAT_V2_PAGE_SIZE = 100;

export function readChatV2Diff(config: ChatV2Config, roomId: string, seats: ChatV2SyncSeat[],
  deliver: (messages: ChatV2Message[], states: SyncAuthorization[]) => void) {
  return withChatV2Transaction(config, async query => {
    await lockRoom(query, roomId);
    const minimum = seats.reduce((min, seat) => BigInt(seat.cursor) < BigInt(min) ? seat.cursor : min, seats[0].cursor);
    const { rows: messages } = await query<ChatV2Message>(`
      SELECT ${messageColumns} FROM public.chat_v2_messages m ${messageSeat}
      WHERE m.room_id = $1 AND m.seq > $2 ORDER BY m.seq LIMIT $3`, [roomId, minimum, CHAT_V2_PAGE_SIZE]);
    const { rows: states } = await query<SyncAuthorization>(`
      WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now)
      SELECT s.id AS "seatId", s.generation, clock.now AS "serverNow",
        r.ended_at IS NULL AND r.ends_at > clock.now AS open, s.released_at IS NOT NULL AS released,
        r.end_reason AS reason
      FROM public.chat_v2_rooms r CROSS JOIN clock
      JOIN public.chat_v2_seats s ON s.room_id = r.id
      WHERE r.id = $1 AND s.id = ANY($2::bigint[])`, [roomId, seats.map(seat => seat.seatId)]);
    deliver(messages, states);
    return messages.length === CHAT_V2_PAGE_SIZE;
  });
}
