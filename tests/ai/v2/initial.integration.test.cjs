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

test('TASK-V2-05 mock AI plus real isolated transaction persistence',{
  skip:process.env.AI_V2_DB_TEST_ENABLED!=='true'?'Explicit isolated DB opt-in required':false,timeout:60000,
},async t=>{
  const report={task:'TASK-V2-05',startedAt:new Date().toISOString(),checks:[],status:'incomplete',normalConversationIds:[]};
  let pool,originalConnect,originalQuery,reader,server;let mode='normal';let clock=0;let generated=0;
  const ownedIds=new Set();const observed=[];
  const snapshot=async()=>{
    const result={};for(const table of ['ai_qa_logs','todo_tasks','products','ai_conversations','ai_conversation_turns']){
      const rows=(await reader.query('SELECT * FROM public.'+table+' ORDER BY id')).rows;
      result[table]={count:rows.length,sha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
    }return result;
  };
  const counts=async()=> (await reader.query('SELECT (SELECT count(*)::int FROM public.ai_conversations) AS conversations,(SELECT count(*)::int FROM public.ai_conversation_turns) AS turns')).rows[0];
  const verify=async(name,fn)=>{await t.test(name,async()=>{try{await fn();report.checks.push({name,status:'pass'});}catch{report.checks.push({name,status:'fail'});throw new Error('Initial persistence verification failed: '+name);}});};
  try{
    const u=new URL(process.env.DATABASE_URL);assert.equal(u.hostname,process.env.V1_BASELINE_DB_HOST);assert.equal(u.pathname,'/ai_v2_development');assert.equal(process.env.V1_BASELINE_ISOLATION_CONFIRMED,'true');
    reader=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000,query_timeout:10000});await reader.connect();
    assert.equal((await reader.query('SELECT current_database() AS name')).rows[0].name,'ai_v2_development');
    report.baseCommit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim();report.database='ai_v2_development';report.before=await snapshot();
    assert.equal(report.before.ai_conversations.count,0);assert.equal(report.before.ai_conversation_turns.count,0);
    ({pool}=require('../../../db.ts'));originalConnect=pool.connect;originalQuery=pool.query;
    // The save path uses wrapped Pool.connect; GETs use this independent real connection.
    pool.query=(sql,params)=>reader.query(sql,params);
    pool.connect=async()=>{
      const client=await originalConnect.call(pool);
      return {
        on:client.on.bind(client),removeListener:client.removeListener.bind(client),release:client.release.bind(client),
        query:async(sql,params)=>{
          if(typeof sql!=='string'){params=sql.values;sql=sql.text;}
          const kind=sql.trim().startsWith('INSERT INTO public.ai_conversations')?'conversation':sql.trim().startsWith('INSERT INTO public.ai_conversation_turns')?'turn':sql.trim();observed.push(kind);
          if(mode==='failTurn'&&kind==='turn')throw new Error('injected-turn-failure');
          const result=await client.query({text:sql,values:params,query_timeout:10000});
          if(kind==='conversation'){ownedIds.add(result.rows[0].id);if(mode==='lateFinish')clock=1000;}
          if(mode==='commitLost'&&kind==='COMMIT')throw new Error('injected-commit-response-loss');
          return result;
        },
      };
    };
    const generate=async contents=>{generated++;assert.equal(contents.length,1);assert.equal(contents[0].role,'user');assert.equal(contents[0].parts.length,1);if(mode==='aiFailure')throw new Error('injected-ai-failure');return 'Mock answer for initial persistence';};
    const {createAiV2Router}=require('../../../src/apps/ai/v2/aiV2Router.ts');
    const {createInitialConversationHandler}=require('../../../src/apps/ai/v2/aiV2Controller.ts');
    Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true'});delete process.env.VERCEL_ENV;
    const app=express();app.use('/api/ai/v2',createAiV2Router({generate,now:()=>clock,aiTimeoutMs:500,requestTimeoutMs:1000}));
    server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
    const root='/api/ai/v2/conversations';
    const send=async(path=root,body)=>{const r=await fetch('http://127.0.0.1:'+server.address().port+path,{signal:AbortSignal.timeout(10000),...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});return {http:r.status,json:await r.json()};};
    await verify('normal first POST: 201, one committed conversation and associated turn',async()=>{
      const r=await send(root,{prompt:'会話Aの合言葉は青い星です'});assert.equal(r.http,201);assert.equal(r.json.success,true);const id=r.json.conversation.id;report.normalConversationIds.push(id);
      assert.equal(r.json.item.conversationId,id);assert.deepEqual(await counts(),{conversations:1,turns:1});
      const saved=(await reader.query('SELECT c.title,t.prompt,t.response_text FROM public.ai_conversations c JOIN public.ai_conversation_turns t ON t.conversation_id=c.id WHERE c.id=$1',[id])).rows[0];
      assert.equal(saved.title,r.json.conversation.title);assert.equal(saved.prompt,r.json.item.prompt);assert.equal(saved.response_text,r.json.item.response);assert.equal((await send(root+'/'+id+'/turns')).json.items[0].id,r.json.item.id);assert.equal(generated,1);
    });
    await verify('empty fixture differs from API-created conversation, never a normal result',async()=>{
      const id=(await reader.query("INSERT INTO public.ai_conversations(title) VALUES('TASK-V2-05 empty fixture') RETURNING id")).rows[0].id;ownedIds.add(id);report.emptyFixtureId=id;
      const r=await send(root+'/'+id+'/turns');assert.equal(r.http,200);assert.deepEqual(r.json.items,[]);assert.equal(generated,1);
    });
    await verify('AI failure leaves counts unchanged, generation has no retry',async()=>{
      const before=await counts();const calls=generated;mode='aiFailure';const r=await send(root,{prompt:'failure case'});assert.equal(r.http,503);assert.equal(r.json.error.code,'AI_UNAVAILABLE');assert.equal(r.json.error.saveState,'not_saved');assert.deepEqual(await counts(),before);assert.equal(generated,calls+1);mode='normal';
    });
    await verify('turn INSERT failure rolls back the previously inserted conversation',async()=>{
      const before=await counts();mode='failTurn';const r=await send(root,{prompt:'rollback case'});assert.equal(r.http,503);assert.equal(r.json.error.code,'SAVE_FAILED');assert.equal(r.json.error.saveState,'not_saved');assert.deepEqual(await counts(),before);assert.equal(observed.at(-1),'ROLLBACK');mode='normal';
    });
    await verify('actual COMMIT followed by lost acknowledgement preserves both rows and returns unknown',async()=>{
      const before=await counts();mode='commitLost';const r=await send(root,{prompt:'commit acknowledgement loss'});assert.equal(r.http,503);assert.equal(r.json.error.code,'SAVE_RESULT_UNKNOWN');assert.equal(r.json.error.saveState,'unknown');assert.deepEqual(await counts(),{conversations:before.conversations+1,turns:before.turns+1});assert.equal(observed.at(-1),'COMMIT');report.commitUnknownConversationId=[...ownedIds].at(-1);mode='normal';
    });
    await verify('lost success response does not undo committed data',async()=>{
      const before=await counts();const handler=createInitialConversationHandler({generate});
      const res={locals:{prompt:'response cut case'},status(n){assert.equal(n,201);return this;},json(){throw new Error('simulated-response-cut');}};
      await assert.rejects(handler({},res,()=>{}),/simulated-response-cut/);assert.deepEqual(await counts(),{conversations:before.conversations+1,turns:before.turns+1});assert.equal(observed.at(-1),'COMMIT');report.responseLostConversationId=[...ownedIds].at(-1);
    });
    await verify('save started before deadline may complete after deadline without partial rows',async()=>{
      mode='lateFinish';clock=0;const before=await counts();const r=await send(root,{prompt:'deadline completion case'});assert.equal(clock,1000);assert.equal(r.http,201);assert.deepEqual(await counts(),{conversations:before.conversations+1,turns:before.turns+1});report.normalConversationIds.push(r.json.conversation.id);mode='normal';clock=0;
    });
    report.generatedCalls=generated;report.transactionSteps=observed;
  }catch{report.status='fail';throw new Error('Isolated initial persistence suite failed; raw connection errors suppressed.');}
  finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(pool){pool.connect=originalConnect;pool.query=originalQuery;}
    if(reader){
      // Remove only the IDs returned by this run, never pre-existing records.
      if(ownedIds.size){await reader.query('BEGIN');await reader.query('DELETE FROM public.ai_conversation_turns WHERE conversation_id=ANY($1::bigint[])',[[...ownedIds]]);await reader.query('DELETE FROM public.ai_conversations WHERE id=ANY($1::bigint[])',[[...ownedIds]]);await reader.query('COMMIT');}
      report.after=await snapshot();
      if(report.before)await verify('owned test data cleanup restores all table contents',async()=>assert.deepEqual(report.after,report.before));
      await reader.end();
    }
    if(pool)await pool.end();
    if(report.status!=='fail')report.status=report.checks.every(c=>c.status==='pass')?'pass':'fail';report.finishedAt=new Date().toISOString();
    fs.writeFileSync(process.env.AI_V2_REGRESSION_EVIDENCE==='true'?'docs/ai/v2/evidence/task-v2-07-initial-regression.json':'docs/ai/v2/evidence/task-v2-05-initial.json',JSON.stringify(report,null,2)+'\n');
  }
});
