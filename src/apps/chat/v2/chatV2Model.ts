import { performance } from 'node:perf_hooks';
import type { PoolClient, QueryResultRow } from 'pg';
import type { ChatV2Config } from './chatV2Config';
import type { ChatV2Id, ChatV2Query } from './chatV2Types';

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
