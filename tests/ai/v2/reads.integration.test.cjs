'use strict';
require('tsx/cjs');
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const express=require('express');
const {Client}=require('pg');
require('dotenv').config({quiet:true});

test('TASK-V2-04 real isolated DB and HTTP read APIs',{
  skip:process.env.AI_V2_DB_TEST_ENABLED!=='true'?'Explicit isolated DB opt-in required':false,timeout:60000,
},async t=>{
  const evidence={task:'TASK-V2-04',startedAt:new Date().toISOString(),checks:[],status:'incomplete'};
  let client;
  let originalConnect;let pool;let originalQuery;let server;let inTransaction=false;let outage=false;let apiQueries=[];
  const snapshot=async()=>{
    const result={};for(const table of ['ai_qa_logs','todo_tasks','products','ai_conversations','ai_conversation_turns']){
      const rows=(await client.query('SELECT * FROM public.'+table+' ORDER BY id')).rows;
      result[table]={count:rows.length,sha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
    }return result;
  };
  const verify=async(name,fn)=>{await t.test(name,async()=>{try{await fn();evidence.checks.push({name,status:'pass'});}catch{evidence.checks.push({name,status:'fail'});throw new Error('Read integration failed: '+name);}});};
  try{
    const u=new URL(process.env.DATABASE_URL);assert.equal(u.hostname,process.env.V1_BASELINE_DB_HOST);assert.equal(u.pathname,'/ai_v2_development');assert.equal(process.env.V1_BASELINE_ISOLATION_CONFIRMED,'true');
    client=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000,query_timeout:10000});await client.connect();
    assert.equal((await client.query('SELECT current_database() AS name')).rows[0].name,'ai_v2_development');
    evidence.database='ai_v2_development';evidence.baseCommit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim();evidence.before=await snapshot();
    assert.equal(evidence.before.ai_conversations.count,0);assert.equal(evidence.before.ai_conversation_turns.count,0);
    ({pool}=require('../../../db.ts'));originalQuery=pool.query;originalConnect=pool.connect;
    pool.connect=async()=>{
      const proxy=new (require('node:events').EventEmitter)();proxy.release=()=>{};
      proxy.query=async config=>{
        const sql=typeof config==='string'?config:config.text,params=typeof config==='string'?[]:config.values;
        if(sql.startsWith('BEGIN'))return client.query('SAVEPOINT api_read');
        if(sql==='COMMIT')return client.query('RELEASE SAVEPOINT api_read');
        if(sql==='ROLLBACK'){await client.query('ROLLBACK TO SAVEPOINT api_read');return client.query('RELEASE SAVEPOINT api_read');}
        if(sql.includes('set_config'))return {rows:[],rowCount:0};
        apiQueries.push({sql,params});if(outage)throw new Error('integration-outage-sentinel');return client.query(sql,params);
      };return proxy;
    };
    const {aiV2Router}=require('../../../src/apps/ai/v2/aiV2Router.ts');
    Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true'});delete process.env.VERCEL_ENV;
    const app=express();app.use('/api/ai/v2',aiV2Router);server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
    const root='/api/ai/v2/conversations';
    const get=async(path=root)=>{const r=await fetch('http://127.0.0.1:'+server.address().port+path);return {http:r.status,cache:r.headers.get('cache-control'),json:await r.json()};};
    await client.query('BEGIN');inTransaction=true;await client.query("SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='3s'");
    await verify('zero conversations: 200 with empty items',async()=>{const r=await get();assert.equal(r.http,200);assert.deepEqual(r.json.items,[]);});
    const ids=[];
    for(const date of ['2026-12-06T00:00:00Z','2026-12-07T00:00:00Z','2026-12-07T00:00:00Z']) ids.push((await client.query('INSERT INTO public.ai_conversations(title,created_at) VALUES($1,$2) RETURNING id',['same fixture title',date])).rows[0].id);
    const [a,b,c]=ids;evidence.fixtureIds={A:a,B:b,C_empty:c};
    const created=await client.query(`INSERT INTO public.ai_conversation_turns(conversation_id,prompt,response_text,created_at)
      SELECT $1,'A question '||n,'A answer '||n,'2026-12-07T00:00:00Z' FROM generate_series(1,21) n RETURNING id`,[a]);
    await client.query("INSERT INTO public.ai_conversation_turns(conversation_id,prompt,response_text) VALUES($1,'B only','B answer')",[b]);
    const expected=created.rows.map(r=>r.id).sort((x,y)=>BigInt(x)>BigInt(y)?-1:1);
    await verify('same-title list: creation date DESC then BIGINT ID DESC',async()=>{
      const r=await get();assert.equal(r.http,200);assert.equal(r.cache,'no-store');assert.deepEqual(r.json.items.map(x=>x.id),[c,b,a]);assert.equal(r.json.items.every(x=>typeof x.id==='string'&&x.title==='same fixture title'&&/Z$/.test(x.createdAt)),true);evidence.listIds=r.json.items.map(x=>x.id);
    });
    await verify('A: exactly latest 20 of 21 same-time turns, stable descending order',async()=>{
      const r=await get(root+'/'+a+'/turns');const again=await get(root+'/'+a+'/turns');assert.equal(r.http,200);assert.equal(r.cache,'no-store');assert.equal(r.json.processing,false);assert.deepEqual(r.json.items.map(x=>x.id),expected.slice(0,20));assert.deepEqual(again.json,r.json);assert.equal(r.json.items.every(x=>x.conversationId===a&&x.prompt.startsWith('A question')&&typeof x.id==='string'&&/Z$/.test(x.createdAt)),true);evidence.aHistoryIds=r.json.items.map(x=>x.id);
    });
    await verify('B: isolated history, no A or V1 rows',async()=>{const r=await get(root+'/'+b+'/turns');assert.equal(r.http,200);assert.equal(r.json.items.length,1);assert.equal(r.json.items[0].prompt,'B only');assert.equal(r.json.items[0].conversationId,b);});
    await verify('existing fixture C: 200 with empty history',async()=>{const r=await get(root+'/'+c+'/turns');assert.equal(r.http,200);assert.deepEqual(r.json,{success:true,conversationId:c,processing:false,items:[]});});
    await verify('invalid ID 400 without SQL; nonexistent valid ID 404',async()=>{
      const count=apiQueries.length;assert.equal((await get(root+'/001/turns')).http,400);assert.equal(apiQueries.length,count);const r=await get(root+'/9223372036854775807/turns');assert.equal(r.http,404);assert.equal(r.json.error.code,'CONVERSATION_NOT_FOUND');
    });
    await verify('active processing true, safely expired processing false; GET never clears tokens',async()=>{
      for(const expiry of ['2099-01-01T00:00:00Z','2000-01-01T00:00:00Z']){
        await client.query('UPDATE public.ai_conversations SET processing_token=$2,processing_expires_at=$3 WHERE id=$1',[a,'00000000-0000-4000-8000-000000000001',expiry]);
        const count=apiQueries.length;const r=await get(root+'/'+a+'/turns');assert.equal(r.http,200);assert.equal(r.json.processing,expiry.startsWith('2099'));assert.equal(apiQueries.length,count+2);assert.deepEqual(r.json.items.map(x=>x.id),expected.slice(0,20));assert.equal((await client.query('SELECT processing_token IS NOT NULL AS present FROM public.ai_conversations WHERE id=$1',[a])).rows[0].present,true);
      }
    });
    await verify('DB outages return distinct fixed 503, recover without treating error as empty',async()=>{
      outage=true;for(const [path,code] of [[root,'CONVERSATIONS_UNAVAILABLE'],[root+'/'+a+'/turns','HISTORY_UNAVAILABLE']]){const r=await get(path);assert.equal(r.http,503);assert.equal(r.json.error.code,code);assert.equal('items' in r.json,false);assert.equal(JSON.stringify(r).includes('integration-outage-sentinel'),false);}outage=false;assert.equal((await get()).http,200);
    });
    await verify('GET SQL is read-only and counts remain A=21/B=1',async()=>{
      assert.equal(apiQueries.every(q=>/^\s*SELECT\b/i.test(q.sql)&&! /\b(INSERT|UPDATE|DELETE|FOR UPDATE)\b/i.test(q.sql)),true);
      assert.equal((await client.query('SELECT count(*)::int AS n FROM public.ai_conversation_turns WHERE conversation_id=$1',[a])).rows[0].n,21);
      assert.equal((await client.query('SELECT count(*)::int AS n FROM public.ai_conversation_turns WHERE conversation_id=$1',[b])).rows[0].n,1);evidence.apiQueryCount=apiQueries.length;
    });
    await client.query('ROLLBACK');inTransaction=false;evidence.after=await snapshot();
    await verify('rollback removed fixtures; V1/TODO/products content hashes unchanged',async()=>assert.deepEqual(evidence.after,evidence.before));
    evidence.status=evidence.checks.every(c=>c.status==='pass')?'pass':'fail';assert.equal(evidence.status,'pass');
  }catch{evidence.status='fail';throw new Error('Isolated DB read suite failed. Raw connection details suppressed.');}
  finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(pool){pool.query=originalQuery;pool.connect=originalConnect;}
    if(client){if(inTransaction)await client.query('ROLLBACK').catch(()=>{});await client.end();}
    if(pool)await pool.end();evidence.finishedAt=new Date().toISOString();
    fs.writeFileSync(process.env.AI_V2_REGRESSION_EVIDENCE==='true'?'docs/ai/v2/evidence/task-v2-07-reads-regression.json':'docs/ai/v2/evidence/task-v2-04-reads.json',JSON.stringify(evidence,null,2)+'\n');
  }
});
