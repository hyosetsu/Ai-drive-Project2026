'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {once}=require('node:events'),{createHash}=require('node:crypto'),{Client}=require('pg'),{Server}=require('node:http');
const {screen}=require('./ui-fixture.cjs');require('dotenv').config({quiet:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const until=async check=>{const end=Date.now()+15000;while(!check()){if(Date.now()>end)throw Error('UI verification deadline');await wait(20);}};
test('TASK-V2-11 compiled app, UI, isolated DB and existing app regressions',{
  skip:process.env.AI_V2_DB_TEST_ENABLED!=='true'?'Explicit isolated DB opt-in required':false,timeout:120000,
},async t=>{
  const report={task:'TASK-V2-11',status:'incomplete',checks:[],startedAt:new Date().toISOString(),realAiCalls:0};
  const owned={conversations:new Set(),qa:new Set(),todos:new Set()};let reader,pool,server,originalConnect,originalV1,originalV2;
  let mode='normal',answer='模擬回答',calls=[],v1Calls=0,outage=false,countCalls=0;const errors=[];
  const originalError=console.error;
  const verify=async(name,fn)=>{let failed=false;await t.test(name,async()=>{try{await fn();report.checks.push({name,status:'pass'});}catch{failed=true;report.checks.push({name,status:'fail'});throw Error('Full-flow check failed: '+name);}});if(failed)throw Error('Stop after failed full-flow check');};
  const snapshot=async()=>{const result={};for(const table of ['ai_qa_logs','todo_tasks','products','ai_conversations','ai_conversation_turns']){const rows=(await reader.query('SELECT * FROM public.'+table+' ORDER BY id')).rows;result[table]={count:rows.length,sha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};}return result;};
  try{
    const url=new URL(process.env.DATABASE_URL);assert.equal(url.hostname,process.env.V1_BASELINE_DB_HOST);assert.equal(url.pathname,'/ai_v2_development');assert.equal(process.env.V1_BASELINE_ISOLATION_CONFIRMED,'true');
    reader=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000,query_timeout:10000});await reader.connect();report.before=await snapshot();assert.equal(report.before.ai_conversations.count,0);assert.equal(report.before.ai_conversation_turns.count,0);
    ({pool}=require('../../../dist/db.js'));originalConnect=pool.connect;
    const v1=require('../../../dist/src/apps/ai/aiService.js'),v2=require('../../../dist/src/apps/ai/v2/aiV2Service.js');
    originalV1=v1.generateAiAnswer;originalV2=v2.generateAiV2Answer;
    const {createGeminiV2Generator}=require('../../../dist/src/apps/ai/v2/aiV2Gemini.js');
    const generate=createGeminiV2Generator(async()=>({models:{countTokens:async()=>{countCalls++;return {totalTokens:mode==='input-limit'?8193:10};},generateContent:async()=>{
      if(mode==='ai-failure')throw Error('PRIVATE_AI_FAILURE');
      return {candidates:[{finishReason:mode==='output-limit'?'MAX_TOKENS':'STOP',content:{parts:[{text:mode==='invalid-answer'?'bad\0answer':answer}]}}]};
    }}}));
    v1.generateAiAnswer=async()=>{v1Calls++;return 'V1-only fixture answer';};
    v2.generateAiV2Answer=async(contents,options)=>{calls.push(structuredClone(contents));return generate(contents,options);};
    Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true',AI_DEMO_ENABLED:'true'});for(const key of Object.keys(process.env))if(key.startsWith('VERCEL'))delete process.env[key];
    console.error=(...args)=>errors.push(args.length);
    const listen = Server.prototype.listen;
    Server.prototype.listen = function (_port, _host, callback) {
      server = listen.call(this, 0, '127.0.0.1', callback);
      return server;
    };
    try{require('../../../dist/index.js');}finally{Server.prototype.listen=listen;}
    await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port,root='/api/ai/v2/conversations';
    const capture=async(path,options={})=>{
      const response=await fetch(origin+path,{...options,signal:options.signal??AbortSignal.timeout(15000)});
      if(options.method==='POST'&&response.status===201){const data=await response.clone().json();if(path===root&&data.conversation?.id)owned.conversations.add(data.conversation.id);if(path==='/api/ai/ask')owned.qa.add(data.data.id);if(path==='/api/v1/todos')owned.todos.add(data.data.id);}
      return response;
    };
    const send=async(path,method='GET',body)=>{const r=await capture(path,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});const text=await r.text();let json;try{json=JSON.parse(text);}catch{}return {http:r.status,text,json,cache:r.headers.get('cache-control')};};
    const ui=()=>screen(capture),settled=s=>!s.get('prompt').disabled&&s.get('list-error').hidden;
    let primary;
    await verify('UI initial and additional POST -> actual API/DB -> rendered answers',async()=>{
      const s=ui();await until(()=>settled(s));s.draft('完全経路の初回');s.submit();await until(()=>s.get('submit-status').textContent.includes('保存が完了')&&!s.get('prompt').disabled);primary=[...owned.conversations][0];assert.ok(primary);assert.equal((await reader.query('SELECT count(*)::int AS n FROM public.ai_conversation_turns WHERE conversation_id=$1',[primary])).rows[0].n,1);
      s.draft('完全経路の追加');s.submit();await until(()=>s.get('turn-list').children.length===2&&!s.get('prompt').disabled);assert.equal(calls.at(-1).length,3);assert.equal(calls.at(-1)[0].parts[0].text,'完全経路の初回');assert.equal((await reader.query('SELECT count(*)::int AS n FROM public.ai_conversations')).rows[0].n,1);
    });
    await verify('reload is unselected; stored conversation can be selected and extended',async()=>{
      const s=ui();await until(()=>settled(s));assert.match(s.get('conversation-heading').textContent,/未保存/);s.choose(primary);await until(()=>s.get('turn-list').children.length===2);s.draft('再読み込み後の追加');s.submit();await until(()=>s.get('turn-list').children.length===3&&!s.get('prompt').disabled);
    });
    await verify('40-codepoint titles, collapsed whitespace, three identical titles, one generation per POST',async()=>{
      const q='  '+ '😀'.repeat(40)+'\n '+ '尾'.repeat(5)+'  ',before=calls.length;const ids=[];
      for(let i=0;i<3;i++){const r=await send(root,'POST',{prompt:q});assert.equal(r.http,201);ids.push(r.json.conversation.id);assert.equal(Array.from(r.json.conversation.title).length,40);assert.equal(r.json.conversation.title,'😀'.repeat(40));}
      assert.equal(calls.length-before,3);assert.equal(new Set(ids).size,3);const r=await send(root);assert.equal(r.json.items.filter(x=>ids.includes(x.id)).length,3);
      const spaced=await send(root,'POST',{prompt:' aa\n\tbb   cc '});assert.equal(spaced.json.conversation.title,'aa bb cc');
    });
    await verify('SQL and HTML payloads round-trip literally through API, DB and UI',async()=>{
      const attack="'; DROP TABLE ai_conversations; -- <img src=x onerror=alert(1)>";answer='<script>alert("not executed")</script>\n'+'長文'.repeat(300);
      const r=await send(root,'POST',{prompt:attack});assert.equal(r.http,201);const id=r.json.conversation.id,row=(await reader.query('SELECT prompt,response_text FROM public.ai_conversation_turns WHERE conversation_id=$1',[id])).rows[0];assert.equal(row.prompt,attack);assert.equal(row.response_text,answer);assert.ok((await send(root)).json.items.some(x=>x.id===id));
      const s=ui();await until(()=>settled(s));s.choose(id);await until(()=>s.get('turn-list').children.length===1);assert.ok(s.get('turn-list').textContent.includes(attack));assert.ok(s.get('turn-list').textContent.includes(answer));assert.equal(s.get('turn-list').querySelectorAll('script').length,0);assert.equal(s.get('turn-list').querySelectorAll('img').length,0);const n=calls.length;assert.equal((await send(root+"/1%27%20OR%201=1/turns")).http,400);assert.equal(calls.length,n);answer='模擬回答';
    });
    await verify('six saved turns -> latest five contents, no B/V1 mixture and no DB truncation',async()=>{
      const a=(await reader.query("INSERT INTO public.ai_conversations(title) VALUES('context fixture A') RETURNING id")).rows[0].id;owned.conversations.add(a);
      for(let i=1;i<=6;i++)await reader.query('INSERT INTO public.ai_conversation_turns(conversation_id,prompt,response_text,created_at) VALUES($1,$2,$3,$4)',[a,'context-A-q'+i,'context-A-a'+i,new Date(Date.UTC(2026,11,8,0,i))]);
      const r=await send(root+'/'+a+'/turns','POST',{prompt:'context-current'});assert.equal(r.http,201);const content=calls.at(-1);assert.equal(content.length,11);assert.deepEqual(content.slice(0,10).map(x=>x.parts[0].text),Array.from({length:5},(_,i)=>['context-A-q'+(i+2),'context-A-a'+(i+2)]).flat());assert.equal(content.at(-1).parts[0].text,'context-current');assert.equal((await reader.query('SELECT count(*)::int AS n FROM public.ai_conversation_turns WHERE conversation_id=$1',[a])).rows[0].n,7);
    });
    for(const [label,expected]of [['input-limit','CONTEXT_LIMIT_EXCEEDED'],['output-limit','AI_OUTPUT_LIMIT'],['invalid-answer','AI_UNAVAILABLE'],['ai-failure','AI_UNAVAILABLE']])await verify('UI '+label+' preserves input/DB and recovers through normal submit',async()=>{
      const s=ui();await until(()=>settled(s));s.choose(primary);await until(()=>s.get('turn-list').children.length>=3);const before=(await reader.query('SELECT count(*)::int AS n FROM public.ai_conversation_turns WHERE conversation_id=$1',[primary])).rows[0].n;mode=label;s.draft('障害後に修正する質問');s.submit();await until(()=>!s.get('submit-error').hidden&&!s.get('prompt').disabled);assert.equal(s.get('prompt').value,'障害後に修正する質問');assert.equal(s.get('unknown-save').hidden,true);assert.equal((await reader.query('SELECT count(*)::int AS n FROM public.ai_conversation_turns WHERE conversation_id=$1',[primary])).rows[0].n,before);assert.equal((await reader.query('SELECT processing_token FROM public.ai_conversations WHERE id=$1',[primary])).rows[0].processing_token,null);assert.equal(s.get('submit-error').textContent.includes('PRIVATE'),false);mode='normal';s.draft('修正して再開 '+expected);s.submit();await until(()=>s.get('submit-status').textContent.includes('保存が完了')&&!s.get('prompt').disabled);
    });
    await verify('actual read acquisition failure -> 503/UI error; recovery is manual and not empty',async()=>{
      pool.connect=function(...args){if(outage)return Promise.reject(Error('PRIVATE_DB_FAILURE'));return originalConnect.apply(pool,args);};outage=true;const s=ui();await until(()=>!s.get('list-error').hidden);assert.equal(s.buttons().length,0);assert.equal(s.get('prompt').disabled,true);outage=false;s.get('conversations-reload').dispatch('click');await until(()=>settled(s));assert.ok(s.buttons().length>0);pool.connect=originalConnect;
    });
    await verify('served V2 assets are no-store and never expose env, credentials, DB source or SDK',async()=>{
      for(const p of ['/ai/v2','/ai/v2/','/ai/v2/index.html','/ai/v2/app.js','/ai/v2/style.css']){const r=await send(p);assert.equal(r.http,200);assert.equal(r.cache,'no-store');assert.equal(/AIza[\w-]{20,}|postgres(?:ql)?:\/\//.test(r.text),false);if(process.env.GEMINI_API_KEY)assert.equal(r.text.includes(process.env.GEMINI_API_KEY),false);}
      for(const p of ['/.env','/db.ts','/src/apps/ai/v2/aiV2Gemini.ts'])assert.equal((await send(p)).http,404);
      assert.equal(errors.length,0);assert.equal(fs.readFileSync('public/ai/v2/app.js','utf8').includes('localStorage'),false);
    });
    for(const condition of ['normal','ai-failure','stopped'])await verify('real V1/TOP/TODO/DB/products regression after V2 '+condition,async()=>{
      mode=condition==='ai-failure'?'ai-failure':'normal';process.env.AI_V2_DEMO_ENABLED=condition==='stopped'?'false':'true';const v2Result=await send(root,'POST',{prompt:'regression boundary'});assert.equal(v2Result.http,condition==='normal'?201:503);
      for(const p of ['/','/todo','/ai','/ai/','/db-sample'])assert.equal((await send(p)).http,200);assert.equal((await send('/api/db-check')).json.database,'connected');
      const qa=await send('/api/ai/ask','POST',{question:'V1-only regression fixture '+condition});assert.equal(qa.http,201);assert.equal(qa.json.data.response,'V1-only fixture answer');assert.equal((await send('/api/ai/history')).json.items[0].id,qa.json.data.id);
      const todo=await send('/api/v1/todos','POST',{title:'TASK11 disposable TODO'});assert.equal(todo.http,201);const id=todo.json.data.id;assert.equal((await send('/api/v1/todos/'+id,'PATCH',{completed:true})).json.data.completed,true);assert.ok((await send('/api/v1/todos')).json.data.some(x=>x.id===id&&x.completed));assert.equal((await send('/api/v1/todos/'+id,'DELETE')).http,204);owned.todos.delete(id);
    });
    await verify('V1 stop still bypasses generation and V2 cannot enable it',async()=>{process.env.AI_DEMO_ENABLED='false';process.env.AI_V2_DEMO_ENABLED='true';const n=v1Calls;assert.equal((await send('/api/ai/ask','POST',{question:'not generated'})).http,503);assert.equal((await send('/api/ai/history')).http,503);assert.equal(v1Calls,n);});
    report.v2GenerationEntries=calls.length;report.mockTokenCounts=countCalls;report.v1MockGenerations=v1Calls;report.loggedRawErrors=errors.length;report.status='pass';
  }catch{report.status='fail';throw Error('TASK-V2-11 full-flow verification failed (raw errors suppressed)');}
  finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(pool)pool.connect=originalConnect;
    if(reader){for(const id of owned.conversations){await reader.query('DELETE FROM public.ai_conversation_turns WHERE conversation_id=$1',[id]);await reader.query('DELETE FROM public.ai_conversations WHERE id=$1',[id]);}for(const id of owned.qa)await reader.query('DELETE FROM public.ai_qa_logs WHERE id=$1',[id]);for(const id of owned.todos)await reader.query('DELETE FROM public.todo_tasks WHERE id=$1',[id]);report.after=await snapshot();try{assert.deepEqual(report.after,report.before);report.cleanup='pass';}catch{report.cleanup='fail';report.status='fail';}await reader.end();}
    if(pool)await pool.end();if(originalV1)require('../../../dist/src/apps/ai/aiService.js').generateAiAnswer=originalV1;if(originalV2)require('../../../dist/src/apps/ai/v2/aiV2Service.js').generateAiV2Answer=originalV2;console.error=originalError;report.finishedAt=new Date().toISOString();fs.writeFileSync('docs/ai/v2/evidence/task-v2-11-flow.json',JSON.stringify(report,null,2)+'\n');assert.equal(report.status,'pass');
  }
});
