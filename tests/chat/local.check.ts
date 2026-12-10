import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { posted, rows, status, submit, until, withLocalChat } from './local.harness';

withLocalChat(async ({ observer, marker, open, seats, contents, command, log }) => {
  const [a, b, probe] = await Promise.all([open('/chat'), open('/chat'), open('/')]);
  await Promise.all([a, b].map(tab => until('tab READY', async () => (await status(tab)) === '入室済み', 25000)));
  assert.equal(await seats(), 2);
  assert.deepEqual(await rows(a), []);
  assert.deepEqual(await rows(b), []);

  await until('probe document', () => probe.evaluate("document.readyState === 'complete' && location.pathname === '/'"));
  await probe.evaluate(`new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/socket.io/socket.io.js';
    script.onerror = reject;
    script.onload = () => {
      window.probe = io('/chat', { transports: ['websocket'] });
      window.broadcasts = 0;
      window.probe.on('chat:messages', () => window.broadcasts++);
      window.probe.once('connect', () => resolve(true));
      window.probe.once('connect_error', reject);
    };
    document.head.append(script);
  })`);
  const ask = (event: string, payload: object) => probe.evaluate<{ success: boolean; data?: { generation: string }; error?: { code: string } }>(
    `new Promise((resolve, reject) => window.probe.timeout(10000).emit(${JSON.stringify(event)}, ${JSON.stringify(payload)},
      (error, ack) => error ? reject(error) : resolve(ack)))`,
  );
  const generation = randomUUID();
  assert.equal((await ask('chat:history', { generation })).error?.code, 'NOT_JOINED');
  assert.equal((await ask('chat:send', { generation, userName: marker, comment: 'unjoined' })).error?.code, 'NOT_JOINED');
  await probe.evaluate("window.probe.emit('chat:join', {}), true");
  assert.equal((await ask('chat:join', { roomId: 'general' })).error?.code, 'INVALID_PAYLOAD');
  assert.equal(await seats(), 2);

  const first = '<img src=x onerror="window.chatXss = 1"> 🌱\n次の行';
  await submit(a, marker, `  ${first}  `);
  await until('A saved', async () => (await posted(a)) === '保存しました');
  await Promise.all([a, b].map(tab => until('first delivery', async () => (await rows(tab)).length === 1)));
  assert.equal(await probe.evaluate('window.broadcasts'), 0);
  const second = 'B からの投稿';
  await submit(b, marker, second);
  await until('B saved', async () => (await posted(b)) === '保存しました');
  await Promise.all([a, b].map(tab => until('second delivery', async () => (await rows(tab)).length === 2)));
  const stored = await contents();
  const expected = stored.map(message => ({ id: message.id, date: message.createdAt.toISOString(), text: message.comment, name: message.userName }));
  assert.deepEqual(stored.map(message => message.comment), [first, second]);
  assert.deepEqual(stored.map(message => message.seq), ['1', '2']);
  for (const tab of [a, b]) {
    assert.deepEqual(await rows(tab), expected);
    assert.equal(await tab.evaluate("document.querySelector('#messages img') === null && window.chatXss === undefined"), true);
  }
  assert.equal(await probe.evaluate('window.broadcasts'), 0);
  console.log('Two Chrome tabs: bidirectional delivery once per ID, matching DB timestamps, literal HTML and Unicode');

  const probeJoin = await ask('chat:join', {});
  assert.equal(probeJoin.success, true);
  const probeGeneration = probeJoin.data!.generation;
  assert.equal((await ask('chat:send', { generation: probeGeneration, userName: marker, comment: 'before history' })).error?.code, 'NOT_READY');
  assert.equal((await ask('chat:history', { generation: probeGeneration })).success, true);
  assert.equal((await ask('chat:send', { generation: probeGeneration, userName: 5, comment: 'wrong type' })).error?.code, 'INVALID_PAYLOAD');
  assert.equal((await ask('chat:send', { generation: probeGeneration, userName: marker, comment: '🌱'.repeat(1001) })).error?.code, 'VALIDATION_ERROR');
  await submit(a, marker, '   ');
  assert.match(await posted(a), /1〜1,000文字/);
  assert.equal((await ask('chat:leave', { generation: probeGeneration })).success, true);
  await probe.evaluate('window.probe.disconnect(), true');
  assert.deepEqual(await contents(), stored);
  console.log('Missing ack, unjoined, not ready, incorrect type, empty and oversized text: no saved rows');

  await command('reject-insert');
  await submit(a, marker, 'rollback fixture');
  await until('known save failure', async () => (await posted(a)) === '投稿を保存できませんでした');
  assert.deepEqual(await contents(), stored);
  assert.deepEqual(await rows(b), expected);

  await command('lose-commit');
  const unknown = 'commit acknowledgement fixture';
  await submit(b, marker, unknown);
  await until('unknown result', async () => (await posted(b))?.includes('保存結果を確認できません'));
  assert.equal(await b.evaluate("document.querySelector('#comment').value"), unknown);
  await Promise.all([a, b].map(tab => until('periodic delivery of committed row', async () => (await rows(tab)).length === 3)));
  assert.equal((await contents()).filter(message => message.comment === unknown).length, 1);
  assert.equal((await contents()).length, 3);
  await until('lease renewal', async () => (await command('stats')).renewals > 0);
  await until('renewal log with delay', async () => /chat lease renewal.*delayMs/.test(log()));
  console.log('Known rollback is not delivered; lost COMMIT ack is reported unknown and appears once via periodic sync');

  const probeSocketId = await probe.evaluate<string>(`new Promise(resolve => {
    window.probe.once('connect', () => resolve(window.probe.id));
    window.probe.connect();
  })`);
  assert.equal((await ask('chat:join', {})).success, true);
  const expired = await observer.query(
    `UPDATE public.chat_seats SET acquired_at = clock_timestamp() - interval '31 seconds',
     expires_at = clock_timestamp() - interval '1 second' WHERE room_id = 'general' AND socket_id = $1`,
    [probeSocketId],
  );
  assert.equal(expired.rowCount, 1);
  await until('expired socket disconnected', () => probe.evaluate<boolean>('!window.probe.connected'));
  await until('expiry log', async () => /chat lease expired/.test(log()));
  assert.equal(await seats(), 2);
  console.log('Expired lease detected, logged and disconnected while both valid seats stay joined');

  for (const tab of [a, b]) await tab.evaluate("document.querySelector('#leave-button').click(), true");
  await Promise.all([a, b].map(tab => until('left chat', async () => (await status(tab)) === '退室しました')));
  await until('no seats', async () => (await seats()) === 0);
  // Let any sync already in flight settle, then observe longer than one scheduled interval.
  await sleep(300);
  const idle = await command('stats');
  await sleep(5500);
  assert.deepEqual(await command('stats'), idle);
  console.log('Last participant left: zero seats and no new sync or renewal transactions');
}).catch((error: unknown) => {
  console.error(error instanceof assert.AssertionError ? error.message : 'Local chat check did not complete',
    error instanceof Error && error.message.startsWith('Timed out:') ? error.message : '');
  process.exitCode = 1;
});
