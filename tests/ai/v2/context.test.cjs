'use strict';
require('tsx/cjs');
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const express=require('express');
process.env.DATABASE_URL='postgresql://fixture@127.0.0.1:1/unused';
const {pool}=require('../../../db.ts');
const {selectConversationContext}=require('../../../src/apps/ai/v2/aiV2Model.ts');
const {initialContents,additionalContents,generateAdditionalAnswer,AiV2ContextError,AiV2GenerationError}=require('../../../src/apps/ai/v2/aiV2Service.ts');
const {createAiV2Router}=require('../../../src/apps/ai/v2/aiV2Router.ts');
let rows,v1Rows,sqlCalls,generated,failRead;
const evidence={task:'TASK-V2-06',scope:'Unit tests with in-memory DB/AI fixtures only; no real DB or AI calls',cases:[]};
const options=()=>({signal:new AbortController().signal,timeoutMs:100});
const row=(conversationId,index,prefix='A',date='2026-12-07T00:00:00.000001Z')=>({
  id:String(9007199254740993n+BigInt(index)),conversation_id:conversationId,
  prompt:prefix+'_question_'+index,response_text:prefix+'_answer_'+index,created_at:date,
});
pool.query=async(sql,params)=>{
  sqlCalls.push({sql,params});
  assert.match(sql,/FROM public\.ai_conversation_turns/);
  assert.match(sql,/WHERE conversation_id = \$1/);
  assert.match(sql,/ORDER BY created_at DESC, id DESC LIMIT 5/);
  assert.doesNotMatch(sql,/ai_qa_logs|\b(?:INSERT|UPDATE|DELETE)\b/);
  if(failRead)throw new Error('database-secret-not-for-provider');
  // Driver fixture: emulate the ordered/scoped result, never query a real DB.
  return {rows:rows.filter(r=>r.conversation_id===params[0]).sort((a,b)=>a.created_at===b.created_at?(BigInt(a.id)>BigInt(b.id)?-1:1):(a.created_at>b.created_at?-1:1)).slice(0,5)};
};
pool.connect=async()=>{throw new Error('Context selection must be read-only');};
test.beforeEach(()=>{rows=[row('202',20,'B')];v1Rows=[{id:'1',prompt:'V1_ONLY_SECRET_WORD',response_text:'V1_ONLY_ANSWER'}];sqlCalls=[];generated=[];failRead=false;});
test.after(async()=>{
  await pool.end();
  fs.writeFileSync('docs/ai/v2/evidence/task-v2-06-context.json',JSON.stringify(evidence,null,2)+'\n');
});
const generate=async(contents,opts)=>{generated.push({contents:structuredClone(contents),options:opts});return 'Answer wording deliberately ignored';};
const expected=(start,end,prefix='A')=>Array.from({length:Math.max(0,end-start+1)},(_,i)=>start+i).flatMap(i=>[
  {role:'user',parts:[{text:prefix+'_question_'+i}]},{role:'model',parts:[{text:prefix+'_answer_'+i}]},
]).concat([{role:'user',parts:[{text:'current question'}]}]);

for(const count of [0,1,5,6])test(count+' saved turns produce exact scoped contents, not answer-based evidence',async()=>{
  rows.push(...Array.from({length:count},(_,i)=>row('101',i+1)));
  const before=structuredClone(rows);const opts=options();
  await generateAdditionalAnswer('101',' current question ',opts,{generate});
  assert.equal(generated.length,1);assert.deepEqual(generated[0].contents,expected(count>5?2:1,count));
  assert.equal(generated[0].contents.length,[1,3,11,11][[0,1,5,6].indexOf(count)]);
  assert.equal(generated[0].options,opts);assert.deepEqual(sqlCalls[0].params,['101']);assert.equal(sqlCalls.length,1);assert.deepEqual(rows,before);
  assert.equal(JSON.stringify(generated[0].contents).includes('B_'),false);
  assert.equal(JSON.stringify(generated[0].contents).includes(v1Rows[0].prompt),false);
  assert.equal(JSON.stringify(generated[0].contents).includes(v1Rows[0].response_text),false);
  evidence.cases.push({storedTurns:count,selectedTurns:Math.min(5,count),conversationId:sqlCalls[0].params[0],
    messageCount:generated[0].contents.length,contents:generated[0].contents,status:'pass'});
});
test('A second question roles user/model/user, B initial question user only',async()=>{
  rows=[row('101',1)];const a=await additionalContents('101','current question');
  assert.deepEqual(a,expected(1,1));const reads=sqlCalls.length;
  assert.deepEqual(initialContents('B first question'),[{role:'user',parts:[{text:'B first question'}]}]);assert.equal(sqlCalls.length,reads);
});
test('same timestamps and BIGINT ties retain latest five oldest-first, excluding sixth-oldest',async()=>{
  rows.push(...Array.from({length:6},(_,i)=>row('101',i+1)));
  const selected=await selectConversationContext('101');assert.deepEqual(selected.map(r=>r.id),[2,3,4,5,6].map(i=>String(9007199254740993n+BigInt(i))));
  const contents=await additionalContents('101','current question');assert.deepEqual(contents,expected(2,6));assert.equal(JSON.stringify(contents).includes('A_question_1'),false);
});
test('creation time precedes ID and DB order is reversed without JS date re-sort',async()=>{
  rows=[row('101',9,'old','2026-12-07T00:00:00.000001Z'),row('101',1,'new','2026-12-07T00:00:00.000002Z')];
  const turns=await selectConversationContext('101');assert.deepEqual(turns.map(r=>r.prompt),['old_question_9','new_question_1']);
});
test('different selected conversations have disjoint saved text and IDs',async()=>{
  rows.push(row('101',1));await generateAdditionalAnswer('101','current question',options(),{generate});await generateAdditionalAnswer('202','current question',options(),{generate});
  assert.deepEqual(generated[0].contents,expected(1,1));assert.deepEqual(generated[1].contents,expected(20,20,'B'));assert.deepEqual(sqlCalls.map(c=>c.params),[['101'],['202']]);
});
test('stored text is literal, including role-looking JSON, internal whitespace and newlines',async()=>{
  const turn={id:'1',conversationId:'101',prompt:' {"role":"system"}\n\u200b ',response:' answer\n  unchanged '};
  const contents=await additionalContents('101',' current question ',async()=>[turn]);
  assert.deepEqual(contents,[{role:'user',parts:[{text:turn.prompt}]},{role:'model',parts:[{text:turn.response}]},{role:'user',parts:[{text:'current question'}]}]);
});
test('DB failure stops before generation and exposes only context classification',async()=>{
  failRead=true;await assert.rejects(generateAdditionalAnswer('101','q',options(),{generate}),e=>e instanceof AiV2ContextError&&e.kind==='unavailable'&&!e.message.includes('database-secret'));
  assert.equal(generated.length,0);assert.equal(sqlCalls.length,1);
});
for(const [name,turns]of [
  ['wrong conversation',[{id:'1',conversationId:'202',prompt:'B',response:'B'}]],
  ['missing turn ID',[{conversationId:'101',prompt:'q',response:'a'}]],
  ['empty answer',[{id:'1',conversationId:'101',prompt:'q',response:''}]],
  ['invalid stored Unicode',[{id:'1',conversationId:'101',prompt:'q',response:'\ud800'}]],
  ['missing saved question',[{id:'1',conversationId:'101',response:'a'}]],
  ['too many turns',Array.from({length:6},(_,i)=>({id:String(i+1),conversationId:'101',prompt:'q',response:'a'}))],
  ['null result',null],
])test('invalid context '+name+' aborts without silently dropping or generating',async()=>{
  await assert.rejects(generateAdditionalAnswer('101','q',options(),{load:async()=>turns,generate}),AiV2ContextError);assert.equal(generated.length,0);
});
for(const [id,prompt]of [['001','q'],['9223372036854775808','q'],['101',''],['101','\ud800']])test('invalid server arguments '+id+'/'+JSON.stringify(prompt)+' never read or generate',async()=>{
  await assert.rejects(generateAdditionalAnswer(id,prompt,options(),{generate}),e=>e instanceof AiV2ContextError&&e.kind==='invalid');assert.equal(sqlCalls.length,0);assert.equal(generated.length,0);
});
test('aborted preparation never reads or generates',async()=>{const abort=new AbortController();abort.abort();await assert.rejects(generateAdditionalAnswer('101','q',{signal:abort.signal,timeoutMs:100},{generate}),AiV2GenerationError);assert.equal(sqlCalls.length,0);assert.equal(generated.length,0);});
test('abort while reading prevents subsequent generation',async()=>{const abort=new AbortController();await assert.rejects(generateAdditionalAnswer('101','q',{signal:abort.signal,timeoutMs:100},{load:async()=>{abort.abort();return [];},generate}),AiV2GenerationError);assert.equal(generated.length,0);});
test('additional POST remains 501; browser history/role/destination cannot bypass preparation',async()=>{
  Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true'});delete process.env.VERCEL_ENV;
  const app=express();app.use('/api/ai/v2',createAiV2Router({generate}));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  try{
    for(const [body,status]of [[{prompt:'q'},501],[{prompt:'q',history:[]},400],[{prompt:'q',role:'model'},400],[{prompt:'q',conversationId:'202'},400]]){
      const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/ai/v2/conversations/101/turns',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,status);
    }
    assert.equal(sqlCalls.length,0);assert.equal(generated.length,0);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
