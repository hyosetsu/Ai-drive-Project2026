import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { getInitialHistory, readRoomChanges, releaseSeat, saveMessage } from '../../src/apps/chat/chatModel';
import type { Seat } from '../../src/apps/chat/chatTypes';
import { posted, rows, status, submit, until, withLocalChat, type ChatTab, type LocalChat, type LocalServer } from './local.harness';

const observeAcks = `(() => {
  const test = window.batchTest = { received: [], drop: 0, mismatch: false };
  let io;
  Object.defineProperty(window, 'io', {
    configurable: true, get: () => io,
    set: original => {
      io = (...args) => {
        const socket = original(...args);
        const onevent = socket.onevent.bind(socket);
        const packet = socket.packet.bind(socket);
        const ids = new Set();
        socket.onevent = value => {
          if (value.data[0] === 'chat:messages') {
            test.received.push(value.data[1]);
            ids.add(value.id);
          }
          onevent(value);
        };
        socket.packet = value => {
          if (value.type === 3 && ids.delete(value.id)) {
            if (test.drop > 0) { test.drop--; return; }
            if (test.mismatch) value.data[0].data.toSeq = '0';
          }
          return packet(value);
        };
        return socket;
      };
    },
  });
})();`;

const ready = (tab: ChatTab) => until('admitted', async () => (await status(tab)) === '入室済み', 25000);
const refused = (tab: ChatTab) => until('full', async () => /満席/.test(await status(tab)), 25000);
const click = (tab: ChatTab, id: string) => tab.evaluate(`document.querySelector('#${id}').click(), true`);
const retry = (tab: ChatTab) => click(tab, 'rejoin-button');
async function leave(tab: ChatTab): Promise<void> {
  await click(tab, 'leave-button');
  await until('left', async () => (await status(tab)) === '退室しました');
}
async function submitCommitted(tab: ChatTab, marker: string, comment: string): Promise<void> {
  await submit(tab, marker, comment);
  await until('saved', async () => (await posted(tab)) === '保存しました');
}
const shown = (tab: ChatTab, comment: string) => until('other process displayed post', async () =>
  (await rows(tab)).some(row => row.text === comment));
const instance = (server: LocalServer) => /chat connected \{ instanceId: '([a-f0-9-]{36})'/.exec(server.log())?.[1];

async function messages(chat: LocalChat, a: ChatTab, b: ChatTab): Promise<void> {
  const [serverA, serverB] = chat.servers;
  const { marker, observer, contents, seats } = chat;
  const timings = [];
  for (const [from, to, label] of [[a, b, 'A-to-B'], [b, a, 'B-to-A']] as const) {
    const started = performance.now();
    await submitCommitted(from, marker, label);
    await shown(to, label);
    const ms = Math.round(performance.now() - started);
    assert.ok(ms <= 10000, `Cross-instance delivery exceeded target: ${ms} ms`);
    const stored = (await contents()).find(row => row.comment === label)!;
    const expected = { id: stored.id, date: stored.createdAt.toISOString(), text: stored.comment, name: marker };
    for (const tab of [a, b]) assert.deepEqual((await rows(tab)).filter(row => row.text === label), [expected]);
    timings.push({ label, id: stored.id, seq: stored.seq, ms });
  }
  console.log('delivery', JSON.stringify(timings));

  // Pause only B's difference SELECT, leaving its scheduled authorization and renewal active.
  await serverB.command('hold-differences');
  const before = (await serverB.command('stats')).renewals;
  await observer.query('BEGIN');
  try {
    await observer.query("SELECT 1 FROM public.chat_rooms WHERE room_id = 'general' FOR UPDATE");
    await observer.query(
      `WITH stamp AS (SELECT clock_timestamp() AS time)
       INSERT INTO public.chat_messages (room_id, room_seq, user_name, comment, created_at)
       SELECT 'general', n, $1, 'difference fixture ' || n, time
       FROM generate_series(3, 27) AS fixture(n) CROSS JOIN stamp ORDER BY n DESC`, [marker],
    );
    await observer.query("UPDATE public.chat_rooms SET last_message_seq = 27 WHERE room_id = 'general'");
    await observer.query('COMMIT');
  } catch (error) {
    await observer.query('ROLLBACK');
    throw error;
  }
  await until('B renewed while differences held', async () => (await serverB.command('stats')).renewals > before);
  await until('A continued catching up', async () => (await rows(a)).length === 27);
  assert.equal((await rows(b)).length, 2);
  await b.evaluate('batchTest.received = [], batchTest.drop = 1, true');
  await serverB.command('resume-differences');
  await until('first 20 rows in paused receiver', async () => (await rows(b)).length === 22);
  assert.equal(await b.evaluate('batchTest.received.length'), 1);
  await until('remaining five after the ack for retry', async () => (await rows(b)).length === 27);
  const received = await b.evaluate<Array<{ batchId: string; fromSeq: string; toSeq: string; messages: { seq: string }[] }>>('batchTest.received');
  assert.deepEqual(received.map(batch => [batch.fromSeq, batch.toSeq]), [['3', '22'], ['3', '22'], ['23', '27']]);
  assert.deepEqual(received[0], received[1]);
  const all = await contents();
  assert.ok(BigInt(all[2].id) > BigInt(all[26].id), 'Fixture has reverse identity order');
  assert.equal(new Set((await rows(b)).map(row => row.id)).size, 27);
  assert.deepEqual(await rows(a), await rows(b));
  console.log('difference', JSON.stringify({ from: 3, to: 27, batches: [20, 5], identicalRetry: true, displayRows: 27 }));

  await b.evaluate('batchTest.received = [], batchTest.mismatch = true, true');
  await submitCommitted(a, marker, 'mismatched receipt');
  await until('repeated invalid acknowledgement disconnects', async () => /新着の受信を確認できません/.test(await status(b)));
  const mismatched = await b.evaluate<Array<{ batchId: string }>>('batchTest.received');
  assert.equal(mismatched.length, 2);
  assert.deepEqual(mismatched[0], mismatched[1]);
  assert.equal((await contents()).filter(row => row.comment === 'mismatched receipt').length, 1);
  await until('seat released after acknowledgement mismatch', async () => (await seats()) === 1);
  await b.evaluate('batchTest.mismatch = false, true');
  await retry(b);
  await ready(b);

  const expired = await observer.query(
    `UPDATE public.chat_seats SET acquired_at = clock_timestamp() - interval '31 seconds',
     expires_at = clock_timestamp() - interval '1 second' WHERE instance_id = $1`, [instance(serverB)],
  );
  assert.equal(expired.rowCount, 1);
  await until('B reports lease expiry', async () => /有効期限/.test(await status(b)));
  await until('B logs lease expiry', async () => /chat lease expired/.test(serverB.log()));
  assert.equal(await status(a), '入室済み');
  await retry(b);
  await ready(b);
  console.log('Lease expiry logged on B while A remains admitted');

  // Exercise each process independently. A's link fault reaches the pg query boundary.
  await serverB.command('offline');
  await until('B fails closed', async () => /チャットに接続できません/.test(await status(b)));
  assert.equal(await status(a), '入室済み');
  await serverB.command('online');
  await retry(b);
  await ready(b);
  await serverA.command('db-link-down');
  await until('A fails closed', async () => /チャットに接続できません/.test(await status(a)));
  await retry(a);
  await until('new A join refused while link down', async () => /チャットに接続できません/.test(await status(a)));
  assert.equal(await status(b), '入室済み');
  assert.equal((await fetch(serverA.origin + '/')).status, 200);
  assert.doesNotMatch(serverA.log() + serverB.log(), /private fixture diagnostic/);
  await serverA.command('db-link-up');
  await retry(a);
  await ready(a);
  await until('old A lease expires without local fallback', async () => (await seats()) === 2, 35000);
  console.log('Both processes fail closed independently; peer stays admitted; no fixture diagnostics exposed');
}

async function capacityAndCrash(chat: LocalChat, a: ChatTab, b: ChatTab): Promise<void> {
  const [serverA, serverB] = chat.servers;
  const { open, seats, observer, marker } = chat;
  const [extraA, extraB] = await Promise.all([open('/chat', undefined, serverA), open('/chat', undefined, serverB)]);
  await Promise.all([extraA, extraB].map(ready));
  assert.equal(await seats(), 4);
  const [candidateA, candidateB] = await Promise.all([open('/chat', undefined, serverA), open('/chat', undefined, serverB)]);
  const outcome = await Promise.all([candidateA, candidateB].map(tab => until('one shared seat', async () => {
    const state = await status(tab);
    return state === '入室済み' || /満席/.test(state) ? state : '';
  }, 25000)));
  assert.equal(outcome.filter(state => state === '入室済み').length, 1);
  assert.equal(await seats(), 5);
  if (outcome[1] === '入室済み') {
    await leave(candidateB);
    await retry(candidateA);
    await ready(candidateA);
    await retry(candidateB);
  }
  const active = () => observer.query<{ instanceId: string; count: number }>(
    `SELECT instance_id AS "instanceId", count(*)::int AS count
     FROM public.chat_seats WHERE expires_at > clock_timestamp() GROUP BY instance_id`,
  ).then(result => Object.fromEntries(result.rows.map(row => [row.instanceId, row.count])));
  const idA = instance(serverA)!;
  const idB = instance(serverB)!;
  assert.deepEqual(await active(), { [idA]: 3, [idB]: 2 });
  const deniedA = await open('/chat', undefined, serverA);
  await Promise.all([refused(deniedA), refused(candidateB)]);
  for (const tab of [deniedA, candidateB]) {
    assert.deepEqual(await rows(tab), []);
    assert.equal(await tab.evaluate("document.querySelector('#send-button').disabled"), true);
  }
  await leave(candidateA);
  await retry(candidateB);
  await ready(candidateB);
  assert.deepEqual(await active(), { [idA]: 2, [idB]: 3 });
  assert.equal(await seats(), 5);
  console.log('Shared cap: 2+2 last-seat race has one winner; 3+2 rejects either side; A leave lets B take one');

  const stale = (await observer.query<Seat>(
    `SELECT room_id AS "roomId", seat_no AS "seatNo", owner_token AS "ownerToken",
       instance_id AS "instanceId", socket_id AS "socketId" FROM public.chat_seats WHERE instance_id = $1 ORDER BY seat_no LIMIT 1`, [idA],
  )).rows[0];
  const crashAt = performance.now();
  await serverA.forceStop();
  assert.equal(await seats(), 5);
  assert.equal((await active())[idA], 2);
  const expiredEarly = await open('/chat', undefined, serverB);
  await refused(expiredEarly);
  await submitCommitted(b, marker, 'B continued after A process termination');
  await shown(extraB, 'B continued after A process termination');
  const waiting = performance.now();
  await until('terminated process leases expire on DB clock', async () => !(await active())[idA], 33000);
  const recoveredAt = performance.now();
  await retry(expiredEarly);
  await ready(expiredEarly);
  const replacement = await open('/chat', undefined, serverB);
  await ready(replacement);
  assert.deepEqual(await active(), { [idB]: 5 });
  const occupied = (await observer.query('SELECT 1 FROM public.chat_seats WHERE seat_no = $1 AND instance_id = $2', [stale.seatNo, idB])).rowCount;
  assert.equal(occupied, 1);
  const { pool } = await import('../../db');
  try {
    assert.equal(await releaseSeat(stale), false);
    await assert.rejects(saveMessage(stale, marker, 'stale owner'), { code: 'SEAT_EXPIRED' });
    await assert.rejects(getInitialHistory(stale), { code: 'SEAT_EXPIRED' });
    assert.deepEqual(await readRoomChanges([{ seat: stale, cursor: 0n }], true), { authorized: [], messages: [], watermark: '29' });
  } finally {
    await pool.end();
  }
  assert.deepEqual(await active(), { [idB]: 5 });
  console.log('crash', JSON.stringify({ killedPid: serverA.pid, survivingPid: serverB.pid, beforeExpiry: 5,
    remainingWaitMs: Math.round(recoveredAt - waiting), expiryObservedMsAfterKill: Math.round(recoveredAt - crashAt),
    afterRecovery: 5, staleOwnerRejected: true }));

  await observer.query('BEGIN');
  try {
    await observer.query("SELECT 1 FROM public.chat_rooms WHERE room_id = 'general' FOR UPDATE");
    await observer.query(
      `INSERT INTO public.chat_messages (room_id, room_seq, user_name, comment, created_at)
       SELECT 'general', n, $1, 'retention fixture ' || n, clock_timestamp()
       FROM generate_series(30, 234) AS fixture(n) ORDER BY n`, [marker],
    );
    await observer.query("UPDATE public.chat_rooms SET last_message_seq = 234 WHERE room_id = 'general'");
    await observer.query('COMMIT');
  } catch (error) {
    await observer.query('ROLLBACK');
    throw error;
  }
  await shown(b, 'retention fixture 234');
  await submitCommitted(b, marker, 'post after display limit');
  await shown(replacement, 'post after display limit');
  await shown(b, 'post after display limit');
  const all = await chat.contents();
  assert.equal(all.length, 235);
  assert.equal((await rows(b)).length, 200);
  assert.deepEqual((await rows(b)).map(row => row.id), all.slice(-200).map(row => row.id));
  console.log('Display limit: 235 DB rows retained, 200 displayed, next confirmed message continues the same cursor');

  await until('ready 5-seat renewal measured', async () => (await serverB.command('metrics')).samples?.some(sample => sample.seats === 5 && sample.renew && sample.commits === 1), 16000);
  for (const tab of [b, extraB, candidateB, expiredEarly, replacement]) await leave(tab);
  await until('all seats released', async () => (await seats()) === 0);
  await sleep(300);
  const idle = await serverB.command('stats');
  await sleep(5500);
  assert.deepEqual(await serverB.command('stats'), idle);
  console.log('Final leave: zero seats and no new sync transactions for >5 seconds');
}

withLocalChat(async chat => {
  const [serverA, serverB] = chat.servers;
  const [a, b] = await Promise.all([chat.open('/chat', undefined, serverA), chat.open('/chat', observeAcks, serverB)]);
  await Promise.all([a, b].map(ready));
  assert.notEqual(serverA.pid, serverB.pid);
  assert.ok(instance(serverA) && instance(serverB));
  assert.notEqual(instance(serverA), instance(serverB));
  console.log('processes', JSON.stringify(chat.servers.map(server => ({ origin: server.origin, pid: server.pid, instanceId: instance(server) }))));
  await messages(chat, a, b);
  const initialA = await serverA.command('metrics');
  await capacityAndCrash(chat, a, b);
  const actualB = await serverB.command('metrics');
  const completed = [...initialA.samples!, ...actualB.samples!].filter(sample => sample.commits === 1);
  assert.equal(initialA.standaloneRenewals, 0);
  assert.equal(actualB.standaloneRenewals, 0);
  assert.ok(completed.length > 0);
  for (const sample of completed) {
    assert.equal(sample.begins, 1);
    assert.equal(sample.locks, 1);
    assert.equal(sample.authorizations, 1);
    assert.equal(sample.updates, sample.renew ? 1 : 0);
    assert.ok(sample.differences <= 1);
  }
  assert.ok(completed.some(sample => sample.renew && sample.differences === 1));
  assert.ok(completed.some(sample => !sample.renew && sample.differences === 1));
  const sizes = [...new Set(completed.map(sample => sample.seats))].sort();
  assert.deepEqual(sizes, [1, 2, 3, 4, 5]);
  const renewalDelay = [...(serverA.log() + serverB.log()).matchAll(/chat lease renewal .*?"delayMs":(\d+)/g)].map(match => Number(match[1]));
  assert.ok(renewalDelay.length > 0);
  console.log('sync metrics', JSON.stringify({
    measuredTransactions: completed.length, localSeatSizes: sizes,
    maxPoolMs: Math.round(Math.max(...completed.map(sample => sample.poolMs))),
    maxLockQueryMs: Math.round(Math.max(...completed.map(sample => sample.lockMs))),
    maxSyncMs: Math.round(Math.max(...completed.map(sample => sample.elapsedMs))),
    maxRenewalDelayMs: Math.max(...renewalDelay), standaloneRenewals: initialA.standaloneRenewals + actualB.standaloneRenewals,
  }));
}, [33212, 33213]).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  const source = error instanceof Error ? error.stack?.split('\n').find(line => /multi\.check\.ts:\d+/.test(line))?.trim() : undefined;
  console.error(error instanceof assert.AssertionError || /^(Timed out:|Browser evaluation failed:|CDP )/.test(message) ? message : 'Multi-instance chat check failed', source ?? '');
  process.exitCode = 1;
});
