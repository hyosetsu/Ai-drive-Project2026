'use strict';
require('tsx/cjs');
const test=require('node:test');const assert=require('node:assert/strict');const express=require('express');
const {createAiV2Router}=require('../../../src/apps/ai/v2/aiV2Router.ts');
const {createAdditionalConversationHandler}=require('../../../src/apps/ai/v2/aiV2Controller.ts');
const {AiV2SaveError}=require('../../../src/apps/ai/v2/aiV2Model.ts');
const {AiV2ConversationBusyError,AiV2ConversationNotFoundError,AiV2StateUnavailableError}=require('../../../src/apps/ai/v2/aiV2Lock.ts');
const {AiV2RequestDeadlineError}=require('../../../src/apps/ai/v2/aiV2Service.ts');
let server,behavior,events,clock,captured,signal;
const dependencies={
  now:()=>clock,aiTimeoutMs:40,requestTimeoutMs:1000,
  acquire:async(id,remaining)=>{events.push('acquire');assert.ok(remaining()>0);if(behavior.acquireError)throw behavior.acquireError;if(behavior.expireAt==='acquire')clock=1000;return {conversationId:id,token:'fixture-token'};},
  load:async id=>{events.push('context');if(behavior.contextFailure)throw new Error('context-secret');if(behavior.expireAt==='context')clock=1000;return [{id:'1',conversationId:id,prompt:'prior q',response:'prior a'}];},
  generate:async(contents,options)=>{events.push('generate');captured=contents;signal=options.signal;if(behavior.never)return new Promise(()=>{});if(behavior.aiFailure)throw new Error('provider-secret');if(behavior.expireAt==='answer')clock=1000;return behavior.empty?' ':'answer';},
  save:async(lease,prompt,response,canStart)=>{events.push('save');assert.equal(lease.conversationId,'101');assert.equal(prompt,'new q');assert.equal(response,'answer');assert.equal(canStart(),true);if(behavior.saveError)throw behavior.saveError;return {id:'2',conversationId:'101',prompt,response,createdAt:'2026-12-07T00:00:00.000Z'};},
  release:async lease=>{events.push('release');assert.equal(lease.token,'fixture-token');if(behavior.releaseFailure)throw new Error('cleanup-secret');},
};
test.before(async()=>{const app=express();app.use('/api/ai/v2',createAiV2Router({},dependencies));server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});});
test.after(()=>new Promise(resolve=>server.close(resolve)));
test.beforeEach(()=>{behavior={};events=[];clock=0;captured=undefined;signal=undefined;Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true'});delete process.env.VERCEL_ENV;});
async function send(body={prompt:' new q '},id='101'){const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/ai/v2/conversations/'+id+'/turns',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,json:await r.json(),cache:r.headers.get('cache-control')};}
function error(r,status,code,state='not_saved'){assert.equal(r.status,status);assert.equal(r.json.error.code,code);assert.equal(r.json.error.saveState,state);assert.equal(r.cache,'no-store');assert.equal(JSON.stringify(r).includes('-secret'),false);}
test('additional 201 follows acquire -> context -> generate -> atomic save',async()=>{const r=await send();assert.equal(r.status,201);assert.deepEqual(events,['acquire','context','generate','save']);assert.deepEqual(captured,[{role:'user',parts:[{text:'prior q'}]},{role:'model',parts:[{text:'prior a'}]},{role:'user',parts:[{text:'new q'}]}]);assert.equal(r.json.item.conversationId,'101');});
for(const [name,cause,status,code,state]of [
  ['busy',new AiV2ConversationBusyError(),409,'CONVERSATION_BUSY','not_saved'],
  ['missing',new AiV2ConversationNotFoundError(),404,'CONVERSATION_NOT_FOUND','not_saved'],
  ['unavailable',new AiV2StateUnavailableError(),503,'CONVERSATION_STATE_UNAVAILABLE','unknown'],
])test(name+' acquisition does not read context or call AI',async()=>{behavior.acquireError=cause;error(await send(),status,code,state);assert.deepEqual(events,['acquire']);});
test('context failure releases only own lease and calls no AI',async()=>{behavior.contextFailure=true;error(await send(),503,'CONTEXT_UNAVAILABLE');assert.deepEqual(events,['acquire','context','release']);});
for(const kind of ['aiFailure','empty'])test(kind+' releases without save or retry',async()=>{behavior[kind]=true;error(await send(),503,'AI_UNAVAILABLE');assert.deepEqual(events,['acquire','context','generate','release']);});
test('AI timeout aborts, releases own lease and never saves',async()=>{behavior.never=true;error(await send(),504,'AI_TIMEOUT');assert.equal(signal.aborted,true);assert.deepEqual(events,['acquire','context','generate','release']);});
for(const stage of ['acquire','context','answer'])test('deadline at '+stage+' prevents save and releases ownership',async()=>{behavior.expireAt=stage;error(await send(),504,'REQUEST_TIMEOUT');assert.equal(events.includes('save'),false);assert.equal(events.at(-1),'release');});
test('confirmed save failure releases lease',async()=>{behavior.saveError=new AiV2SaveError('failed');error(await send(),503,'SAVE_FAILED');assert.equal(events.at(-1),'release');});
test('lost ownership is not saved and cannot clear another token',async()=>{behavior.saveError=new AiV2RequestDeadlineError();error(await send(),504,'REQUEST_TIMEOUT');assert.equal(events.at(-1),'release');});
for(const cause of [new AiV2SaveError('unknown'),new Error('unexpected-save-secret')])test('unknown save outcome does not release potentially active/committed ownership',async()=>{behavior.saveError=cause;error(await send(),503,'SAVE_RESULT_UNKNOWN','unknown');assert.equal(events.includes('release'),false);});
test('failed ownership cleanup refuses safe-state claims',async()=>{behavior.aiFailure=true;behavior.releaseFailure=true;error(await send(),503,'CONVERSATION_STATE_UNAVAILABLE','unknown');});
test('stopped, invalid ID and client history never acquire a lease',async()=>{error(await send({prompt:'q'},'001'),400,'INVALID_CONVERSATION_ID');error(await send({prompt:'q',history:[]}),400,'INVALID_BODY');process.env.AI_V2_DEMO_ENABLED='false';error(await send(),503,'DEMO_DISABLED');assert.deepEqual(events,[]);});
test('server remaining time caps AI wait and classifies request deadline',async()=>{
  let aborted=false;const handler=createAdditionalConversationHandler({...dependencies,requestTimeoutMs:300,aiTimeoutMs:1000,generate:async(_c,o)=>{o.signal.addEventListener('abort',()=>aborted=true);return new Promise(()=>{});}});
  const res={locals:{conversationId:'101',prompt:'new q'},status(n){this.http=n;return this;},json(body){this.body=body;return this;}};
  await handler({},res,()=>{});assert.equal(res.http,504);assert.equal(res.body.error.code,'REQUEST_TIMEOUT');assert.equal(aborted,true);assert.equal(events.at(-1),'release');
});
