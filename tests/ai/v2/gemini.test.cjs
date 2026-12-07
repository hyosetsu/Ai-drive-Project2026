'use strict';
require('tsx/cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const {createGeminiV2Generator,createV2GeminiClient,V2_GEMINI,AiV2BudgetError}=require('../../../src/apps/ai/v2/aiV2Gemini.ts');
const {initialContents,AiV2GenerationError}=require('../../../src/apps/ai/v2/aiV2Service.ts');
const {createInitialConversationHandler,createAdditionalConversationHandler}=require('../../../src/apps/ai/v2/aiV2Controller.ts');
const good=()=>({candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:' answer '}]}}]});
const options=()=>({signal:new AbortController().signal,timeoutMs:1000});
function fixture(config={}){
  const calls=[];let loaded=0;
  const generate=createGeminiV2Generator(async()=>{loaded++;return {models:{
    countTokens:async p=>{calls.push(['count',p]);if(config.countError)throw config.countError;if(config.countNever)return new Promise(()=>{});if(config.afterCount)config.afterCount();return {totalTokens:config.tokens===undefined?1:config.tokens};},
    generateContent:async p=>{calls.push(['generate',p]);if(config.error)throw config.error;if(config.never)return new Promise(()=>{});return config.response===undefined?good():config.response;},
  }}});
  return {generate,calls,loaded:()=>loaded};
}
test('SDK options and exact contents: one count then one generation, explicit bounds, no tools/continuation',async()=>{
  const f=fixture(),contents=[...initialContents('prior'),{role:'model',parts:[{text:'saved'}]},...initialContents('new')];
  assert.equal(await f.generate(contents,options()),'answer');assert.equal(f.loaded(),1);assert.deepEqual(f.calls.map(x=>x[0]),['count','generate']);
  for(const [,p]of f.calls){assert.equal(p.model,V2_GEMINI.model);assert.deepEqual(p.contents,contents);assert.equal(p.config.httpOptions.retryOptions.attempts,1);assert.ok(p.config.httpOptions.timeout<=1000);}
  const c=f.calls[1][1].config;assert.equal(c.automaticContinuation,false);assert.equal(c.maxOutputTokens,1024);assert.equal(c.candidateCount,1);assert.equal(c.tools,undefined);
});
for(const tokens of [0,8192])test('input token boundary accepted '+tokens,async()=>{const f=fixture({tokens});assert.equal(await f.generate(initialContents('q'),options()),'answer');});
test('8193 tokens rejected before generation without truncation',async()=>{const f=fixture({tokens:8193});await assert.rejects(f.generate(initialContents('q'),options()),e=>e instanceof AiV2BudgetError&&e.kind==='input');assert.equal(f.calls.length,1);});
for(const tokens of [undefined,null,-1,NaN,1.5,'1'])test('untrustworthy token count '+String(tokens)+' never generates',async()=>{const f=fixture({tokens:tokens===undefined?null:tokens});await assert.rejects(f.generate(initialContents('q'),options()),AiV2GenerationError);assert.equal(f.calls.length,1);});
test('UTF8 JSON byte cap exact boundary and one byte over, no provider load on excess',async()=>{
  const overhead=Buffer.byteLength(JSON.stringify(initialContents(''))),at=initialContents('x'.repeat(32768-overhead)),f=fixture();assert.equal(Buffer.byteLength(JSON.stringify(at)),32768);await f.generate(at,options());
  const g=fixture();await assert.rejects(g.generate(initialContents('x'.repeat(32769-overhead)),options()),AiV2BudgetError);assert.equal(g.loaded(),0);
});
for(const finish of ['MAX_TOKENS','CONTINUATION'])test('unfinished '+finish+' rejects even with nonempty text',async()=>{const r=good();r.candidates[0].finishReason=finish;const f=fixture({response:r});await assert.rejects(f.generate(initialContents('q'),options()),e=>e instanceof AiV2BudgetError&&e.kind==='output');assert.equal(f.calls.length,2);});
test('continuation token is never resumed',async()=>{const r=good();r.candidates[0].continuationToken='opaque';await assert.rejects(fixture({response:r}).generate(initialContents('q'),options()),AiV2BudgetError);});
for(const [name,response]of [
  ['missing candidate',{}],['missing finish',{candidates:[{content:{parts:[{text:'a'}]}}]}],
  ['blocked',{...good(),promptFeedback:{blockReason:'SAFETY'}}],['safety',{candidates:[{finishReason:'SAFETY'}]}],
  ['empty',{candidates:[{finishReason:'STOP',content:{parts:[{text:' '}]}}]}],
  ['NUL',{candidates:[{finishReason:'STOP',content:{parts:[{text:'a\0b'}]}}]}],
  ['surrogate',{candidates:[{finishReason:'STOP',content:{parts:[{text:'\ud800'}]}}]}],
  ['tool',{candidates:[{finishReason:'STOP',content:{parts:[{functionCall:{name:'x'}}]}}]}],
  ['multiple',{candidates:[...good().candidates,...good().candidates]}],
])test('unsafe output '+name+' is unavailable',async()=>{await assert.rejects(fixture({response}).generate(initialContents('q'),options()),e=>e instanceof AiV2GenerationError&&e.kind==='unavailable');});
test('only visible text persists, thought parts excluded and Unicode preserved',async()=>{const r=good();r.candidates[0].content.parts=[{text:'hidden',thought:true},{text:'日本'},{text:'😀'}];assert.equal(await fixture({response:r}).generate(initialContents('q'),options()),'日本😀');});
for(const phase of ['count','generation'])test(phase+' hangs are bounded and aborted',async()=>{const f=fixture(phase==='count'?{countNever:true}:{never:true});await assert.rejects(f.generate(initialContents('q'),{...options(),timeoutMs:15}),e=>e.kind==='timeout');assert.equal(f.calls.at(-1)[1].config.abortSignal.aborted,true);assert.equal(f.calls.length,phase==='count'?1:2);});
test('parent abort before load and while counting prevents generation',async()=>{const a=new AbortController();a.abort();const f=fixture();await assert.rejects(f.generate(initialContents('q'),{signal:a.signal,timeoutMs:100}),AiV2GenerationError);assert.equal(f.loaded(),0);const b=new AbortController(),g=fixture({afterCount:()=>b.abort()});await assert.rejects(g.generate(initialContents('q'),{signal:b.signal,timeoutMs:100}),AiV2GenerationError);assert.equal(g.calls.length,1);});
for(const status of [401,403,404,429,500,408,504])test('provider '+status+' sanitizes errors with no retries',async()=>{const f=fixture({error:{status,message:'credential-secret'}});await assert.rejects(f.generate(initialContents('q'),options()),e=>e instanceof AiV2GenerationError&&e.kind===([408,504].includes(status)?'timeout':'unavailable')&&!String(e).includes('secret'));assert.equal(f.calls.length,2);});
test('count failure prevents generation',async()=>{const f=fixture({countError:new Error('secret')});await assert.rejects(f.generate(initialContents('q'),options()),AiV2GenerationError);assert.equal(f.calls.length,1);});
test('missing key fails closed before SDK construction',async()=>{const prior=process.env.GEMINI_API_KEY;delete process.env.GEMINI_API_KEY;try{await assert.rejects(createV2GeminiClient(),AiV2GenerationError);}finally{if(prior!==undefined)process.env.GEMINI_API_KEY=prior;}});
test('default service dispatches to the provider after validation without changing contents',async()=>{
  const provider=require('../../../dist/src/apps/ai/v2/aiV2Gemini.js'),service=require('../../../dist/src/apps/ai/v2/aiV2Service.js');
  const original=provider.createGeminiV2Generator,f=fixture(),contents=initialContents('default path');
  provider.createGeminiV2Generator=()=>f.generate;
  try{assert.equal(await service.generateAiV2Answer(contents,options()),'answer');assert.deepEqual(f.calls[1][1].contents,contents);}finally{provider.createGeminiV2Generator=original;}
});
for(const kind of ['input','output'])for(const additional of [false,true])test((additional?'additional':'initial')+' budget '+kind+' API classification, no save and own lease release',async()=>{
  let saves=0,releases=0;const f=fixture(kind==='input'?{tokens:8193}:{response:{candidates:[{finishReason:'MAX_TOKENS',content:{parts:[{text:'partial'}]}}]}});
  const deps={generate:f.generate,save:async()=>{saves++;},acquire:async()=>({conversationId:'1',token:'self'}),release:async()=>{releases++;},load:async()=>[]};
  const res={locals:{prompt:'q',conversationId:'1'},status(n){this.http=n;return this},json(v){this.body=v;}};
  await (additional?createAdditionalConversationHandler(deps):createInitialConversationHandler(deps))({},res,()=>{});
  assert.equal(res.http,kind==='input'?422:503);assert.equal(res.body.error.code,kind==='input'?'CONTEXT_LIMIT_EXCEEDED':'AI_OUTPUT_LIMIT');assert.equal(res.body.error.saveState,'not_saved');assert.equal(saves,0);assert.equal(releases,additional?1:0);assert.equal(f.calls.length,kind==='input'?1:2);
});
