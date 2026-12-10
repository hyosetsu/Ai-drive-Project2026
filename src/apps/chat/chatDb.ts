import { performance } from 'node:perf_hooks';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { CHAT_ROOM_ID } from './chatTypes';

const CONNECTION_MS = 2000;
const WARMUP_MS = 10000;
const WARMUP_IDLE_MS = 5 * 60 * 1000;
const TRANSACTION_MS = 8000;
const STATEMENT_MS = 3000;

type ErrorCode = 'ROOM_UNAVAILABLE' | 'ROOM_FULL' | 'SEAT_EXPIRED' | 'VALIDATION_ERROR'
  | 'HISTORY_UNAVAILABLE' | 'SAVE_FAILED' | 'SAVE_UNKNOWN' | 'COMMIT_UNKNOWN';

export class ChatModelError extends Error {
  constructor(readonly code: ErrorCode, cause?: unknown) {
    super(code, { cause });
  }
}

class DeadlineExceeded extends Error {}

let sharedPool: Pool | undefined;

function getPool(): Pool {
  if (!sharedPool) {
    const { pool } = require('../../../db') as typeof import('../../../db');
    // pg removes a broken idle client before emitting this event.
    pool.on('error', () => {
      lastSuccessfulAccess = -Infinity;
      console.error('chat DB idle connection lost', { code: 'ROOM_UNAVAILABLE' });
    });
    sharedPool = pool;
  }
  return sharedPool;
}

export function isChatDbUnavailable(error: unknown): boolean {
  if (error instanceof DeadlineExceeded) return true;
  if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string') return false;
  return /^(08\w{3}|57P0[123]|53\w{3}|ECONN\w+|ETIMEDOUT|EPIPE|ENETUNREACH|EHOSTUNREACH|ENOTFOUND|EAI_AGAIN)$/.test(error.code);
}

async function within<T>(operation: Promise<T>, ms: number, onTimeout?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          onTimeout?.();
          reject(new DeadlineExceeded());
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function connect(ms: number): Promise<PoolClient> {
  let expired = false;
  const pending = getPool().connect().then(client => {
    if (expired) client.release();
    return client;
  });
  return within(pending, ms, () => { expired = true; });
}

export type ChatQuery = <T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) =>
  Promise<QueryResult<T>>;

let lastSuccessfulAccess = -Infinity;
let warmup: Promise<void> | undefined;

export async function warmChatDb(): Promise<void> {
  if (performance.now() - lastSuccessfulAccess < WARMUP_IDLE_MS) return;

  warmup ??= (async () => {
    const started = performance.now();
    const client = await connect(WARMUP_MS);
    let discard = false;
    const onError = () => { discard = true; };
    client.on('error', onError);
    try {
      const remaining = WARMUP_MS - (performance.now() - started);
      if (remaining <= 0) throw new DeadlineExceeded();
      await within(client.query('SELECT 1'), remaining);
      lastSuccessfulAccess = performance.now();
    } catch (error) {
      discard = true;
      throw error;
    } finally {
      client.release(discard);
      client.removeListener('error', onError);
    }
  })().catch(error => {
    throw new ChatModelError('ROOM_UNAVAILABLE', error);
  }).finally(() => { warmup = undefined; });

  await warmup;
}

export async function withRoomTx<T>(operation: (query: ChatQuery, watermark: string) => Promise<T>): Promise<T> {
  const client = await connect(CONNECTION_MS).catch((error: unknown) => {
    lastSuccessfulAccess = -Infinity;
    throw new ChatModelError('ROOM_UNAVAILABLE', error);
  });
  const deadline = performance.now() + TRANSACTION_MS;
  let discard = false;
  let committing = false;
  const onError = () => { discard = true; };
  client.on('error', onError);

  const remainingMs = () => {
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new DeadlineExceeded();
    return remaining;
  };
  const query: ChatQuery = <Row extends QueryResultRow>(text: string, values?: unknown[]) => {
    const limit = Math.min(STATEMENT_MS, remainingMs());
    return within(client.query<Row>(text, values), limit);
  };

  try {
    await query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await query(`SET LOCAL lock_timeout = '2s';
      SET LOCAL statement_timeout = '3s';
      SET LOCAL idle_in_transaction_session_timeout = '8s'`);
    const room = await query<{ watermark: string }>(
      `SELECT last_message_seq::text AS watermark
       FROM public.chat_rooms WHERE room_id = $1 FOR UPDATE`,
      [CHAT_ROOM_ID],
    );
    if (room.rows.length === 0) throw new ChatModelError('ROOM_UNAVAILABLE');

    const operationMs = remainingMs();
    const result = await within(operation(query, room.rows[0].watermark), operationMs);
    const pendingCommit = query('COMMIT');
    committing = true;
    const commit = await pendingCommit;
    committing = false;
    if (commit.command !== 'COMMIT') throw new Error('Chat transaction rolled back');
    lastSuccessfulAccess = performance.now();
    return result;
  } catch (error) {
    if (!(error instanceof ChatModelError) || error.code === 'ROOM_UNAVAILABLE') lastSuccessfulAccess = -Infinity;
    // A timed-out query can still be running. Disconnect instead of returning a busy client to the pool.
    discard ||= error instanceof DeadlineExceeded || committing;
    if (!discard) {
      try { await query('ROLLBACK'); } catch { discard = true; }
    }
    if (committing) throw new ChatModelError('COMMIT_UNKNOWN', error);
    if (discard && !(error instanceof ChatModelError)) throw new ChatModelError('ROOM_UNAVAILABLE', error);
    throw error;
  } finally {
    client.release(discard);
    client.removeListener('error', onError);
  }
}
