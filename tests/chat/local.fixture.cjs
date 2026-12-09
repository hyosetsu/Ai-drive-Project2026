'use strict';

// Test-only faults on the real pg connection. The app exposes no route for them.
const { pool } = require('../../dist/db.js');
const model = require('../../dist/src/apps/chat/chatModel.js');
const connect = pool.connect.bind(pool);
const readRoomChanges = model.readRoomChanges;
let fault;
let syncs = 0;
let renewals = 0;

model.readRoomChanges = (subscriptions, renew) => {
  syncs++;
  if (renew) renewals++;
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
            if (sql.startsWith('INSERT INTO public.chat_messages') && fault) {
              const nextFault = fault;
              fault = undefined;
              if (nextFault === 'reject-insert') return target.query('SELECT 1 / 0');
              loseCommit = nextFault === 'lose-commit';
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
  if (command !== 'stats') fault = command;
  process.send({ syncs, renewals });
});

require('../../dist/index.js');
