'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {setImmediate:tick}=require('node:timers/promises');
const source=fs.readFileSync('public/ai/v2/app.js','utf8');
const date='2026-12-07T00:00:00.000Z';
const conversation=(id,title='同じ名前')=>({id,title,createdAt:date});
const turn=(id,conversationId='1')=>({id,conversationId,prompt:'質問'+id,response:'回答'+id,createdAt:date});
const json=(items)=>new Response(JSON.stringify(items),{headers:{'Content-Type':'application/json'}});
const list=(items=[conversation('1'),conversation('2'),conversation('3')])=>json({success:true,items});
const history=(id='1',items=[turn('1',id)],processing=false)=>json({success:true,conversationId:id,items,processing});
const stopped=()=>new Response(JSON.stringify({success:false,error:{code:'DEMO_DISABLED'}}),{status:503,headers:{'Content-Type':'application/json'}});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function screen(fetcher){
  class Element{
    constructor(tag='div'){this.tag=tag;this.children=[];this.value='';this.hidden=false;this.disabled=false;this.dataset={};this.attributes={};this.events={};this.ownText='';}
    set textContent(v){this.ownText=v;this.children=[];}get textContent(){return this.ownText+this.children.map(c=>c.textContent).join('');}
    set innerHTML(_v){throw Error('HTML injection forbidden');}
    append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.ownText='';this.children=nodes;}
    setAttribute(k,v){this.attributes[k]=v;}
    addEventListener(k,fn){(this.events[k]??=[]).push(fn);}
    dispatch(k,event={}){if(k==='click'&&this.disabled)return;for(const fn of this.events[k]??[])fn(event);}
    querySelectorAll(tag){return this.children.flatMap(c=>[...(c.tag===tag?[c]:[]),...c.querySelectorAll(tag)]);}
  }
  const elements=new Map(),events={},calls=[],confirms=[];let confirm=true;
  const get=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
  const window={confirm(message){confirms.push(message);return confirm;},addEventListener(k,fn){events[k]=fn;}};
  vm.runInNewContext(source,{document:{getElementById:get,createElement:tag=>new Element(tag)},window,fetch:async(path,options)=>{calls.push({path,options});return fetcher(path,options);},AbortController,setTimeout,clearTimeout});
  return {get,calls,confirms,confirm:value=>{confirm=value;},event:(name,arg={})=>events[name](arg),buttons:()=>get('conversation-list').querySelectorAll('button'),choose:id=>get('conversation-list').querySelectorAll('button').find(b=>b.dataset.conversationId===id).dispatch('click'),draft:value=>{get('prompt').value=value;get('prompt').dispatch('input');}};
}
test('initial state disabled until successful list, same titles retain distinct IDs/dates and no automatic selection',async()=>{
  const gate=deferred(),s=screen(()=>gate.promise);assert.equal(s.get('prompt').disabled,true);assert.equal(s.get('new-conversation').disabled,true);gate.resolve(list());await tick();assert.equal(s.buttons().length,3);assert.match(s.buttons()[1].textContent,/ID 2/);assert.equal(s.get('prompt').disabled,false);assert.equal(s.get('question-submit').disabled,true);assert.equal(s.get('history-reload').disabled,true);assert.match(s.get('conversation-heading').textContent,/未保存/);assert.equal(s.calls.length,1);assert.equal(s.calls[0].options.cache,'no-store');assert.equal(s.calls[0].options.method,'GET');
});
test('new conversation creates no API/DB request; draft discard cancellation preserves selection and input',async()=>{
  const s=screen(p=>p.endsWith('turns')?history():list());await tick();s.choose('1');await tick();s.draft('下書き');s.confirm(false);const calls=s.calls.length;s.get('new-conversation').dispatch('click');assert.equal(s.get('prompt').value,'下書き');assert.equal(s.get('conversation-heading').textContent,'同じ名前');assert.equal(s.calls.length,calls);s.confirm(true);s.get('new-conversation').dispatch('click');assert.equal(s.calls.length,calls);assert.equal(s.get('prompt').value,'');assert.match(s.get('conversation-heading').textContent,/未保存/);
});
test('A/B/A switching clears prior history immediately and displays requested ID only',async()=>{
  const gate=deferred();let a=0;
  const s=screen(p=>!p.endsWith('turns')?list():p.includes('/2/')?history('2',[turn('22','2')]):++a===1?history('1',[turn('11')]):gate.promise);await tick();s.choose('1');await tick();assert.match(s.get('turn-list').textContent,/質問11/);s.choose('2');assert.equal(s.get('turn-list').textContent,'');await tick();assert.match(s.get('turn-list').textContent,/質問22/);s.choose('1');assert.equal(s.get('turn-list').textContent,'');gate.resolve(history('1',[turn('33')]));await tick();assert.match(s.get('turn-list').textContent,/質問33/);assert.equal(s.get('turn-list').textContent.includes('質問22'),false);
});
test('late A success and late A failure cannot overwrite B',async()=>{
  for(const failure of [false,true]){const gate=deferred(),s=screen(p=>!p.endsWith('turns')?list():p.includes('/1/')?gate.promise:history('2',[turn('22','2')]));await tick();s.choose('1');s.choose('2');await tick();gate.resolve(failure?new Response('bad',{status:503}):history('1',[turn('11')]));await tick();assert.match(s.get('turn-list').textContent,/質問22/);assert.equal(s.get('history-error').hidden,true);}
});
test('latest 20 descending API turns render oldest first without changing API payload',async()=>{
  const items=Array.from({length:20},(_,i)=>turn(String(21-i))),s=screen(p=>p.endsWith('turns')?history('1',items):list());await tick();s.choose('1');await tick();const rows=s.get('turn-list').children;assert.match(rows[0].textContent,/質問2AI/);assert.match(rows.at(-1).textContent,/質問21AI/);assert.equal(items[0].id,'21');
});
test('empty list and empty conversation are distinct valid states',async()=>{
  const empty=screen(()=>list([]));await tick();assert.match(empty.get('list-status').textContent,/まだありません/);assert.equal(empty.get('list-error').hidden,true);assert.equal(empty.get('new-conversation').disabled,false);
  const s=screen(p=>p.endsWith('turns')?history('1',[]):list());await tick();s.choose('1');await tick();assert.match(s.get('history-status').textContent,/保存済みのやり取りがありません/);assert.equal(s.get('history-error').hidden,true);
});
test('list failure is not empty state and manual reload recovers',async()=>{
  let n=0;const s=screen(()=>++n===1?Promise.reject(Error('private-secret')):list());await tick();assert.equal(s.get('list-error').hidden,false);assert.equal(s.get('prompt').disabled,true);assert.equal(s.get('conversations-reload').disabled,false);assert.equal(s.get('list-error').textContent.includes('secret'),false);s.get('conversations-reload').dispatch('click');await tick();assert.equal(s.get('list-error').hidden,true);assert.equal(s.buttons().length,3);
});
test('history failure clears old content, permits manual retry and never claims empty',async()=>{
  let n=0;const s=screen(p=>!p.endsWith('turns')?list():++n===1?new Response('bad',{status:503}):history());await tick();s.choose('1');await tick();assert.equal(s.get('history-error').hidden,false);assert.equal(s.get('history-status').textContent,'');assert.equal(s.get('history-reload').disabled,false);s.get('history-reload').dispatch('click');await tick();assert.equal(s.get('history-error').hidden,true);assert.equal(s.get('turn-list').children.length,1);
});
for(const [name,response]of [
  ['HTML login',()=>new Response('<html>login</html>')],['broken JSON',()=>new Response('{',{headers:{'Content-Type':'application/json'}})],
  ['wrong status',()=>new Response(JSON.stringify({success:true,items:[]}),{status:201,headers:{'Content-Type':'application/json'}})],
  ['numeric ID',()=>list([conversation(1)])],['duplicate IDs',()=>list([conversation('1'),conversation('1')])],['invalid title',()=>list([conversation('1','\0')])],
])test('untrusted list '+name+' is a fixed failure',async()=>{const s=screen(response);await tick();assert.equal(s.get('list-error').hidden,false);assert.equal(s.buttons().length,0);});
for(const [name,response]of [['wrong conversation',()=>history('2')],['missing processing',()=>json({success:true,conversationId:'1',items:[]})],['mixed turn',()=>history('1',[turn('1','2')])],['over 20',()=>history('1',Array.from({length:21},(_,i)=>turn(String(i+1))))]])test('untrusted history '+name+' is never displayed',async()=>{const s=screen(p=>p.endsWith('turns')?response():list());await tick();s.choose('1');await tick();assert.equal(s.get('history-error').hidden,false);assert.equal(s.get('turn-list').children.length,0);});
test('HTML/SQL and long text stay literal; no browser storage or URL restoration',async()=>{
  const attack='<img src=x onerror=alert(1)>',t=turn('1');t.prompt=attack;t.response="'; DROP TABLE ai_conversations; --\n"+'x'.repeat(5000);const s=screen(p=>p.endsWith('turns')?history('1',[t]):list([conversation('1',attack)]));await tick();s.choose('1');await tick();assert.ok(s.get('turn-list').textContent.includes(attack));assert.ok(s.get('turn-list').textContent.includes('DROP TABLE'));assert.equal(s.get('conversation-list').querySelectorAll('img').length,0);assert.doesNotMatch(source,/localStorage|sessionStorage|indexedDB|document\.cookie|location\./);
});
test('draft Unicode count, switch cancel, processing state and submit performs no POST',async()=>{
  const s=screen(p=>p.endsWith('turns')?history('1',[],true):list());await tick();s.choose('1');await tick();assert.match(s.get('history-status').textContent,/処理中/);s.draft(' \u200B😀日 \u200B');assert.equal(s.get('prompt-count').textContent,'2 / 2,000文字');s.confirm(false);const calls=s.calls.length;s.choose('2');assert.equal(s.calls.length,calls);assert.equal(s.get('prompt').value,' \u200B😀日 \u200B');let prevented=false;s.get('question-form').dispatch('submit',{preventDefault(){prevented=true;}});assert.equal(prevented,true);assert.equal(s.calls.length,calls);
});
test('initial and late DEMO_DISABLED erase all data/draft and cannot be undone by late success',async()=>{
  const initial=screen(stopped);await tick();assert.equal(initial.get('prompt').disabled,true);assert.match(initial.get('demo-status').textContent,/現在AI機能は利用できません/);
  const gate=deferred(),s=screen(p=>!p.endsWith('turns')?list():p.includes('/1/')?gate.promise:stopped());await tick();s.choose('1');s.choose('2');await tick();gate.resolve(history());await tick();assert.equal(s.buttons().length,0);assert.equal(s.get('turn-list').textContent,'');assert.equal(s.get('prompt').value,'');assert.equal(s.get('new-conversation').disabled,true);assert.equal(s.get('conversations-reload').disabled,true);
});
test('pagehide clears sensitive view and draft; bfcache restore rechecks list without auto-selection',async()=>{
  let stoppedNow=false;const s=screen(p=>stoppedNow?stopped():p.endsWith('turns')?history():list());await tick();s.choose('1');await tick();s.draft('private draft');s.event('pagehide');assert.equal(s.get('prompt').value,'');assert.equal(s.get('turn-list').textContent,'');assert.equal(s.buttons().length,0);assert.equal(s.get('prompt').disabled,true);s.event('pageshow',{persisted:true});await tick();assert.equal(s.buttons().length,3);assert.match(s.get('conversation-heading').textContent,/未保存/);stoppedNow=true;s.event('pagehide');s.event('pageshow',{persisted:true});await tick();assert.match(s.get('demo-status').textContent,/現在AI機能は利用できません/);
});
