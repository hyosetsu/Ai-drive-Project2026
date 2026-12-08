'use strict';
require('tsx/cjs');
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const express=require('express');
process.env.DATABASE_URL='postgresql://fixture@127.0.0.1:1/unused';
const {pool}=require('../../../db.ts');
const {createAiV2Router}=require('../../../src/apps/ai/v2/aiV2Router.ts');
const {AiV2GenerationError}=require('../../../src/apps/ai/v2/aiV2Service.ts');
const {createInitialConversationHandler}=require('../../../src/apps/ai/v2/aiV2Controller.ts');
let server,behavior,clock,generated,connections,sql,releases,committed;
const generation=async(contents,options)=>{
  generated.push({contents,options});
  if(behavior.generationError)throw behavior.generationError;
  if(behavior.neverAnswers)return new Promise(()=>{});
  if(behavior.afterGeneration)behavior.afterGeneration();
  return behavior.answer===undefined?' mock answer ':behavior.answer;
};
pool.connect=async()=>{
  connections++;
  if(behavior.connectFailure)throw new Error('connection-secret');
  if(behavior.afterConnect)behavior.afterConnect();
  const client=new EventEmitter();
  client.query=async(statement,values)=>{
    if(typeof statement!=='string'){values=statement.values;statement=statement.text;}
    if(statement.includes('set_config'))return {rows:[],rowCount:0};
    const kind=statement.trim().startsWith('INSERT INTO public.ai_conversations')?'conversation':statement.trim().startsWith('INSERT INTO public.ai_conversation_turns')?'turn':statement.trim();
    sql.push({kind,values});
    if(behavior.failAt===kind)throw new Error('database-secret');
    if(kind==='BEGIN'&&behavior.afterBegin)behavior.afterBegin();
    if(kind==='ROLLBACK'&&behavior.rollbackFailure)throw new Error('rollback-secret');
    if(kind==='conversation')return {rowCount:behavior.conversationCount??1,rows:[{id:'10',title:values[0],created_at:new Date('2026-12-07T00:00:00Z')}]};
    if(kind==='turn')return {rowCount:behavior.turnCount??1,rows:[{id:'20',conversation_id:values[0],prompt:values[1],response_text:values[2],created_at:new Date('2026-12-07T00:00:00Z')}]};
    if(kind==='COMMIT'){
      if(behavior.commitGate)await behavior.commitGate();
      committed=true;
      if(behavior.commitLost)throw new Error('commit-response-secret');
    }
    return {rows:[],rowCount:0};
  };
  client.release=destroy=>releases.push(destroy);
  return client;
};
test.before(async()=>{
  const app=express();app.use('/api/ai/v2',createAiV2Router({generate:generation,now:()=>clock,aiTimeoutMs:100,requestTimeoutMs:1000}));
  server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
});
test.after(async()=>{await new Promise(resolve=>server.close(resolve));await pool.end();});
test.beforeEach(()=>{behavior={};clock=0;generated=[];connections=0;sql=[];releases=[];committed=false;Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true'});delete process.env.VERCEL_ENV;});
async function send(body={prompt:' first\nquestion '},query=''){
  const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/ai/v2/conversations'+query,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  return {status:r.status,cache:r.headers.get('cache-control'),json:await r.json()};
}
function error(r,status,code,state='not_saved'){
  assert.equal(r.status,status);assert.equal(r.cache,'no-store');assert.equal(r.json.error.code,code);assert.equal(r.json.error.saveState,state);assert.equal(JSON.stringify(r).includes('secret'),false);
}
test('first 201 has one user message, one connection, independent SQL params, atomic ordered save',async()=>{
  const r=await send();assert.equal(r.status,201);assert.equal(r.json.success,true);assert.equal(committed,true);
  assert.deepEqual(generated[0].contents,[{role:'user',parts:[{text:'first\nquestion'}]}]);assert.equal(generated.length,1);assert.equal(connections,1);
  assert.deepEqual(sql.map(x=>x.kind),['BEGIN','conversation','turn','COMMIT']);assert.deepEqual(sql[1].values,['first question']);assert.deepEqual(sql[2].values,['10','first\nquestion','mock answer']);assert.notEqual(sql[1].values,sql[2].values);assert.deepEqual(releases,[false]);
  assert.deepEqual(r.json,{success:true,conversation:{id:'10',title:'first question',createdAt:'2026-12-07T00:00:00.000Z'},item:{id:'20',conversationId:'10',prompt:'first\nquestion',response:'mock answer',createdAt:'2026-12-07T00:00:00.000Z'}});
});
test('no HTTP success before COMMIT resolves',async()=>{
  let enter,finish;const entered=new Promise(resolve=>enter=resolve);const gate=new Promise(resolve=>finish=resolve);behavior.commitGate=()=>{enter();return gate;};
  let settled=false;const response=send().then(r=>{settled=true;return r;});await entered;await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);assert.equal(committed,false);finish();assert.equal((await response).status,201);
});
test('title collapses whitespace and takes 40 Unicode code points without changing prompt',async()=>{
  const prompt='😀'.repeat(39)+'\n  Ztail';const r=await send({prompt});assert.equal(r.status,201);assert.equal(r.json.conversation.title,'😀'.repeat(39)+' ');assert.equal(r.json.item.prompt,prompt);assert.equal(generated.length,1);
});
for(const answer of ['', ' \t\n', 'a\u0000b', '\ud800', '\udc00'])test('invalid AI answer is not saved: '+JSON.stringify(answer),async()=>{
  behavior.answer=answer;error(await send(),503,'AI_UNAVAILABLE');assert.equal(generated.length,1);assert.equal(connections,0);assert.equal(sql.length,0);
});
test('AI exception has no DB access or retry',async()=>{behavior.generationError=new Error('provider-secret');error(await send(),503,'AI_UNAVAILABLE');assert.equal(generated.length,1);assert.equal(connections,0);});
test('AI timeout aborts once and never starts saving',async()=>{behavior.neverAnswers=true;error(await send(),504,'AI_TIMEOUT');assert.equal(generated.length,1);assert.equal(generated[0].options.signal.aborted,true);assert.equal(connections,0);});
test('explicit generator timeout maps to 504',async()=>{behavior.generationError=new AiV2GenerationError('timeout');error(await send(),504,'AI_TIMEOUT');assert.equal(connections,0);});
test('deadline after generation prevents a connection',async()=>{behavior.afterGeneration=()=>clock=1000;error(await send(),504,'REQUEST_TIMEOUT');assert.equal(connections,0);});
test('deadline consumed before AI invocation prevents generation',async()=>{
  const times=[0,0,1000];let generatedHere=0;const handler=createInitialConversationHandler({now:()=>times.shift()??1000,requestTimeoutMs:1000,generate:async()=>{generatedHere++;return 'a';}});
  const res={locals:{prompt:'q'},status(n){this.http=n;return this;},json(body){this.body=body;return this;}};
  await handler({},res,()=>{});assert.equal(res.http,504);assert.equal(res.body.error.code,'REQUEST_TIMEOUT');assert.equal(generatedHere,0);assert.equal(connections,0);
});
test('deadline while awaiting connection releases without BEGIN',async()=>{behavior.afterConnect=()=>clock=1000;error(await send(),504,'REQUEST_TIMEOUT');assert.equal(sql.length,0);assert.deepEqual(releases,[false]);});
test('deadline during BEGIN rolls back before first INSERT',async()=>{behavior.afterBegin=()=>clock=1000;error(await send(),504,'REQUEST_TIMEOUT');assert.deepEqual(sql.map(x=>x.kind),['BEGIN','ROLLBACK']);});
test('connection acquisition failure is a definite save failure',async()=>{behavior.connectFailure=true;error(await send(),503,'SAVE_FAILED');assert.equal(sql.length,0);});
for(const step of ['BEGIN','conversation','turn'])test(step+' error plus confirmed ROLLBACK is not_saved',async()=>{
  behavior.failAt=step;error(await send(),503,'SAVE_FAILED');assert.equal(sql.at(-1).kind,'ROLLBACK');assert.equal(committed,false);assert.deepEqual(releases,[false]);
});
for(const field of ['conversationCount','turnCount'])test(field+' mismatch rolls back',async()=>{
  behavior[field]=0;error(await send(),503,'SAVE_FAILED');assert.equal(sql.at(-1).kind,'ROLLBACK');assert.equal(committed,false);
});
test('unconfirmed rollback is unknown and destroys the connection',async()=>{
  behavior.failAt='turn';behavior.rollbackFailure=true;error(await send(),503,'SAVE_RESULT_UNKNOWN','unknown');assert.deepEqual(releases,[true]);assert.equal(committed,false);
});
test('COMMIT response loss is unknown, never undo/delete/retry committed data',async()=>{
  behavior.commitLost=true;error(await send(),503,'SAVE_RESULT_UNKNOWN','unknown');assert.equal(committed,true);assert.deepEqual(sql.map(x=>x.kind),['BEGIN','conversation','turn','COMMIT']);assert.deepEqual(releases,[true]);assert.equal(generated.length,1);
});
test('stopped/invalid requests bypass injected generator and all persistence',async()=>{
  error(await send({prompt:'q',mock:true}),400,'INVALID_BODY');process.env.AI_V2_DEMO_ENABLED='false';error(await send(),503,'DEMO_DISABLED');assert.equal(generated.length,0);assert.equal(connections,0);
});
test('URL parameters do not select a mock or change model behavior',async()=>{const r=await send({prompt:'q'},'?mock=true&provider=fake');assert.equal(r.status,201);assert.equal(generated.length,1);assert.equal(sql[2].values[1],'q');});
