'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');
// Test-only faults on the real pg connection. The app exposes no route for them.
const { pool } = require('../../dist/db.js');
const model = require('../../dist/src/apps/chat/chatModel.js');
const { ChatModelError } = require('../../dist/src/apps/chat/chatDb.js');
const connect = pool.connect.bind(pool);
const readRoomChanges = model.readRoomChanges;
const acquireSeat = model.acquireSeat;
let fault;
let offline = false;
let holdDifferences = false;
let linkDown = false;
let syncs = 0;
let renewals = 0;
let standaloneRenewals = 0;
const trace = new AsyncLocalStorage();
const samples = [];

model.acquireSeat = async (...args) => {
  if (offline) throw new ChatModelError('ROOM_UNAVAILABLE', new Error('private fixture diagnostic'));
  return acquireSeat(...args);
};

model.readRoomChanges = async (subscriptions, renew) => {
  syncs++;
  if (renew) renewals++;
  if (offline) throw new Error('private fixture diagnostic');
  if (!subscriptions.some(subscription => subscription.member)) return readRoomChanges(subscriptions, renew);
  const started = performance.now();
  const sample = {
    seats: subscriptions.length, renew, begins: 0, commits: 0, locks: 0, authorizations: 0,
    updates: 0, differences: 0, poolMs: 0, lockMs: 0, elapsedMs: 0,
  };
  try {
    const requested = holdDifferences ? subscriptions.map(subscription => ({ ...subscription, cursor: undefined })) : subscriptions;
    return await trace.run(sample, () => readRoomChanges(requested, renew));
  } finally {
    sample.elapsedMs = performance.now() - started;
    samples.push(sample);
  }
};

pool.connect = callback => {
  if (callback) return connect(callback);
  const requestedAt = performance.now();
  const sample = trace.getStore();
  return connect().then(client => {
    if (sample) sample.poolMs = performance.now() - requestedAt;
    let loseCommit = false;
    return new Proxy(client, {
      get(target, key) {
        if (key === 'query') {
          return async (sql, params) => {
            if (linkDown && sql.includes('FROM public.chat_rooms') && sql.includes('FOR UPDATE')) {
              throw Object.assign(new Error('private fixture diagnostic'), { code: 'ECONNRESET' });
            }
            if (sql.includes('INSERT INTO public.chat_messages') && ['reject-insert', 'lose-commit'].includes(fault)) {
              if (fault === 'reject-insert') {
                fault = undefined;
                return target.query('SELECT 1 / 0');
              }
              loseCommit = true;
              fault = undefined;
            } else if (sql.includes('INSERT INTO public.chat_seats') && fault === 'lose-seat-commit') {
              loseCommit = true;
              fault = undefined;
            } else if (sql.includes('ORDER BY chat_messages.created_at') && fault === 'reject-history') {
              fault = undefined;
              return target.query('SELECT 1 / 0');
            }
            const started = performance.now();
            const result = await target.query(sql, params);
            const updatesSeats = sql.includes('UPDATE public.chat_seats');
            if (updatesSeats && !sample) standaloneRenewals++;
            if (sample) {
              if (sql.startsWith('BEGIN')) sample.begins++;
              if (sql === 'COMMIT') sample.commits++;
              if (sql.includes('FOR UPDATE')) {
                sample.locks++;
                sample.lockMs = performance.now() - started;
              }
              if (sql.includes('AS "remainingMs"')) sample.authorizations++;
              if (updatesSeats) sample.updates++;
              if (sql.includes('room_seq >')) sample.differences++;
            }
            if (sql === 'COMMIT' && loseCommit) throw new Error('Missing commit acknowledgement (test fixture)');
            return result;
          };
        }
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  });
};

process.on('message', command => {
  if (command === 'finish') {
    process.disconnect();
    process.emit('SIGTERM');
    return;
  }
  if (command === 'offline' || command === 'online') offline = command === 'offline';
  else if (command === 'hold-differences' || command === 'resume-differences') holdDifferences = command === 'hold-differences';
  else if (command === 'db-link-down' || command === 'db-link-up') linkDown = command === 'db-link-down';
  else if (command !== 'stats' && command !== 'metrics') fault = command;
  process.send(command === 'metrics' ? { syncs, renewals, samples, standaloneRenewals } : { syncs, renewals });
});

require('../../dist/index.js');
