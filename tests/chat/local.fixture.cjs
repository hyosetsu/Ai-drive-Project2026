'use strict';

// Test-only faults on the real pg connection. The app exposes no route for them.
const { pool } = require('../../dist/db.js');
const model = require('../../dist/src/apps/chat/chatModel.js');
const { ChatModelError } = require('../../dist/src/apps/chat/chatDb.js');
const connect = pool.connect.bind(pool);
const readRoomChanges = model.readRoomChanges;
const acquireSeat = model.acquireSeat;
let fault;
let offline = false;
let syncs = 0;
let renewals = 0;

model.acquireSeat = async (...args) => {
  if (offline) throw new ChatModelError('ROOM_UNAVAILABLE', new Error('private fixture diagnostic'));
  return acquireSeat(...args);
};

model.readRoomChanges = async (subscriptions, renew) => {
  syncs++;
  if (renew) renewals++;
  if (offline) throw new Error('private fixture diagnostic');
  return readRoomChanges(subscriptions, renew);
};

pool.connect = callback => {
  if (callback) return connect(callback);
  return connect().then(client => {
    let loseCommit = false;
    return new Proxy(client, {
      get(target, key) {
        if (key === 'query') {
          return async (sql, params) => {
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
            const result = await target.query(sql, params);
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
  else if (command !== 'stats') fault = command;
  process.send({ syncs, renewals });
});

require('../../dist/index.js');
