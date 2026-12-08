'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {setImmediate:tick}=require('node:timers/promises');
const {screen}=require('./ui-fixture.cjs');
const date='2026-12-08T00:00:00.000Z';
const c=id=>({id,title:'会話'+id,createdAt:date});
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
const failure=(code='SAVE_FAILED',status=503,saveState='not_saved')=>reply({success:false,error:{code,saveState,requestId:'fixture-request',message:'PRIVATE_SERVER_ERROR'}},status);
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const flush=async()=>{for(let i=0;i<6;i++)await tick();};
function backend(){
  const a={conversations:[c('1'),c('2')],turns:{'1':[],'2':[]},processing:false,listFailure:false,historyFailure:false,posts:0,post:null};let next=3,turn=1;
  a.commit=(path,options)=>{const prompt=JSON.parse(options.body).prompt,id=path.endsWith('/turns')?path.split('/').at(-2):String(next++),item={id:String(turn++),conversationId:id,prompt,response:'<b>平文の回答</b>',createdAt:date};let conversation;if(!a.turns[id]){conversation={...c(id),title:Array.from(prompt).slice(0,40).join('')};a.conversations.unshift(conversation);a.turns[id]=[];}a.turns[id].unshift(item);return reply({success:true,...(conversation?{conversation}:{}),item},201);};
  a.fetch=async(path,options)=>{
    if(options.method==='POST'){a.posts++;return a.post?a.post(path,options):a.commit(path,options);}
    if(!path.endsWith('/turns'))return a.listFailure?failure('CONVERSATIONS_UNAVAILABLE'):reply({success:true,items:a.conversations});
    const id=path.split('/').at(-2);return a.historyFailure?failure('HISTORY_UNAVAILABLE'):reply({success:true,conversationId:id,processing:a.processing,items:a.turns[id]??[]});
  };
  return a;
}
async function setup(options={}){const api=backend(),s=screen(api.fetch,options);await flush();return {api,s};}
async function selected(s,id='1'){s.choose(id);await flush();}
test('initial 201 sends normalized prompt only, selects saved ID and refreshes without a second POST',async()=>{
  const {api,s}=await setup();s.draft(' \u200B😀質問\n内部の空白 \u200B');s.submit();await flush();assert.equal(api.posts,1);const post=s.calls.find(x=>x.options.method==='POST');assert.equal(post.path,'/api/ai/v2/conversations');assert.deepEqual(JSON.parse(post.options.body),{prompt:'😀質問\n内部の空白'});assert.equal(post.options.cache,'no-store');assert.match(s.get('conversation-meta').textContent,/ID 3/);assert.equal(s.get('prompt').value,'');assert.match(s.get('turn-list').textContent,/<b>平文の回答<\/b>/);assert.match(s.get('submit-status').textContent,/保存が完了/);assert.equal(s.get('unknown-save').hidden,true);
});
test('additional 201 uses fixed conversation ID and appends one turn',async()=>{const {api,s}=await setup();await selected(s);s.draft('追加質問');s.submit();await flush();assert.equal(api.posts,1);assert.equal(s.calls.find(x=>x.options.method==='POST').path,'/api/ai/v2/conversations/1/turns');assert.equal(api.conversations.length,2);assert.equal(api.turns['1'].length,1);});
for (const targetStillListed of [true, false]) {
  test('list recovery keeps the follow-up bound to its conversation (target listed: ' + targetStillListed + ')', async () => {
    const {api,s}=await setup();
    await selected(s);
    s.draft('追加質問の下書き');

    api.listFailure=true;
    s.get('conversations-reload').dispatch('click');
    await flush();
    assert.equal(s.get('list-error').hidden,false);
    assert.match(s.get('conversation-meta').textContent,/ID 1/);
    assert.equal(s.get('prompt').value,'追加質問の下書き');
    assert.equal(s.get('question-submit').disabled,true);
    s.submit();
    assert.equal(api.posts,0);

    api.listFailure=false;
    if (!targetStillListed) api.conversations=api.conversations.filter(item=>item.id!=='1');
    s.get('conversations-reload').dispatch('click');
    await flush();
    assert.equal(s.get('list-error').hidden,true);
    if (!targetStillListed) {
      assert.equal(s.get('prompt').value,'');
      assert.equal(s.get('question-submit').disabled,true);
      s.submit();
      assert.equal(api.posts,0);
      return;
    }
    assert.match(s.get('conversation-meta').textContent,/ID 1/);
    assert.equal(s.get('prompt').value,'追加質問の下書き');
    assert.equal(s.get('question-submit').disabled,false);
    s.submit();
    await flush();
    const posts=s.calls.filter(call=>call.options.method==='POST');
    assert.deepEqual(posts.map(call=>call.path),['/api/ai/v2/conversations/1/turns']);
    assert.equal(api.turns['1'][0].prompt,'追加質問の下書き');
    assert.equal(api.conversations.length,2);
  });
}
test('rapid submits and programmatic switch/new/reload while pending cause one POST and no extra GET',async()=>{
  const {api,s}=await setup(),gate=deferred();await selected(s);api.post=()=>gate.promise;s.draft('q');const before=s.calls.length;s.submit();s.submit();s.choose('2');s.get('new-conversation').dispatch('click');s.get('conversations-reload').dispatch('click');assert.equal(api.posts,1);assert.equal(s.calls.length,before+1);assert.equal(s.get('prompt').disabled,true);assert.equal(s.get('question-submit').disabled,true);assert.ok(s.buttons().every(b=>b.disabled));gate.resolve(failure());await flush();assert.equal(s.get('prompt').disabled,false);assert.equal(s.get('prompt').value,'q');assert.equal(s.get('question-submit').disabled,false);
});
for(const prompt of ['', ' \u200B\n', 'x'.repeat(2001), '\0', '\ud800'])test('invalid client question '+JSON.stringify(prompt).slice(0,35)+' never POSTs',async()=>{const {api,s}=await setup();s.draft(prompt);s.submit();await flush();assert.equal(api.posts,0);assert.equal(s.get('question-submit').disabled,true);assert.equal(s.get('submit-error').hidden,false);});
for(const prompt of ['😀','😀'.repeat(2000)])test('valid Unicode boundary '+Array.from(prompt).length+' posts once',async()=>{const {api,s}=await setup();api.post=()=>failure();s.draft(prompt);assert.equal(s.get('question-submit').disabled,false);s.submit();await flush();assert.equal(api.posts,1);assert.equal(JSON.parse(s.calls.find(x=>x.options.method==='POST').options.body).prompt,prompt);});
for(const [code,status]of [['AI_UNAVAILABLE',503],['SAVE_FAILED',503],['CONTEXT_LIMIT_EXCEEDED',422],['AI_OUTPUT_LIMIT',503],['AI_TIMEOUT',504],['REQUEST_TIMEOUT',504]])test('confirmed '+code+' preserves input, restores edits, no automatic retry',async()=>{
  const {api,s}=await setup();await selected(s);api.post=()=>failure(code,status);s.draft(' original ');s.submit();await flush();assert.equal(api.posts,1);assert.equal(s.get('prompt').value,' original ');assert.equal(s.get('prompt').disabled,false);assert.equal(s.get('unknown-save').hidden,true);assert.match(s.get('submit-status').textContent,/保存されていません/);assert.equal(s.get('submit-error').textContent.includes('PRIVATE'),false);s.draft('修正');assert.equal(s.get('question-submit').disabled,false);api.post=null;s.submit();await flush();assert.equal(api.posts,2);assert.equal(api.turns['1'].length,1);
});
for(const [name,response]of [
  ['network',()=>Promise.reject(Error('PRIVATE_NETWORK'))],['HTML',()=>new Response('<html>private</html>')],['broken JSON',()=>new Response('{',{headers:{'Content-Type':'application/json'}})],
  ['unknown commit',()=>failure('SAVE_RESULT_UNKNOWN',503,'unknown')],['unavailable state',()=>failure('CONVERSATION_STATE_UNAVAILABLE',503,'unknown')],
  ['missing save state',()=>reply({success:false,error:{code:'SAVE_FAILED',requestId:'fixture-request'}},503)],['wrong status',()=>failure('SAVE_FAILED',500)],['unclassified',()=>failure('INTERNAL_ERROR',500)],
  ['broken success',()=>reply({success:true,item:{}},201)],['200 success',()=>reply({success:true},200)],
])test(name+' is unknown and cannot immediately submit again',async()=>{
  const {api,s}=await setup();api.post=response;s.draft('保持する質問');s.submit();await flush();assert.equal(api.posts,1);assert.equal(s.get('unknown-save').hidden,false);assert.equal(s.get('prompt').value,'保持する質問');assert.equal(s.get('question-submit').disabled,true);s.submit();await flush();assert.equal(api.posts,1);
});
test('AC01/02/03: committed first response lost, list check finds saved conversation, selection resumes it without removing warning',async()=>{
  const {api,s}=await setup();api.post=(path,options)=>{api.commit(path,options);throw Error('response lost after commit');};s.draft('saved but unknown');s.submit();await flush();assert.equal(api.turns['3'].length,1);assert.equal(s.get('unknown-save').hidden,false);assert.match(s.get('unknown-guide').textContent,/会話一覧/);s.get('unknown-list').dispatch('click');await flush();assert.ok(s.buttons().some(b=>b.dataset.conversationId==='3'));s.choose('3');await flush();assert.match(s.get('turn-list').textContent,/saved but unknown/);assert.equal(s.get('unknown-save').hidden,false);assert.equal(api.posts,1);
});
test('AC04/05: initial unknown, list success without a match never declares failure; cancel risk confirmation makes zero API calls',async()=>{
  const {api,s}=await setup();api.post=()=>Promise.reject(Error('cut'));s.draft('q');s.submit();await flush();s.get('unknown-list').dispatch('click');await flush();s.get('new-conversation').dispatch('click');s.draft('new q');assert.equal(s.get('unknown-save').hidden,false);s.confirm(false);const calls=s.calls.length;s.submit();await flush();assert.equal(s.calls.length,calls);assert.equal(api.posts,1);assert.match(s.confirms.at(-1),/重複/);assert.equal(s.get('unknown-save').hidden,false);s.confirm(true);api.post=null;s.submit();await flush();assert.equal(api.posts,2);assert.equal(s.get('unknown-save').hidden,true);
});
test('AC06: additional unknown requires target history and processing false; switching/new never bypasses it',async()=>{
  const {api,s}=await setup();await selected(s);api.post=()=>failure('SAVE_RESULT_UNKNOWN',503,'unknown');s.draft('q');s.submit();await flush();assert.match(s.get('unknown-guide').textContent,/会話ID 1/);api.processing=true;s.get('unknown-history').dispatch('click');await flush();assert.equal(s.get('question-submit').disabled,true);s.submit();assert.equal(api.posts,1);s.get('new-conversation').dispatch('click');s.draft('new');s.submit();assert.equal(api.posts,1);assert.equal(s.get('unknown-save').hidden,false);api.processing=false;s.get('unknown-history').dispatch('click');await flush();assert.match(s.get('conversation-meta').textContent,/ID 1/);s.draft('checked');s.confirm(false);const calls=s.calls.length;s.submit();await flush();assert.equal(s.calls.length,calls);s.confirm(true);api.post=null;s.submit();await flush();assert.equal(api.posts,2);
});
test('failed recovery GET cannot qualify unknown additional for submission',async()=>{const {api,s}=await setup();await selected(s);api.post=()=>Promise.reject(Error());s.draft('q');s.submit();await flush();api.historyFailure=true;s.get('unknown-history').dispatch('click');await flush();assert.equal(s.get('unknown-save').hidden,false);assert.equal(s.get('question-submit').disabled,true);assert.equal(s.get('history-error').hidden,false);assert.equal(api.posts,1);});
test('busy definitive failure blocks additional until latest history reports processing false',async()=>{const {api,s}=await setup();await selected(s);api.post=()=>failure('CONVERSATION_BUSY',409);s.draft('q');s.submit();await flush();assert.equal(s.get('unknown-save').hidden,true);assert.equal(s.get('question-submit').disabled,true);api.processing=true;s.get('history-reload').dispatch('click');await flush();assert.equal(s.get('question-submit').disabled,true);api.processing=false;s.get('history-reload').dispatch('click');await flush();assert.equal(s.get('question-submit').disabled,false);assert.equal(api.posts,1);});
test('success survives list/history refresh failures, saved answer retained, no unknown or retry',async()=>{
  const {api,s}=await setup();api.post=(p,o)=>{const r=api.commit(p,o);api.listFailure=true;api.historyFailure=true;return r;};s.draft('q');s.submit();await flush();assert.equal(api.posts,1);assert.match(s.get('submit-status').textContent,/保存が完了/);assert.equal(s.get('unknown-save').hidden,true);assert.match(s.get('turn-list').textContent,/<b>平文の回答/);assert.equal(s.get('prompt').value,'');assert.equal(s.get('list-error').hidden,false);assert.equal(s.get('history-error').hidden,false);assert.equal(s.get('question-submit').disabled,true);
});
test('45s configured timer aborts a noncooperative fetch, unknown state retained and late success ignored',async()=>{
  const {api,s}=await setup({manualPostTimer:true}),gate=deferred();api.post=()=>gate.promise;s.draft('q');s.submit();assert.equal(s.postTimerCount(),1);s.expirePost();await flush();const post=s.calls.find(c=>c.options.method==='POST');assert.equal(post.options.signal.aborted,true);assert.equal(s.get('unknown-save').hidden,false);assert.equal(s.get('prompt').disabled,false);gate.resolve(api.commit(post.path,post.options));await flush();assert.match(s.get('conversation-heading').textContent,/未保存/);assert.equal(s.get('unknown-save').hidden,false);assert.equal(api.posts,1);assert.equal(s.postTimerCount(),0);
});
test('pagehide aborts submission; restored screen cannot be changed by old success',async()=>{
  const {api,s}=await setup(),gate=deferred();api.post=()=>gate.promise;s.draft('q');s.submit();const post=s.calls.find(c=>c.options.method==='POST');s.event('pagehide');s.event('pageshow',{persisted:true});await flush();await selected(s,'2');gate.resolve(api.commit(post.path,post.options));await flush();assert.equal(post.options.signal.aborted,true);assert.match(s.get('conversation-meta').textContent,/ID 2/);assert.equal(s.get('prompt').value,'');assert.equal(s.get('submit-status').textContent,'');
});
test('stale GET stop during POST erases data and late POST cannot reopen the screen',async()=>{
  const api=backend(),old=deferred(),post=deferred();const s=screen((p,o)=>o.method==='GET'&&p.endsWith('/1/turns')?old.promise:api.fetch(p,o));await flush();s.choose('1');s.choose('2');await flush();api.post=()=>post.promise;s.draft('q');s.submit();old.resolve(failure('DEMO_DISABLED'));await flush();assert.equal(s.get('prompt').disabled,true);assert.equal(s.get('prompt').value,'');assert.equal(s.buttons().length,0);const sent=s.calls.find(x=>x.options.method==='POST');post.resolve(api.commit(sent.path,sent.options));await flush();assert.equal(s.buttons().length,0);assert.equal(s.get('unknown-save').hidden,true);assert.match(s.get('demo-status').textContent,/現在AI機能は利用できません/);
});
