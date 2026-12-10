import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { posted, rows, status, submit, until, withLocalChat, type ChatTab, type LocalChat } from './local.harness';

// Observe the real browser client and selectively hold or drop a received Socket.IO acknowledgement.
const inspectSocket = `(() => {
  const test = window.chatTest = { generation: null, lastBatch: null };
  let io;
  Object.defineProperty(window, 'io', {
    configurable: true,
    get: () => io,
    set: original => {
      test.nativeIo = original;
      io = (...args) => {
        const socket = test.socket = original(...args);
        const events = new Map();
        const packet = socket.packet.bind(socket);
        socket.packet = value => {
          if (value.type === 2 && value.id !== undefined) events.set(value.id, value.data[0]);
          return packet(value);
        };
        const onAck = socket.onack.bind(socket);
        socket.onack = value => {
          const event = events.get(value.id);
          events.delete(value.id);
          if (event === 'chat:join' && value.data[0]?.success) test.generation = value.data[0].data.generation;
          if (event && event === test.drop) {
            test.drop = null;
            return;
          }
          if (event && event === test.hold) {
            test.hold = null;
            test.held = value.data[0].data;
            test.release = () => onAck(value);
            return;
          }
          onAck(value);
        };
        const onevent = socket.onevent.bind(socket);
        socket.onevent = value => {
          if (value.data[0] === 'chat:messages') test.lastBatch = value.data[1];
          onevent(value);
        };
        test.deliver = batch => socket.listeners('chat:messages')[0](batch, () => {});
        return socket;
      };
    },
  });
})();`;

const generation = (tab: ChatTab) => tab.evaluate<string>('chatTest.generation');
const ready = (tab: ChatTab) => until('tab READY', async () => (await status(tab)) === '入室済み', 25000);
const full = (tab: ChatTab) => until('room full', async () => /満席/.test(await status(tab)), 25000);
const cleared = (tab: ChatTab) => tab.evaluate<boolean>(
  "document.querySelector('#send-button').disabled && document.querySelector('#messages').children.length === 0 && document.querySelector('#chat-empty').hidden",
);
const click = (tab: ChatTab, id: string) => tab.evaluate(`document.querySelector('#${id}').click(), true`);
const leave = async (tab: ChatTab) => {
  await click(tab, 'leave-button');
  await until('left chat', async () => (await status(tab)) === '退室しました');
};
const reconnect = (tab: ChatTab) => tab.evaluate('chatTest.socket.io.engine.close(), true');
const pauseReconnect = (tab: ChatTab) => tab.evaluate('chatTest.socket.io.reconnection(false), chatTest.socket.io.engine.close(), true');
const resumeReconnect = (tab: ChatTab) => tab.evaluate('chatTest.socket.io.reconnection(true), chatTest.socket.connect(), true');

async function openRaw(tab: ChatTab): Promise<void> {
  await tab.evaluate(`new Promise((resolve, reject) => {
    const socket = window.rawChat = chatTest.nativeIo('/chat', {
      transports: ['websocket'], forceNew: true, reconnection: false
    });
    window.rawBatches = 0;
    socket.on('chat:messages', () => window.rawBatches++);
    socket.once('connect', () => resolve(true));
    socket.once('connect_error', reject);
  })`);
}

function ask(tab: ChatTab, event: string, payload: object, raw = false) {
  return tab.evaluate<{ success: boolean; data?: { generation: string }; error?: { code: string } }>(
    `new Promise((resolve, reject) => ${raw ? 'rawChat' : 'chatTest.socket'}.timeout(15000)
      .emit(${JSON.stringify(event)}, ${JSON.stringify(payload)}, (error, ack) => error ? reject(error) : resolve(ack)))`,
  );
}

async function capacity(chat: LocalChat) {
  const { open, seats, marker, origin, observer, command } = chat;
  const base = await Promise.all(Array.from({ length: 4 }, () => open('/chat', inspectSocket)));
  await Promise.all(base.map(ready));
  assert.equal(await seats(), 4);
  const contenders = await Promise.all([open('/chat', inspectSocket), open('/chat', inspectSocket)]);
  const decisions = await Promise.all(contenders.map(tab => until('last-seat result', async () => {
    const value = await status(tab);
    return value === '入室済み' || /満席/.test(value) ? value : '';
  }, 25000)));
  assert.equal(decisions.filter(value => value === '入室済み').length, 1);
  const accepted = contenders[decisions.indexOf('入室済み')];
  const refused = contenders.find(tab => tab !== accepted)!;
  assert.equal(await seats(), 5);
  assert.equal(await cleared(refused), true);
  assert.equal(await refused.evaluate("!document.querySelector('#rejoin-button').hidden"), true);
  const same = await ask(accepted, 'chat:join', {});
  assert.equal(same.data?.generation, await generation(accepted));
  assert.equal(await seats(), 5);

  await openRaw(refused);
  assert.equal((await ask(refused, 'chat:join', {}, true)).error?.code, 'ROOM_FULL');
  const old = randomUUID();
  assert.equal((await ask(refused, 'chat:history', { generation: old }, true)).error?.code, 'NOT_JOINED');
  assert.equal((await ask(refused, 'chat:send', { generation: old, userName: marker, comment: 'full' }, true)).error?.code, 'NOT_JOINED');
  assert.equal((await fetch(origin + '/api/chat/history')).status, 404);

  // The sixth browser stays unjoined while the five admitted seats renew without any posts.
  const before = await command('stats');
  const firstExpiry = (await observer.query('SELECT max(expires_at) AS expiry FROM public.chat_seats')).rows[0].expiry as Date;
  await sleep(41000);
  const expiry = (await observer.query('SELECT min(expires_at) AS expiry FROM public.chat_seats')).rows[0].expiry as Date;
  assert.ok(expiry.getTime() - firstExpiry.getTime() >= 29000);
  assert.ok((await command('stats')).renewals - before.renewals >= 4);
  assert.equal(await seats(), 5);
  assert.equal(await refused.evaluate('window.rawBatches'), 0);
  await refused.evaluate('rawChat.disconnect(), true');
  console.log('Six Chrome tabs: last-seat race has one winner; full tab cannot read or write; five leases survive >40s idle');

  const [lead, peer, displaced, vacating] = base;
  await leave(vacating);
  assert.equal(await seats(), 4);
  await click(refused, 'rejoin-button');
  await ready(refused);
  assert.equal(await seats(), 5);

  await pauseReconnect(displaced);
  await until('transport released old seat', async () => (await seats()) === 4);
  assert.equal(await cleared(displaced), true);
  await click(vacating, 'rejoin-button');
  await ready(vacating);
  await resumeReconnect(displaced);
  await full(displaced);
  assert.equal(await cleared(displaced), true);
  for (const tab of [vacating, accepted, refused]) await leave(tab);
  assert.equal(await seats(), 2);
  console.log('Voluntary leave frees one seat; disconnected member loses old seat and can be refused on re-entry');
  return { lead, peer, idle: refused };
}

async function history(chat: LocalChat, lead: ChatTab, peer: ChatTab): Promise<void> {
  const { marker, seats, contents, observer } = chat;
  const previousGeneration = await generation(lead);
  await pauseReconnect(lead);
  await until('history tab seat vacated', async () => (await seats()) === 1);
  await observer.query('BEGIN');
  try {
    await observer.query("SELECT 1 FROM public.chat_rooms WHERE room_id = 'general' FOR UPDATE");
    await observer.query(
      `INSERT INTO public.chat_messages (room_id, room_seq, user_name, comment, created_at)
       SELECT 'general', n, $1, 'history fixture ' || n, clock_timestamp() FROM generate_series(1, 24) AS fixture(n)`,
      [marker],
    );
    await observer.query("UPDATE public.chat_rooms SET last_message_seq = 24 WHERE room_id = 'general'");
    await observer.query('COMMIT');
  } catch (error) {
    await observer.query('ROLLBACK');
    throw error;
  }
  await submit(peer, marker, 'posted while disconnected');
  await until('offline-period post committed', async () => (await posted(peer)) === '保存しました');

  await lead.evaluate("chatTest.hold = 'chat:history', true");
  await resumeReconnect(lead);
  const snapshot = await until('history acknowledgement held', () => lead.evaluate<{ watermark: string; messages: { id: string }[] }>('chatTest.held'));
  assert.equal(snapshot.watermark, '25');
  assert.equal(snapshot.messages.length, 20);
  assert.notEqual(await generation(lead), previousGeneration);
  assert.equal(await cleared(lead), true);

  await sleep(1050);
  await submit(peer, marker, 'posted while the history ack was held');
  await until('new batch arrived during history', () => lead.evaluate<boolean>("chatTest.lastBatch?.toSeq === '26'"));
  await lead.evaluate(`(() => {
    const batch = chatTest.lastBatch;
    const overlap = chatTest.held.messages.at(-1);
    chatTest.deliver({ ...batch, batchId: 'overlap-fixture', fromSeq: overlap.seq, messages: [overlap, ...batch.messages] });
    chatTest.release();
  })()`);
  await ready(lead);
  assert.deepEqual((await rows(lead)).map(row => row.id), (await contents()).slice(-21).map(row => row.id));

  await lead.evaluate(`(() => {
    const batch = chatTest.lastBatch;
    const ghost = { ...batch.messages[0], id: '999999999', seq: '27' };
    chatTest.deliver({ ...batch, generation: ${JSON.stringify(previousGeneration)}, fromSeq: '27', toSeq: '27', messages: [ghost] });
  })()`);
  assert.equal((await rows(lead)).some(row => row.id === '999999999'), false);
  console.log('Re-entry restores latest 20; held history and an overlapping batch merge once; stale generation is ignored');

  for (let i = 0; i < 5; i++) {
    const before = await generation(lead);
    await reconnect(lead);
    await until('new reconnect generation', async () => (await generation(lead)) !== before);
    await ready(lead);
    assert.equal((await rows(lead)).length, 20);
  }
  assert.equal(await lead.evaluate("chatTest.socket.listeners('chat:messages').length"), 1);
  await submit(peer, marker, 'after five reconnects');
  await until('delivery after five reconnects', async () => (await rows(lead)).some(row => row.text === 'after five reconnects'));
  assert.equal((await rows(lead)).filter(row => row.text === 'after five reconnects').length, 1);

  await lead.evaluate(`(() => {
    const batch = chatTest.lastBatch;
    const ghost = { ...batch.messages[0], id: '999999999', seq: '29' };
    chatTest.deliver({ ...batch, fromSeq: '29', toSeq: '29', messages: [ghost] });
  })()`);
  await until('sequence gap forces re-entry', async () => /新着が欠けています/.test(await status(lead)));
  assert.equal(await cleared(lead), true);
  await until('gapped seat released', async () => (await seats()) === 1);
  await click(lead, 'rejoin-button');
  await ready(lead);
  console.log('Five real transport reconnects retain one listener; a sequence gap clears history and requires re-entry');
}

async function failures(chat: LocalChat, lead: ChatTab, peer: ChatTab, idle: ChatTab): Promise<void> {
  const { origin, marker, seats, contents, command, log } = chat;
  await openRaw(idle);
  assert.equal((await ask(idle, 'chat:join', {}, true)).success, true);
  assert.equal(await seats(), 3);

  await lead.evaluate("chatTest.drop = 'chat:send', true");
  const unknown = 'send acknowledgement dropped';
  await submit(lead, marker, unknown);
  await until('lost send acknowledgement', async () => (await posted(lead))?.includes('保存結果を確認できません'), 18000);
  assert.equal(await lead.evaluate("document.querySelector('#comment').value"), unknown);
  assert.equal((await contents()).filter(row => row.comment === unknown).length, 1);

  await lead.evaluate("chatTest.drop = 'chat:history', true");
  await reconnect(lead);
  await until('lost history acknowledgement', async () => /履歴を読み込めません/.test(await status(lead)), 20000);
  assert.equal(await cleared(lead), true);
  await until('history request/reply timeouts released both seats', async () => (await seats()) === 1);
  assert.equal(await idle.evaluate('!rawChat.connected'), true);
  await command('reject-history');
  await click(lead, 'rejoin-button');
  await until('failed history query', async () => /履歴を読み込めません/.test(await status(lead)));
  assert.equal(await cleared(lead), true);
  await until('failed history released seat', async () => (await seats()) === 1);
  await click(lead, 'rejoin-button');
  await ready(lead);
  console.log('Lost send/history acknowledgements and a real history query failure preserve draft or revoke seats as appropriate');

  await openRaw(idle);
  const raw = await ask(idle, 'chat:join', {}, true);
  assert.equal(raw.success, true);
  const gen = raw.data!.generation;
  assert.equal((await ask(idle, 'chat:history', { generation: gen }, true)).success, true);
  const prior = (await contents()).length;
  assert.equal((await ask(idle, 'chat:send', { generation: gen, userName: marker, comment: '\u0000' }, true)).error?.code, 'VALIDATION_ERROR');
  await idle.evaluate(`rawChat.emit('chat:send', { generation: ${JSON.stringify(gen)}, userName: ${JSON.stringify(marker)}, comment: '🌱'.repeat(4300) }, () => {}), true`);
  await until('oversized frame disconnected', () => idle.evaluate<boolean>('!rawChat.connected'));
  await until('oversized sender seat released', async () => (await seats()) === 2);
  assert.equal((await contents()).length, prior);

  await command('offline');
  await Promise.all([lead, peer].map(tab => until('outage revokes existing seat', async () => /チャットに接続できません/.test(await status(tab)))));
  await until('outage cleared seats', async () => (await seats()) === 0);
  assert.equal(await cleared(lead), true);
  assert.equal(await cleared(peer), true);
  assert.equal((await fetch(origin + '/')).status, 200);
  assert.equal((await fetch(origin + '/api/db-check')).status, 200);
  await click(lead, 'rejoin-button');
  await until('outage blocks new join', async () => /チャットに接続できません/.test(await status(lead)));
  assert.equal(await seats(), 0);
  assert.doesNotMatch(log(), /private fixture diagnostic/);

  await command('online');
  await command('lose-seat-commit');
  await click(lead, 'rejoin-button');
  await until('unknown seat commit blocks join', async () => /チャットに接続できません/.test(await status(lead)));
  assert.equal(await seats(), 0);
  await click(lead, 'rejoin-button');
  await ready(lead);
  assert.equal(await seats(), 1);
  await leave(lead);
  assert.equal(await seats(), 0);
  await sleep(300);
  const stopped = await command('stats');
  await sleep(5500);
  assert.deepEqual(await command('stats'), stopped);
  console.log('Oversized frame, DB outage and unknown seat COMMIT fail closed; recovery succeeds and final leave stops sync');
}

withLocalChat(async chat => {
  const { lead, peer, idle } = await capacity(chat);
  await history(chat, lead, peer);
  await failures(chat, lead, peer, idle);
}).catch((error: unknown) => {
  const failure = error instanceof Error ? error.message : '';
  const source = error instanceof Error ? error.stack?.split('\n').find(line => /recovery\.check\.ts:\d+/.test(line))?.trim() : undefined;
  const safeMessage = error instanceof assert.AssertionError || /^(Timed out:|Browser evaluation failed:|CDP |fetch failed)/.test(failure);
  console.error(safeMessage ? failure : 'Chat recovery check failed', source ?? '');
  process.exitCode = 1;
});
