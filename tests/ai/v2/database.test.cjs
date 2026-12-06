'use strict';

// Explicit opt-in. This suite never applies DDL and rolls back all fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { Client } = require('pg');
require('dotenv').config({ quiet: true });

test('TASK-V2-02 isolated PostgreSQL schema and constraints', {
  skip: process.env.AI_V2_DB_TEST_ENABLED !== 'true' ? 'Set AI_V2_DB_TEST_ENABLED=true for the verified isolated DB' : false,
  timeout: 60000,
}, async t => {
  const evidence = { task: 'TASK-V2-02', startedAt: new Date().toISOString(), checks: [], status: 'incomplete' };
  let client;
  let inTransaction = false;
  async function verify(name, fn) {
    await t.test(name, async () => {
      try { await fn(); evidence.checks.push({ name, status: 'pass' }); }
      catch { evidence.checks.push({ name, status: 'fail' }); throw new Error('DB verification failed: ' + name); }
    });
  }
  async function snapshot() {
    const result = {};
    for (const table of ['ai_qa_logs', 'todo_tasks', 'products', 'ai_conversations', 'ai_conversation_turns']) {
      const rows = (await client.query('SELECT * FROM public.' + table + ' ORDER BY id')).rows;
      result[table] = { count: rows.length, sha256: createHash('sha256').update(JSON.stringify(rows)).digest('hex') };
    }
    return result;
  }
  async function reject(name, sql, values, expectedCode) {
    await verify(name, async () => {
      await client.query('SAVEPOINT invalid_case');
      let code;
      try { await client.query(sql, values); }
      catch (error) { code = error.code; }
      finally { await client.query('ROLLBACK TO SAVEPOINT invalid_case'); await client.query('RELEASE SAVEPOINT invalid_case'); }
      (evidence.rejections ||= []).push({ name, expectedSqlstate: expectedCode, actualSqlstate: code || null });
      assert.equal(code, expectedCode);
    });
  }
  try {
    const url = new URL(process.env.DATABASE_URL);
    assert.equal(url.hostname, process.env.V1_BASELINE_DB_HOST);
    assert.equal(decodeURIComponent(url.pathname.slice(1)), 'ai_v2_development');
    assert.equal(process.env.V1_BASELINE_DB_NAME, 'ai_v2_development');
    assert.equal(process.env.V1_BASELINE_ISOLATION_CONFIRMED, 'true');
    client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000, query_timeout: 10000 });
    client.on('error', () => {});
    await client.connect();
    assert.equal((await client.query('SELECT current_database() AS name')).rows[0].name, 'ai_v2_development');
    evidence.database = 'ai_v2_development';
    evidence.commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
    evidence.ddlSha256 = createHash('sha256').update(fs.readFileSync(path.resolve(__dirname, '../../../sql/ai/v2/040_create_ai_v2_tables.sql'))).digest('hex');
    const columns = (await client.query(`SELECT table_name,column_name,data_type,is_nullable,is_identity,identity_generation,column_default
      FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('ai_conversations','ai_conversation_turns')
      ORDER BY table_name,ordinal_position`)).rows;
    evidence.columns = columns;
    await verify('column types, nullability, identity ALWAYS and timestamp defaults', async () => {
      const expected = {
        ai_conversations: [['id','bigint','NO'],['title','text','NO'],['created_at','timestamp with time zone','NO'],['processing_token','uuid','YES'],['processing_expires_at','timestamp with time zone','YES']],
        ai_conversation_turns: [['id','bigint','NO'],['conversation_id','bigint','NO'],['prompt','text','NO'],['response_text','text','NO'],['created_at','timestamp with time zone','NO']],
      };
      for (const [table, spec] of Object.entries(expected)) {
        const found = columns.filter(c => c.table_name === table);
        assert.deepEqual(found.map(c => [c.column_name,c.data_type,c.is_nullable]), spec);
        assert.equal(found[0].is_identity, 'YES');
        assert.equal(found[0].identity_generation, 'ALWAYS');
        assert.match(found.find(c => c.column_name === 'created_at').column_default, /CURRENT_TIMESTAMP|now\(\)/i);
      }
    });
    evidence.constraints = (await client.query(`SELECT conrelid::regclass::text AS table_name,conname,contype,confdeltype,pg_get_constraintdef(oid) AS definition
      FROM pg_constraint WHERE conrelid IN ('public.ai_conversations'::regclass,'public.ai_conversation_turns'::regclass) ORDER BY conrelid,conname`)).rows;
    await verify('both primary keys and FK ON DELETE RESTRICT', async () => {
      assert.equal(evidence.constraints.filter(c => c.contype === 'p').length, 2);
      const fk = evidence.constraints.filter(c => c.contype === 'f');
      assert.equal(fk.length, 1); assert.equal(fk[0].confdeltype, 'r');
      assert.match(fk[0].definition, /FOREIGN KEY \(conversation_id\) REFERENCES ai_conversations\(id\) ON DELETE RESTRICT/);
    });
    evidence.indexes = (await client.query(`SELECT tablename,indexname,indexdef FROM pg_indexes
      WHERE schemaname='public' AND tablename IN ('ai_conversations','ai_conversation_turns') ORDER BY indexname`)).rows;
    await verify('named descending indexes include required leading keys', async () => {
      const find = name => evidence.indexes.find(i => i.indexname === name)?.indexdef || '';
      assert.match(find('idx_ai_conversations_created'), /\(created_at DESC, id DESC\)/);
      assert.match(find('idx_ai_conversation_turns_history'), /\(conversation_id, created_at DESC, id DESC\)/);
    });
    evidence.before = await snapshot();
    await client.query('BEGIN'); inTransaction = true;
    await client.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'");
    const insertConversation = 'INSERT INTO public.ai_conversations(title) VALUES($1) RETURNING id';
    const a = (await client.query(insertConversation, ['same title'])).rows[0].id;
    const b = (await client.query(insertConversation, ['same title'])).rows[0].id;
    const turnSql = 'INSERT INTO public.ai_conversation_turns(conversation_id,prompt,response_text) VALUES($1,$2,$3)';
    await verify('duplicate titles allowed; generated BIGINT IDs remain strings', async () => {
      assert.equal(typeof a, 'string'); assert.equal(typeof b, 'string'); assert.notEqual(a,b);
    });
    for (const [name, value, code] of [['null',null,'23502'],['empty','','23514'],['41 code points','😀'.repeat(41),'23514']]) {
      await reject('title rejects '+name, insertConversation, [value], code);
    }
    await verify('title permits 1 and 40 Unicode code points', async () => {
      await client.query(insertConversation, ['a']); await client.query(insertConversation, ['😀'.repeat(40)]);
    });
    await reject('conversation identity rejects explicit ID', 'INSERT INTO public.ai_conversations(id,title) VALUES(9223372036854775807,$1)', ['explicit'], '428C9');
    await reject('token alone rejected', 'UPDATE public.ai_conversations SET processing_token=$2 WHERE id=$1', [a,'00000000-0000-4000-8000-000000000001'], '23514');
    await reject('expiry alone rejected', 'UPDATE public.ai_conversations SET processing_expires_at=CURRENT_TIMESTAMP WHERE id=$1', [a], '23514');
    await verify('processing pair allows both non-null and both null', async () => {
      await client.query('UPDATE public.ai_conversations SET processing_token=$2, processing_expires_at=CURRENT_TIMESTAMP WHERE id=$1', [a,'00000000-0000-4000-8000-000000000001']);
      await client.query('UPDATE public.ai_conversations SET processing_token=NULL,processing_expires_at=NULL WHERE id=$1', [a]);
    });
    await reject('orphan turn rejected', turnSql, ['9223372036854775807','q','a'], '23503');
    await reject('null conversation rejected', turnSql, [null,'q','a'], '23502');
    for (const [name, value, code] of [['null',null,'23502'],['empty','','23514'],['spaces','   ','23514'],['2001 code points','😀'.repeat(2001),'23514']]) {
      await reject('prompt rejects '+name, turnSql, [a,value,'a'], code);
    }
    for (const [name, value, code] of [['null',null,'23502'],['empty','','23514'],['spaces','   ','23514']]) {
      await reject('response rejects '+name, turnSql, [a,'q',value], code);
    }
    await verify('valid prompt boundaries 1 and 2000 code points', async () => {
      await client.query(turnSql, [a,'q','a']); await client.query(turnSql, [a,'😀'.repeat(2000),'a']);
    });
    await reject('turn identity rejects explicit ID', 'INSERT INTO public.ai_conversation_turns(id,conversation_id,prompt,response_text) VALUES(9223372036854775807,$1,$2,$3)', [a,'q','a'], '428C9');
    await reject('parent deletion restricted while turns exist', 'DELETE FROM public.ai_conversations WHERE id=$1', [a], '23001');
    await verify('21 same-time turns: stable ID DESC, latest 20/context 5, no deletion', async () => {
      const generated = await client.query(`INSERT INTO public.ai_conversation_turns(conversation_id,prompt,response_text,created_at)
        SELECT $1,'fixture '||n,'answer','2026-12-07T00:00:00Z' FROM generate_series(1,21) n RETURNING id`, [b]);
      const expected = generated.rows.map(r => r.id).sort((x,y)=>BigInt(x)>BigInt(y)?-1:1);
      const select = 'SELECT id FROM public.ai_conversation_turns WHERE conversation_id=$1 ORDER BY created_at DESC,id DESC LIMIT ';
      assert.deepEqual((await client.query(select+'20',[b])).rows.map(r=>r.id),expected.slice(0,20));
      assert.deepEqual((await client.query(select+'20',[b])).rows.map(r=>r.id),expected.slice(0,20));
      assert.deepEqual((await client.query(select+'5',[b])).rows.map(r=>r.id),expected.slice(0,5));
      assert.equal((await client.query('SELECT count(*)::int AS count FROM public.ai_conversation_turns WHERE conversation_id=$1',[b])).rows[0].count,21);
    });
    await verify('zero orphan turns', async () => {
      assert.equal((await client.query('SELECT count(*)::int AS count FROM public.ai_conversation_turns t LEFT JOIN public.ai_conversations c ON c.id=t.conversation_id WHERE c.id IS NULL')).rows[0].count,0);
    });
    await client.query('ROLLBACK'); inTransaction = false;
    evidence.after = await snapshot();
    await verify('rollback removed all fixtures; existing V1/TODO/products unchanged', async () => assert.deepEqual(evidence.after, evidence.before));
    evidence.status = evidence.checks.every(c => c.status === 'pass') ? 'pass' : 'fail';
    assert.equal(evidence.status,'pass');
  } catch {
    evidence.status = 'fail';
    throw new Error('Isolated DB suite failed; inspect named checks. Raw database errors suppressed.');
  } finally {
    if (client) {
      if (inTransaction) await client.query('ROLLBACK').catch(() => {});
      await client.end();
    }
    evidence.finishedAt = new Date().toISOString();
    fs.mkdirSync(path.resolve(__dirname, '../../../docs/ai/v2/evidence'), { recursive: true });
    fs.writeFileSync(path.resolve(__dirname, '../../../docs/ai/v2/evidence/task-v2-02-database.json'), JSON.stringify(evidence,null,2)+'\n');
  }
});
