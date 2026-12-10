import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client, type PoolClient } from 'pg';
import { ChatModelError, warmChatDb, withRoomTx } from '../../src/apps/chat/chatDb';
import {
  acquireSeat, getInitialHistory, getMessagesAfter, releaseSeat, renewSeats, saveMessage,
} from '../../src/apps/chat/chatModel';
import type { Message } from '../../src/apps/chat/chatTypes';

function expectCode(code: string) {
  return (error: unknown) => error instanceof ChatModelError && error.code === code;
}

async function run(): Promise<void> {
  const { DATABASE_URL, CHAT_TEST_HOST, CHAT_TEST_DATABASE } = process.env;
  assert.ok(DATABASE_URL && CHAT_TEST_HOST && CHAT_TEST_DATABASE, 'Set the isolated DB URL, host and name explicitly');
  const target = new URL(DATABASE_URL);
  assert.match(CHAT_TEST_DATABASE, /^chat_(?:development|test)(?:_[a-z0-9]+)*$/);
  assert.equal(target.hostname, CHAT_TEST_HOST, 'Unexpected DB endpoint');
  assert.equal(target.pathname, `/${CHAT_TEST_DATABASE}`, 'Unexpected database name');

  const { pool } = await import('../../db');
  const observer = new Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 10000, query_timeout: 10000 });
  const instance = randomUUID();
  const marker = `chat-fixture-${instance.slice(0, 13)}`;
  let fixtureStarted = false;

  async function counts() {
    const result = await observer.query<{ count: number; watermark: string }>(
      `SELECT (SELECT count(*)::int FROM public.chat_messages) AS count, last_message_seq::text AS watermark
       FROM public.chat_rooms WHERE room_id = 'general'`,
    );
    return result.rows[0];
  }

  async function cleanUp() {
    await observer.query('BEGIN');
    try {
      await observer.query("SELECT 1 FROM public.chat_rooms WHERE room_id = 'general' FOR UPDATE");
      const otherData = await observer.query<{ found: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM public.chat_messages WHERE room_id = 'general' AND user_name <> $1)
          OR EXISTS (SELECT 1 FROM public.chat_seats WHERE room_id = 'general' AND instance_id <> $2) AS found`,
        [marker, instance],
      );
      assert.equal(otherData.rows[0].found, false, 'Unexpected data in general. Fixture rows retained for inspection');
      await observer.query("DELETE FROM public.chat_messages WHERE room_id = 'general' AND user_name = $1", [marker]);
      await observer.query("DELETE FROM public.chat_seats WHERE room_id = 'general' AND instance_id = $1", [instance]);
      await observer.query("UPDATE public.chat_rooms SET last_message_seq = 0 WHERE room_id = 'general'");
      await observer.query('COMMIT');
    } catch (error) {
      await observer.query('ROLLBACK');
      throw error;
    }
    assert.deepEqual(await counts(), { count: 0, watermark: '0' });
    assert.equal((await observer.query("SELECT 1 FROM public.chat_seats WHERE room_id = 'general'")).rowCount, 0);
    console.log('Fixture cleanup: zero messages, zero seats, watermark 0');
  }

  try {
    await observer.connect();
    const actual = await observer.query('SELECT current_database() AS db, current_schema() AS schema');
    assert.deepEqual(actual.rows, [{ db: CHAT_TEST_DATABASE, schema: 'public' }]);
    const lock = await observer.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock(2026, 5002) AS acquired',
    );
    assert.equal(lock.rows[0].acquired, true, 'A chat model test is already running');
    assert.deepEqual(await counts(), { count: 0, watermark: '0' });
    assert.equal((await observer.query('SELECT 1 FROM public.chat_seats')).rowCount, 0);
    fixtureStarted = true;

    const connect = pool.connect;
    const connectClient = connect.bind(pool) as () => Promise<PoolClient>;

    // Reproduce a pool acquisition finishing after the 10-second warm-up deadline.
    let lateClientReleased!: () => void;
    const released = new Promise<void>(resolve => { lateClientReleased = resolve; });
    pool.connect = (async () => {
      await sleep(10250);
      const client = await connectClient();
      const release = client.release;
      client.release = error => {
        release(error);
        lateClientReleased();
      };
      return client;
    }) as typeof pool.connect;
    try {
      await assert.rejects(warmChatDb(), expectCode('ROOM_UNAVAILABLE'));
      await released;
    } finally {
      pool.connect = connect;
    }

    let connectCount = 0;
    pool.connect = (async () => {
      connectCount++;
      await sleep(2200);
      return connectClient();
    }) as typeof pool.connect;
    try {
      await Promise.all([warmChatDb(), warmChatDb()]);
      assert.equal(connectCount, 1);
    } finally {
      pool.connect = connect;
    }
    console.log('Warm-up: >2 seconds succeeds, shared acquisition, >10 seconds fails and releases late client');

    const seat = await acquireSeat(instance, `${marker}-main`);
    assert.deepEqual(await acquireSeat(instance, seat.socketId), seat);
    assert.deepEqual(await getInitialHistory(seat), { messages: [], watermark: '0' });
    const literal = "🌱  1行目\n2行目 '); -- \\ のまま";
    const first = await saveMessage(seat, `\u3000${marker} `, ` ${literal} `);
    assert.equal(first.userName, marker);
    assert.equal(first.comment, literal);
    assert.match(first.id, /^[1-9]\d*$/);
    assert.equal(first.seq, '1');
    assert.equal(new Date(first.createdAt).toISOString(), first.createdAt);
    assert.deepEqual(await counts(), { count: 1, watermark: '1' });
    assert.deepEqual((await getInitialHistory(seat)).messages, [first]);
    console.log('Empty history and first committed message, including SQL punctuation, Unicode and newline: pass');

    await observer.query('BEGIN');
    try {
      await observer.query("SELECT 1 FROM public.chat_rooms WHERE room_id = 'general' FOR UPDATE");
      await assert.rejects(saveMessage(seat, marker, 'fixture: blocked by room lock'), (error: unknown) => {
        if (!(error instanceof ChatModelError) || error.code !== 'SAVE_FAILED') return false;
        const cause = error.cause;
        return typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === '55P03';
      });
    } finally {
      await observer.query('ROLLBACK');
    }
    assert.deepEqual(await counts(), { count: 1, watermark: '1' });
    console.log('Room lock: PostgreSQL rejects the wait at the 2-second lock limit');

    const sentinel = await observer.query<{ id: string }>(
      `INSERT INTO public.chat_messages (room_id, room_seq, user_name, comment)
       VALUES ('general', 2, $1, 'fixture: unique sequence conflict') RETURNING id::text`,
      [marker],
    );
    try {
      await assert.rejects(saveMessage(seat, marker, 'fixture: rejected duplicate'), expectCode('SAVE_FAILED'));
      assert.deepEqual(await counts(), { count: 2, watermark: '1' });
    } finally {
      await observer.query('DELETE FROM public.chat_messages WHERE id = $1 AND user_name = $2', [sentinel.rows[0].id, marker]);
    }

    const impostor = { ...seat, ownerToken: randomUUID() };
    await assert.rejects(saveMessage(impostor, marker, 'fixture: wrong owner'), expectCode('SEAT_EXPIRED'));
    await assert.rejects(getInitialHistory(impostor), expectCode('SEAT_EXPIRED'));
    for (const [name, comment] of [
      [marker, '🌱'.repeat(1001)], ['🌱'.repeat(31), 'valid'], ['name\nname', 'valid'],
      [marker, '\u0000'], [marker, '\ud800'], [marker, '\u200b\u3000'], [{}, 'valid'],
    ]) {
      await assert.rejects(saveMessage(seat, name, comment), expectCode('VALIDATION_ERROR'));
    }
    assert.deepEqual(await counts(), { count: 1, watermark: '1' });
    console.log('Wrong owner and invalid input rejected; failed INSERT rolls back the sequence increment');

    const seats = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => acquireSeat(instance, `${marker}-${i}`)));
    const others = seats.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
    const rejected = seats.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
    assert.equal(others.length, 4);
    assert.equal(rejected.length, 1);
    assert.ok(expectCode('ROOM_FULL')(rejected[0]));
    assert.equal(new Set([seat, ...others].map(value => value.seatNo)).size, 5);

    const expired = others[0];
    await observer.query(
      `UPDATE public.chat_seats SET acquired_at = clock_timestamp() - interval '31 seconds',
       expires_at = clock_timestamp() - interval '1 second' WHERE owner_token = $1`, [expired.ownerToken],
    );
    await assert.rejects(saveMessage(expired, marker, 'fixture: expired'), expectCode('SEAT_EXPIRED'));
    assert.deepEqual(await counts(), { count: 1, watermark: '1' });
    const renewed = await renewSeats([seat, impostor, expired]);
    assert.deepEqual(renewed.map(result => result.seatNo), [seat.seatNo]);
    assert.ok(renewed[0].expiresAt instanceof Date);
    const replacement = await acquireSeat(instance, `${marker}-replacement`);
    assert.equal(replacement.seatNo, expired.seatNo);
    assert.notEqual(replacement.ownerToken, expired.ownerToken);
    assert.equal(await releaseSeat(expired), false);
    assert.equal(await releaseSeat(replacement), true);
    console.log('Concurrent capacity: 5 seats, 6th refused; expired seat rejected and safely reused');

    const saved: Message[] = [first];
    for (let i = 2; i <= 25; i++) {
      if (i === 14) assert.equal((await renewSeats([seat])).length, 1);
      saved.push(await saveMessage(seat, marker, `fixture: message ${i}`));
    }
    assert.deepEqual(saved.map(message => message.seq), Array.from({ length: 25 }, (_, i) => String(i + 1)));

    // Force a tie across all IDs so ordering and LIMIT are both checked against numeric identity order.
    const timestamp = '2026-01-01T00:00:00.000Z';
    await observer.query('UPDATE public.chat_messages SET created_at = $1 WHERE user_name = $2', [timestamp, marker]);
    const history = await getInitialHistory(seat);
    assert.equal(history.watermark, '25');
    assert.deepEqual(history.messages.map(message => message.id), saved.slice(-20).map(message => message.id));
    assert.ok(history.messages.every(message => message.createdAt === timestamp));
    const batch = await getMessagesAfter(seat, '0');
    assert.deepEqual(batch.map(message => message.id), saved.slice(0, 20).map(message => message.id));
    assert.deepEqual((await getMessagesAfter(seat, '20')).map(message => message.id), saved.slice(20).map(message => message.id));
    assert.deepEqual(await getMessagesAfter(seat, '25'), []);
    assert.deepEqual(await counts(), { count: 25, watermark: '25' });
    console.log('25 rows retained; latest 20 returned oldest first, ties use numeric IDs, and cursor pages 20 + 5');

    // Let the database commit, then simulate a lost acknowledgement before it reaches the Model.
    pool.connect = (async () => {
      const client = await connectClient();
      return new Proxy(client, {
        get(target, key) {
          if (key === 'query') {
            return async (sql: string, params?: unknown[]) => {
              const result = await target.query(sql, params);
              if (sql === 'COMMIT') throw new Error('Fixture: acknowledgement lost');
              return result;
            };
          }
          const value = Reflect.get(target, key);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    }) as typeof pool.connect;
    try {
      await assert.rejects(saveMessage(seat, marker, 'fixture: committed but acknowledgement lost'), expectCode('SAVE_UNKNOWN'));
      assert.deepEqual(await counts(), { count: 26, watermark: '26' });
    } finally {
      pool.connect = connect;
    }
    console.log('Lost COMMIT acknowledgement: SAVE_UNKNOWN, exactly one committed row');

    const abort = new AbortController();
    const start = performance.now();
    try {
      await assert.rejects(withRoomTx(async query => {
        await query("UPDATE public.chat_rooms SET last_message_seq = 27 WHERE room_id = 'general'");
        // Only the test deliberately holds an open transaction to exercise the total deadline.
        await sleep(12000, undefined, { signal: abort.signal });
      }));
      assert.ok(performance.now() - start >= 7800 && performance.now() - start < 11000);
    } finally {
      abort.abort();
    }
    assert.deepEqual(await counts(), { count: 26, watermark: '26' });
    console.log('Total transaction deadline: aborted at 8 seconds without committing the update');
  } finally {
    try {
      if (fixtureStarted) await cleanUp();
    } finally {
      await Promise.all([observer.end(), pool.end()]);
    }
  }
}

run().catch((error: unknown) => {
  // Raw connection or PostgreSQL errors can contain environment information.
  const detail = error instanceof assert.AssertionError ? error.message : error instanceof ChatModelError ? error.code : 'Database check failed';
  console.error(detail);
  process.exitCode = 1;
});
