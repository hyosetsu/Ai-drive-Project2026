'use strict';
require('tsx/cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const express=require('express'),{Client}=require('pg');require('dotenv').config({quiet:true});
test('TASK-V2-07 expired recovery refuses unsafe DB state and preserves previously saved turn',{
  skip:process.env.AI_V2_DB_TEST_ENABLED!=='true'?'Isolated DB opt-in required':false,timeout:30000,
},async()=>{
  let reader,blocker,pool,server,id;let generated=0;
  const report={task:'TASK-V2-07',test:'TEST-DRAFT-A07',status:'incomplete'};
  try{
    const url=new URL(process.env.DATABASE_URL);assert.equal(url.hostname,process.env.V1_BASELINE_DB_HOST);assert.equal(url.pathname,'/ai_v2_development');assert.equal(process.env.V1_BASELINE_ISOLATION_CONFIRMED,'true');
    const config={connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000,query_timeout:10000};reader=new Client(config);blocker=new Client(config);await reader.connect();await blocker.connect();
    id=(await reader.query("INSERT INTO public.ai_conversations(title) VALUES('TASK07 A07 fixture') RETURNING id")).rows[0].id;
    await reader.query("INSERT INTO public.ai_conversation_turns(conversation_id,prompt,response_text) VALUES($1,'previous outcome unknown','already saved')",[id]);
    const {acquireConversationLease}=require('../../../src/apps/ai/v2/aiV2Lock.ts');const {createAiV2Router}=require('../../../src/apps/ai/v2/aiV2Router.ts');({pool}=require('../../../db.ts'));
    // A caller abandoned this persisted lease; only the database knows its state.
    await acquireConversationLease(id,()=>60000);await reader.query("UPDATE public.ai_conversations SET processing_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[id]);
    Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true'});delete process.env.VERCEL_ENV;
    const app=express();app.use('/api/ai/v2',createAiV2Router({}, {generate:async contents=>{generated++;assert.ok(contents.some(m=>m.parts[0].text==='already saved'));return 'recovered answer';}}));server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
    const root='http://127.0.0.1:'+server.address().port+'/api/ai/v2/conversations/'+id+'/turns';
    const get=async()=>{const r=await fetch(root,{signal:AbortSignal.timeout(10000)});return {http:r.status,json:await r.json()};};
    const post=async()=>{const r=await fetch(root,{method:'POST',headers:{'Content-Type':'application/json'},body:'{"prompt":"resume"}',signal:AbortSignal.timeout(10000)});return {http:r.status,json:await r.json()};};
    await blocker.query('BEGIN');await blocker.query('SELECT id FROM public.ai_conversations WHERE id=$1 FOR UPDATE',[id]);
    const h=await get();assert.equal(h.http,503);assert.equal(h.json.error.code,'HISTORY_UNAVAILABLE');assert.equal('items' in h.json,false);
    const unavailable=await post();assert.equal(unavailable.http,503);assert.equal(unavailable.json.error.code,'CONVERSATION_STATE_UNAVAILABLE');assert.equal(unavailable.json.error.saveState,'unknown');assert.equal(generated,0);
    await blocker.query('ROLLBACK');const recovered=await get();assert.equal(recovered.http,200);assert.equal(recovered.json.processing,false);assert.equal(recovered.json.items[0].response,'already saved');
    const saved=await post();assert.equal(saved.http,201);assert.equal(generated,1);const final=await get();assert.equal(final.json.items.length,2);assert.ok(final.json.items.some(x=>x.response==='already saved'));
    Object.assign(report,{status:'pass',fixtureId:id,unavailableHttp:503,unavailableSaveState:'unknown',aiCallsDuringFailure:0,aiCallsAfterRecovery:1,priorSavedTurnPreserved:true});
  }catch{report.status='fail';throw new Error('Expired recovery integration failed; raw secrets suppressed.');}
  finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(blocker){await blocker.query('ROLLBACK').catch(()=>{});await blocker.end();}
    if(reader){if(id){await reader.query('BEGIN');await reader.query('DELETE FROM public.ai_conversation_turns WHERE conversation_id=$1',[id]);await reader.query('DELETE FROM public.ai_conversations WHERE id=$1',[id]);await reader.query('COMMIT');}await reader.end();}if(pool)await pool.end();report.finishedAt=new Date().toISOString();fs.writeFileSync('docs/ai/v2/evidence/task-v2-07-recovery.json',JSON.stringify(report,null,2)+'\n');
  }
});
