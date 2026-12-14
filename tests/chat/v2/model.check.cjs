'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { setTimeout: sleep } = require('node:timers/promises');
const { createChatV2Config } = require('../../../dist/src/apps/chat/v2/chatV2Config.js');
const { readChatV2RoomTiming, withChatV2Transaction } = require('../../../dist/src/apps/chat/v2/chatV2Model.js');

const database = 'chat_v2_development';
const tables = ['chat_v2_guard', 'chat_v2_messages', 'chat_v2_password_attempts', 'chat_v2_rooms', 'chat_v2_seats'];
const origin = 'http://127.0.0.1:3000';
const env = { NODE_ENV: 'test', CHAT_V2_ENABLED: 'true', CHAT_V2_ALLOWED_ORIGINS: origin,
  CHAT_V2_DATABASE_URL: process.env.CHAT_V2_DATABASE_URL,
  CHAT_V2_SOURCE_KEY: process.env.CHAT_V2_SOURCE_KEY ?? randomBytes(32).toString('hex') };
const config = createChatV2Config(env);

async function checkClient(claimedHost) {
  const pool = config.databasePool();
  assert.equal(pool.options.max, 1);
  assert.equal(pool.options.connectionTimeoutMillis, 3000);
  assert.equal(pool.options.idleTimeoutMillis, 10000);
  const client = await pool.connect();
  try {
    // Neon terminates TLS at the proxy. Inspect the actual node-postgres socket.
    const tls = client.connection.stream;
    assert.equal(tls.encrypted, true, 'TLS socket');
    assert.equal(tls.authorized, true, 'Verified TLS certificate');
    const { rows: [info] } = await client.query(`SELECT current_database() AS db,
      current_setting('server_encoding') AS encoding, current_setting('server_version') AS version,
      has_schema_privilege(current_user, 'public', 'CREATE') AS can_create`);
    assert.equal(info.db, database);
    assert.equal(info.encoding, 'UTF8');
    if (process.argv.includes('--apply')) {
      assert.equal(info.can_create, true, 'Migration role can create tables in public');
      const before = await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
      assert.deepEqual(before.rows, [], 'Apply only to the empty isolated database');
      await client.query(readFileSync('sql/chat/v2/060_create_chat_v2_tables.sql', 'utf8'));
    }
    console.log(`Verified direct ${tls.getProtocol()} to ${claimedHost}, database ${info.db}, PostgreSQL ${info.version}`);
  } finally {
    // An unsuccessful migration can leave its transaction aborted.
    client.release(true);
  }
}

async function checkCatalog() {
  const pool = config.databasePool();
  const { rows } = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
  assert.deepEqual(rows.map(row => row.tablename), tables);
  const identity = await pool.query(`SELECT table_name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'id' AND data_type = 'bigint'
      AND identity_generation = 'ALWAYS' AND is_nullable = 'NO' ORDER BY table_name`);
  assert.deepEqual(identity.rows.map(row => row.table_name), tables.slice(1));
  const constraints = await pool.query(`SELECT contype::text AS type, count(*)::int AS total
    FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype IN ('p','u','f','c')
    GROUP BY contype ORDER BY type`);
  assert.deepEqual(constraints.rows, [{ type: 'c', total: 13 }, { type: 'f', total: 4 },
    { type: 'p', total: 5 }, { type: 'u', total: 3 }]);
  const fk = await pool.query(`SELECT confdeltype::text AS action FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace AND contype = 'f'`);
  assert.deepEqual(fk.rows.map(row => row.action), ['r', 'r', 'r', 'r']);
  const indexes = await pool.query(`SELECT indexname, indexdef FROM pg_indexes
    WHERE schemaname = 'public' ORDER BY indexname`);
  const required = new Map([
    ['chat_v2_rooms_pending_end_idx', /USING btree \(ends_at\) WHERE \(ended_at IS NULL\)/],
    ['chat_v2_rooms_pending_name_idx', /^CREATE INDEX .* USING btree \(name\) WHERE \(ended_at IS NULL\)/],
    ['chat_v2_seats_active_slot_idx', /^CREATE UNIQUE INDEX .* \(room_id, slot\) WHERE \(released_at IS NULL\)/],
    ['chat_v2_seats_active_room_idx', /USING btree \(room_id\) WHERE \(released_at IS NULL\)/],
    ['chat_v2_messages_history_idx', /USING btree \(room_id, created_at DESC, id DESC\)$/],
    ['chat_v2_attempts_window_idx', /USING btree \(room_id, source_hash, failed_at\)$/],
    ['chat_v2_messages_room_id_seq_key', /^CREATE UNIQUE INDEX .* USING btree \(room_id, seq\)$/],
  ]);
  for (const [name, definition] of required) {
    assert.match(indexes.rows.find(row => row.indexname === name)?.indexdef ?? '', definition, name);
  }
  console.log('PASS catalog: five tables, identities, PK/FK/CHECK/UNIQUE and required indexes');
}

const room = `INSERT INTO public.chat_v2_rooms (name, password_hash, created_at, ends_at)
  SELECT $1, $2, now(), now() + $3::interval RETURNING id`;
const seat = `INSERT INTO public.chat_v2_seats (room_id, slot, token_hash, generation, joined_at)
  VALUES ($1, $2, $3, $4, now()) RETURNING id`;
const message = `INSERT INTO public.chat_v2_messages (room_id, seat_id, seq, body, created_at)
  VALUES ($1, $2, $3, $4, now())`;
const attempt = `INSERT INTO public.chat_v2_password_attempts (room_id, source_hash, failed_at) VALUES ($1, $2, now())`;

async function checkConstraintBatch(offset) {
  const batchSize = 10;
  const rollback = new Error('fixture rollback');
  let total;
  await assert.rejects(withChatV2Transaction(config, async query => {
    const sampleHash = 'fixture-hash';
    const { rows: [{ id: first }] } = await query(room, ['同名', sampleHash, '1 minute']);
    const { rows: [{ id: second }] } = await query(room, ['同名', sampleHash, '60 minutes']);
    assert.match(first, /^\d+$/);
    assert.equal((await readChatV2RoomTiming(query, first)).open, true);
    const { rows: [{ id: firstSeat }] } = await query(seat, [first, 1, randomBytes(32), 1]);
    const token = randomBytes(32);
    await query(seat, [first, 5, token, 1]);
    await query(message, [first, firstSeat, 1, '💬'.repeat(2000)]);
    await query(attempt, [first, randomBytes(32)]);

    const rejected = [
      ['guard singleton', '23514', 'INSERT INTO public.chat_v2_guard VALUES (2)'],
      ['duplicate guard', '23505', 'INSERT INTO public.chat_v2_guard VALUES (1)'],
      ['null name', '23502', room, [null, sampleHash, '1 minute']],
      ['empty name', '23514', room, ['', sampleHash, '1 minute']],
      ['51 code point name', '23514', room, ['💬'.repeat(51), sampleHash, '1 minute']],
      ['empty hash', '23514', room, ['Room', '', '1 minute']],
      ...['0 minutes', '61 minutes', '1.5 minutes'].map(duration => [duration, '23514', room, ['Room', sampleHash, duration]]),
      ['negative sequence counter', '23514', 'UPDATE public.chat_v2_rooms SET next_message_seq = -1 WHERE id = $1', [first]],
      ['unpaired end time', '23514', 'UPDATE public.chat_v2_rooms SET ended_at = now() WHERE id = $1', [first]],
      ['unpaired end reason', '23514', "UPDATE public.chat_v2_rooms SET end_reason = 'admin' WHERE id = $1", [first]],
      ['invalid end reason', '23514', "UPDATE public.chat_v2_rooms SET ended_at = now(), end_reason = 'other' WHERE id = $1", [first]],
      ['seat zero', '23514', seat, [first, 0, randomBytes(32), 1]],
      ['sixth slot', '23514', seat, [first, 6, randomBytes(32), 1]],
      ['invalid generation', '23514', seat, [first, 2, randomBytes(32), 0]],
      ['duplicate token', '23505', seat, [second, 5, token, 1]],
      ['short token hash', '23514', seat, [first, 2, randomBytes(31), 1]],
      ['duplicate active slot', '23505', seat, [first, 1, randomBytes(32), 1]],
      ['orphan seat', '23503', seat, ['-1', 1, randomBytes(32), 1]],
      ['cross-room message', '23503', message, [second, firstSeat, 1, 'Text']],
      ['duplicate message sequence', '23505', message, [first, firstSeat, 1, 'Text']],
      ['zero message sequence', '23514', message, [first, firstSeat, 0, 'Text']],
      ['empty message', '23514', message, [first, firstSeat, 2, '']],
      ['2001 code point message', '23514', message, [first, firstSeat, 2, '💬'.repeat(2001)]],
      ['short source hash', '23514', attempt, [first, randomBytes(31)]],
      ['orphan attempt', '23503', attempt, ['-1', randomBytes(32)]],
      ['delete referenced room', '23001', 'DELETE FROM public.chat_v2_rooms WHERE id = $1', [first]],
      ['delete referenced seat', '23001', 'DELETE FROM public.chat_v2_seats WHERE id = $1', [firstSeat]],
    ];
    total = rejected.length;
    for (const [label, code, sql, values] of rejected.slice(offset, offset + batchSize)) {
      await query('SAVEPOINT invalid_row');
      await assert.rejects(query(sql, values), error => {
        assert.equal(error.code, code, `${label}: ${error.code ?? 'no SQLSTATE'}`);
        return true;
      }, label);
      await query('ROLLBACK TO SAVEPOINT invalid_row; RELEASE SAVEPOINT invalid_row');
      console.log(`PASS rejection ${code}: ${label}`);
    }
    if (offset + batchSize < total) throw rollback;
    await query(room, ['💬'.repeat(50), sampleHash, '1 minute']);
    await query('UPDATE public.chat_v2_seats SET released_at = now() WHERE id = $1', [firstSeat]);
    await query(seat, [first, 1, randomBytes(32), 1]);
    await query("UPDATE public.chat_v2_rooms SET ended_at = now(), end_reason = 'admin' WHERE id = $1", [first]);
    assert.equal((await readChatV2RoomTiming(query, first)).open, false);

    // now() stays at transaction start. Store an expiry already past the live DB clock.
    const expired = await query(`INSERT INTO public.chat_v2_rooms (name, password_hash, created_at, ends_at)
      SELECT $1, $2, now() - interval '2 minutes', now() - interval '1 minute' RETURNING id`, ['期限切れ', sampleHash]);
    assert.equal((await readChatV2RoomTiming(query, expired.rows[0].id)).open, false);
    throw rollback;
  }), error => {
    if (error !== rollback) throw error;
    return true;
  });
  return offset + batchSize < total ? offset + batchSize : null;
}

async function checkConstraints() {
  // Remote round trips across all savepoints would exceed one production transaction deadline.
  let offset = 0;
  do { offset = await checkConstraintBatch(offset); } while (offset !== null);
  console.log('PASS active-slot reuse, explicit end, and logical expiry');

  const pool = config.databasePool();
  const counts = await pool.query(`SELECT (SELECT count(*)::int FROM public.chat_v2_guard) AS guard,
    (SELECT count(*)::int FROM public.chat_v2_rooms) AS rooms, (SELECT count(*)::int FROM public.chat_v2_seats) AS seats,
    (SELECT count(*)::int FROM public.chat_v2_messages) AS messages,
    (SELECT count(*)::int FROM public.chat_v2_password_attempts) AS attempts`);
  assert.deepEqual(counts.rows, [{ guard: 1, rooms: 0, seats: 0, messages: 0, attempts: 0 }]);
  console.log('PASS rollback: guard retained, all fixture tables empty');
}

async function checkTimeouts() {
  const model = operation => withChatV2Transaction(config, operation);
  await model(async query => {
    const { rows } = await query(`SELECT current_setting('lock_timeout') AS lock,
      current_setting('statement_timeout') AS statement, current_setting('transaction_isolation') AS isolation`);
    assert.deepEqual(rows, [{ lock: '2s', statement: '3s', isolation: 'read committed' }]);
  });
  await assert.rejects(model(query => query('SELECT pg_sleep(4)')), { code: '57014' });
  const lockOwner = createChatV2Config(env);
  try {
    await withChatV2Transaction(lockOwner, async query => {
      await query('SELECT id FROM public.chat_v2_guard WHERE id = 1 FOR UPDATE');
      await assert.rejects(model(competing => competing('SELECT id FROM public.chat_v2_guard WHERE id = 1 FOR UPDATE')), { code: '55P03' });
    });
  } finally {
    await lockOwner.stop();
  }
  const pool = config.databasePool();
  const previous = await pool.query('SELECT pg_backend_pid() AS pid');
  const started = performance.now();
  await assert.rejects(model(() => sleep(9000)), { code: 'DB_UNAVAILABLE' });
  const elapsed = Math.round(performance.now() - started);
  assert.ok(elapsed >= 7500 && elapsed < 9500, `Transaction limit: ${elapsed} ms`);
  const recovered = await model(query => query('SELECT pg_backend_pid() AS pid'));
  assert.notEqual(recovered.rows[0].pid, previous.rows[0].pid);
  assert.equal(pool.waitingCount, 0);
  console.log(`PASS lock timeout, statement timeout, and total deadline (${elapsed} ms), client replacement and recovery`);
}

async function main() {
  try {
    assert.throws(() => createChatV2Config({ ...env, CHAT_V2_ENABLED: 'false' }).databasePool(), /disabled/);
    assert.throws(() => createChatV2Config({ ...env, CHAT_V2_DATABASE_URL: 'postgres://u:p@127.0.0.1/chat_development' })
      .databasePool(), /isolated/);
    assert.throws(() => createChatV2Config({ ...env, CHAT_V2_SOURCE_KEY: 'invalid' }).sourceKey(), /64 hex/);
    assert.equal(config.sourceKey().length, 32);
    const host = process.env.CHAT_V2_TEST_HOST;
    const url = new URL(env.CHAT_V2_DATABASE_URL ?? 'postgres://invalid/');
    assert.ok(host && url.hostname === host && !host.includes('-pooler') && url.pathname === `/${database}`,
      'Set CHAT_V2_TEST_HOST and CHAT_V2_DATABASE_URL to the verified direct endpoint of the isolated database');
    await checkClient(host);
    await checkCatalog();
    await checkConstraints();
    await checkTimeouts();
    console.log('Chat V2 database checks passed');
  } finally {
    await config.stop();
  }
}

main().catch(error => {
  // Connection errors may contain endpoint or role details. Never print the connection string.
  if (error instanceof assert.AssertionError) console.error(error.message);
  else console.error('Chat V2 database check failed', { code: error.code, constraint: error.constraint });
  process.exitCode = 1;
});
