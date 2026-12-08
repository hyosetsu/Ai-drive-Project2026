'use strict';
require('tsx/cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createHash}=require('node:crypto');
const {Client}=require('pg');
const express=require('express');
require('dotenv').config({quiet:true});
const {createGeminiV2Generator,createV2GeminiClient,V2_GEMINI}=require('../../../src/apps/ai/v2/aiV2Gemini.ts');
const {createAiV2Router}=require('../../../src/apps/ai/v2/aiV2Router.ts');

test('TASK-V2-08 Gemini API and isolated DB integration',{
  skip:process.env.AI_V2_DB_TEST_ENABLED!=='true'?'Isolated DB opt-in required':false,timeout:150000,
},async t=>{
  const live=process.env.AI_V2_REAL_AI_TEST_ENABLED==='true';
  const report={task:'TASK-V2-08',mode:live?'live':'mock',status:'incomplete',startedAt:new Date().toISOString(),checks:[],countCalls:0,generationCalls:0,usage:[],model:V2_GEMINI.model};
  const owned=new Set();let reader,pool,server,mode='normal';
  const snapshot=async()=>{const result={};for(const table of ['ai_qa_logs','todo_tasks','products','ai_conversations','ai_conversation_turns']){const rows=(await reader.query('SELECT * FROM public.'+table+' ORDER BY id')).rows;result[table]={count:rows.length,sha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};}return result;};
  const counts=async()=> (await reader.query('SELECT (SELECT count(*)::int FROM public.ai_conversations) AS conversations,(SELECT count(*)::int FROM public.ai_conversation_turns) AS turns')).rows[0];
  const verify=async(name,fn)=>{let failed=false;await t.test(name,async()=>{try{await fn();report.checks.push({name,status:'pass'});}catch{failed=true;report.checks.push({name,status:'fail'});throw new Error('Gemini integration verification failed: '+name);}});if(failed)throw new Error('Stopped after failed integration stage');};
  try{
    const u=new URL(process.env.DATABASE_URL);assert.equal(u.hostname,process.env.V1_BASELINE_DB_HOST);assert.equal(u.pathname,'/ai_v2_development');assert.equal(process.env.V1_BASELINE_ISOLATION_CONFIRMED,'true');
    reader=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000,query_timeout:10000});await reader.connect();assert.equal((await reader.query('SELECT current_database() AS name')).rows[0].name,'ai_v2_development');
    ({pool}=require('../../../db.ts'));report.before=await snapshot();assert.equal(report.before.ai_conversations.count,0);assert.equal(report.before.ai_conversation_turns.count,0);
    if(live){
      const client=await createV2GeminiClient();
      const model=await client.models.get({model:V2_GEMINI.model,config:{httpOptions:{timeout:10000,retryOptions:{attempts:1}}}});
      assert.ok(model.inputTokenLimit>=V2_GEMINI.inputTokens);assert.ok(model.outputTokenLimit>=V2_GEMINI.outputTokens);
      report.modelMetadata={name:model.name,inputTokenLimit:model.inputTokenLimit,outputTokenLimit:model.outputTokenLimit};
    }
    const provider=createGeminiV2Generator(async()=>{
      if(!live)return {models:{countTokens:async()=>{report.countCalls++;return {totalTokens:mode==='input'?8193:10};},generateContent:async()=>{report.generationCalls++;return {candidates:[{finishReason:mode==='output'?'MAX_TOKENS':'STOP',content:{parts:[{text:'mock complete answer'}]}}]};}}};
      const client=await createV2GeminiClient();return {models:{
        countTokens:async p=>{report.countCalls++;return client.models.countTokens(p);},
        generateContent:async p=>{assert.ok(report.generationCalls<3,'Maximum three paid generation calls');report.generationCalls++;const start=performance.now(),r=await client.models.generateContent(p);report.usage.push({elapsedMs:performance.now()-start,promptTokens:r.usageMetadata?.promptTokenCount,candidateTokens:r.usageMetadata?.candidatesTokenCount,thoughtTokens:r.usageMetadata?.thoughtsTokenCount,totalTokens:r.usageMetadata?.totalTokenCount,finishReason:r.candidates?.[0]?.finishReason});return r;},
      }};
    });
    Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true'});delete process.env.VERCEL_ENV;
    const app=express();app.use('/api/ai/v2',createAiV2Router({generate:provider},{generate:provider}));
    server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
    const root='/api/ai/v2/conversations';
    const send=async(path=root,prompt)=>{const r=await fetch('http://127.0.0.1:'+server.address().port+path,{signal:AbortSignal.timeout(45000),...(prompt===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt})})});const json=await r.json();if(r.status===201&&json.conversation?.id)owned.add(json.conversation.id);return {http:r.status,json};};
    let a,b;
    if(!live){
      a=(await reader.query("INSERT INTO public.ai_conversations(title) VALUES('TASK08 budget fixture') RETURNING id")).rows[0].id;owned.add(a);
      for(const kind of ['input','output'])for(const additional of [false,true])await verify((additional?'additional':'initial')+' '+kind+' limit preserves DB and releases own lease',async()=>{
        mode=kind;const before=await counts(),calls=report.generationCalls,r=await send(additional?root+'/'+a+'/turns':root,'budget fixture');assert.equal(r.http,kind==='input'?422:503);assert.equal(r.json.error.code,kind==='input'?'CONTEXT_LIMIT_EXCEEDED':'AI_OUTPUT_LIMIT');assert.equal(r.json.error.saveState,'not_saved');assert.deepEqual(await counts(),before);assert.equal(report.generationCalls-calls,kind==='input'?0:1);assert.equal((await send(root+'/'+a+'/turns')).json.processing,false);
      });
    }else{
      await verify('A initial real Gemini: committed conversation and one turn',async()=>{
        const r=await send(root,'この会話の合言葉は青い星です。了解とだけ短く答えてください。');assert.equal(r.http,201);a=r.json.conversation.id;assert.equal(r.json.item.conversationId,a);assert.deepEqual(await counts(),{conversations:1,turns:1});
      });
      if(a)await verify('A additional real Gemini: same conversation, prior contents and atomic save',async()=>{
        const r=await send(root+'/'+a+'/turns','先ほどの合言葉を一言で答えてください。');assert.equal(r.http,201);assert.equal(r.json.item.conversationId,a);assert.deepEqual(await counts(),{conversations:1,turns:2});
      });
      await verify('B initial real Gemini: separate conversation',async()=>{
        const r=await send(root,'こんにちは、とだけ短く答えてください。');assert.equal(r.http,201);b=r.json.conversation.id;assert.notEqual(a,b);assert.deepEqual(await counts(),{conversations:2,turns:3});
      });
      if(a&&b)await verify('API list and persisted A/B history agree; no V1 save',async()=>{
        const list=await send();assert.equal(list.http,200);assert.deepEqual(new Set(list.json.items.map(x=>x.id)),new Set([a,b]));
        for(const [id,n]of [[a,2],[b,1]]){const r=await send(root+'/'+id+'/turns');assert.equal(r.http,200);assert.equal(r.json.processing,false);assert.equal(r.json.items.length,n);const rows=(await reader.query('SELECT id,prompt,response_text FROM public.ai_conversation_turns WHERE conversation_id=$1 ORDER BY created_at DESC,id DESC',[id])).rows;for(let i=0;i<n;i++){assert.equal(r.json.items[i].id,rows[i].id);assert.equal(r.json.items[i].prompt,rows[i].prompt);assert.equal(r.json.items[i].response,rows[i].response_text);}}
        assert.equal(report.generationCalls,3);assert.equal(report.countCalls,3);
      });
    }
    report.fixtureIds=[...owned];
  }catch{report.status='fail';throw new Error('TASK-V2-08 integration failed; sanitized evidence contains stage only');}
  finally{
    if(server)await new Promise(resolve=>server.close(resolve));
    if(reader){for(const id of owned){await reader.query('DELETE FROM public.ai_conversation_turns WHERE conversation_id=$1',[id]);await reader.query('DELETE FROM public.ai_conversations WHERE id=$1',[id]);}report.after=await snapshot();try{assert.deepEqual(report.after,report.before);report.cleanup='pass';}catch{report.cleanup='fail';report.status='fail';}await reader.end();}
    if(pool)await pool.end();report.finishedAt=new Date().toISOString();if(report.status!=='fail'&&report.checks.every(x=>x.status==='pass'))report.status='pass';fs.writeFileSync('docs/ai/v2/evidence/task-v2-08-'+(live?'live':'db-mock')+'.json',JSON.stringify(report,null,2)+'\n');assert.equal(report.status,'pass');
  }
});
