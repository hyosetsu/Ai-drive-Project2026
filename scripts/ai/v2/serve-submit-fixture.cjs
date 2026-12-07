'use strict';
// Loopback-only full UI/API/DB exercise. Never calls the real AI provider.
require('tsx/cjs');require('dotenv').config({quiet:true});
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const express=require('express'),{Client}=require('pg');
const {createAiV2Router}=require('../../../src/apps/ai/v2/aiV2Router.ts');
const {insertInitialConversation,AiV2SaveError}=require('../../../src/apps/ai/v2/aiV2Model.ts');
const {saveAdditionalTurn}=require('../../../src/apps/ai/v2/aiV2Lock.ts');
const {AiV2GenerationError}=require('../../../src/apps/ai/v2/aiV2Service.ts');
(async()=>{
  assert.equal(process.env.AI_V2_DB_TEST_ENABLED,'true');assert.equal(process.env.V1_BASELINE_ISOLATION_CONFIRMED,'true');
  const u=new URL(process.env.DATABASE_URL);assert.equal(u.hostname,process.env.V1_BASELINE_DB_HOST);assert.equal(u.pathname,'/ai_v2_development');
  const db=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000,query_timeout:10000});await db.connect();const {pool}=require('../../../db.ts');
  const report={task:'TASK-V2-10',status:'running',startedAt:new Date().toISOString(),requests:[],generations:[],saved:[],closedResponses:[],modes:[],realAiCalls:0};
  const owned=new Set();let server,mode='normal',finished=false,controlTimer;
  const output='docs/ai/v2/evidence/task-v2-10-browser-db.json',controlPath=path.join(require('os').tmpdir(),'ai-v2-submit-'+process.pid+'.mode');
  const persist=()=>fs.writeFileSync(output,JSON.stringify({...report,ownedIds:[...owned]},null,2)+'\n');
  const hash=text=>createHash('sha256').update(text).digest('hex');
  const snapshot=async()=>{const result={};for(const table of ['ai_qa_logs','todo_tasks','products','ai_conversations','ai_conversation_turns']){const rows=(await db.query('SELECT * FROM public.'+table+' ORDER BY id')).rows;result[table]={count:rows.length,sha256:hash(JSON.stringify(rows))};}return result;};
  const finish=async()=>{
    if(finished)return;finished=true;clearTimeout(guard);clearInterval(controlTimer);
    try{
      if(server)await new Promise(r=>server.close(r));
      const rows=(await db.query('SELECT id,conversation_id,prompt,response_text FROM public.ai_conversation_turns WHERE conversation_id=ANY($1::bigint[]) ORDER BY id',[[...owned]])).rows;
      report.turnsBeforeCleanup=rows.map(row=>({id:row.id,conversationId:row.conversation_id,promptSha256:hash(row.prompt),answerSha256:hash(row.response_text)}));
      for(const saved of report.saved)assert.ok(rows.some(row=>row.id===saved.turnId&&row.conversation_id===saved.conversationId));
      for(const id of owned){await db.query('DELETE FROM public.ai_conversation_turns WHERE conversation_id=$1',[id]);await db.query('DELETE FROM public.ai_conversations WHERE id=$1',[id]);}
      report.after=await snapshot();assert.deepEqual(report.after,report.before);report.cleanup='pass';if(report.status!=='fail')report.status='pass';
    }catch{report.status='fail';report.cleanup='fail';}
    finally{await db.end();await pool.end();report.finishedAt=new Date().toISOString();persist();fs.unlinkSync(controlPath);console.log(JSON.stringify({status:report.status,cleanup:report.cleanup,posts:report.requests.filter(r=>r.method==='POST').length,saves:report.saved.length}));process.exit(report.status==='pass'?0:1);}
  };
  const guard=setTimeout(()=>{void finish();},20*60*1000);process.on('SIGINT',()=>{void finish();});process.on('SIGTERM',()=>{void finish();});
  try{
    report.before=await snapshot();assert.equal(report.before.ai_conversations.count,0);assert.equal(report.before.ai_conversation_turns.count,0);
    for(const label of ['送信試験A','送信試験B'])owned.add((await db.query('INSERT INTO public.ai_conversations(title) VALUES($1) RETURNING id',[label])).rows[0].id);
    const [a,b]=[...owned];report.seedIds={A:a,B:b};
    await db.query('INSERT INTO public.ai_conversation_turns(conversation_id,prompt,response_text) VALUES($1,$2,$3)',[a,'保存済みの質問','保存済みの回答']);
    const generate=async(contents,options)=>{
      const entry={mode,startedAt:new Date().toISOString(),contentRoles:contents.map(x=>x.role)};report.generations.push(entry);persist();
      if(mode==='ai-failure')throw new AiV2GenerationError('unavailable');
      if(mode==='hold')return new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>{entry.abortedAt=new Date().toISOString();persist();reject(new AiV2GenerationError('timeout'));},{once:true}));
      if(mode==='slow')await new Promise(resolve=>setTimeout(resolve,1200));
      return '模擬AIの回答です。<script>これは平文です</script>';
    };
    Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true'});delete process.env.VERCEL_ENV;
    const app=express();app.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
    app.use('/api/ai/v2',(req,res,next)=>{
      const request={method:req.method,path:req.path,mode,startedAt:new Date().toISOString()};report.requests.push(request);persist();
      res.on('close',()=>{if(req.method==='POST'&&!res.writableEnded){report.closedResponses.push({mode:request.mode,path:request.path,elapsedMs:Date.now()-Date.parse(request.startedAt)});persist();}});
      if(req.method==='GET'&&mode==='get-failure'){res.status(503).json({success:false,error:{code:'HISTORY_UNAVAILABLE'}});return;}
      const json=res.json.bind(res);
      res.json=data=>{
        request.http=res.statusCode;request.code=data.error?.code;
        if(req.method==='POST'&&res.statusCode===201){
          if(data.conversation?.id)owned.add(data.conversation.id);
          report.saved.push({mode:request.mode,conversationId:data.item.conversationId,turnId:data.item.id,recordedAt:new Date().toISOString()});persist();
          if(request.mode==='lost'){res.socket.destroy();return res;}
          if(request.mode==='refresh-failure'){mode='get-failure';report.modes.push(mode);}
        }
        persist();return json(data);
      };next();
    },createAiV2Router({generate,save:(...args)=>mode==='save-failure'?Promise.reject(new AiV2SaveError('failed')):insertInitialConversation(...args)},
      {generate,save:(...args)=>mode==='save-failure'?Promise.reject(new AiV2SaveError('failed')):saveAdditionalTurn(...args),aiTimeoutMs:90000,requestTimeoutMs:60000}));
    app.get(['/ai/v2','/ai/v2/','/ai/v2/index.html'],(_req,res)=>res.sendFile(path.resolve('public/ai/v2/index.html')));app.use(express.static('public'));
    server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});fs.writeFileSync(controlPath,'normal');persist();
    console.log(JSON.stringify({url:'http://127.0.0.1:'+server.address().port+'/ai/v2/',ids:report.seedIds,controlPath}));
    let command='normal';controlTimer=setInterval(()=>{const value=fs.readFileSync(controlPath,'utf8').trim();if(value===command)return;command=value;if(value==='finish'){void finish();return;}if(['normal','slow','lost','hold','save-failure','ai-failure','refresh-failure','stop'].includes(value)){mode=value;process.env.AI_V2_DEMO_ENABLED=mode==='stop'?'false':'true';report.modes.push(mode);persist();console.log(JSON.stringify({mode}));}},200);
  }catch{report.status='fail';await finish();}
})().catch(()=>{console.error('Submission fixture initialization failed (details suppressed)');process.exitCode=1;});
