'use strict';
// Explicit, loopback-only browser verification. All fixtures owned here are removed on finish.
require('tsx/cjs');require('dotenv').config({quiet:true});
const assert=require('node:assert/strict'),fs=require('node:fs'),{createHash}=require('node:crypto');
const {Client}=require('pg'),express=require('express');
const {createAiV2Router}=require('../../../src/apps/ai/v2/aiV2Router.ts');
(async()=>{
  assert.equal(process.env.AI_V2_DB_TEST_ENABLED,'true');assert.equal(process.env.V1_BASELINE_ISOLATION_CONFIRMED,'true');
  const u=new URL(process.env.DATABASE_URL);assert.equal(u.hostname,process.env.V1_BASELINE_DB_HOST);assert.equal(u.pathname,'/ai_v2_development');
  const client=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000,query_timeout:10000});await client.connect();
  const {pool}=require('../../../db.ts');let server,mode='normal',finished=false,controlTimer;const ids=[];
  const controlPath=require('path').join(require('os').tmpdir(),'ai-v2-ui-'+process.pid+'.mode');fs.writeFileSync(controlPath,'normal');
  const report={task:'TASK-V2-09',status:'running',startedAt:new Date().toISOString(),requests:[],modes:[],realAiCalls:0};
  const snapshot=async()=>{const result={};for(const table of ['ai_qa_logs','todo_tasks','products','ai_conversations','ai_conversation_turns']){const rows=(await client.query('SELECT * FROM public.'+table+' ORDER BY id')).rows;result[table]={count:rows.length,sha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};}return result;};
  const finish=async()=>{
    if(finished)return;finished=true;clearTimeout(guard);clearInterval(controlTimer);
    try{if(server)await new Promise(r=>server.close(r));for(const id of ids){await client.query('DELETE FROM public.ai_conversation_turns WHERE conversation_id=$1',[id]);await client.query('DELETE FROM public.ai_conversations WHERE id=$1',[id]);}report.after=await snapshot();assert.deepEqual(report.after,report.before);report.cleanup='pass';if(report.status!=='fail')report.status='pass';}
    catch{report.status='fail';report.cleanup='fail';}
    finally{await client.end();await pool.end();report.finishedAt=new Date().toISOString();fs.writeFileSync('docs/ai/v2/evidence/task-v2-09-browser-db.json',JSON.stringify(report,null,2)+'\n');fs.unlinkSync(controlPath);console.log(JSON.stringify({status:report.status,cleanup:report.cleanup}));process.exit(report.status==='pass'?0:1);}
  };
  const guard=setTimeout(()=>{void finish();},20*60*1000);
  process.on('SIGINT',()=>{void finish();});process.on('SIGTERM',()=>{void finish();});
  try{
    report.before=await snapshot();assert.equal(report.before.ai_conversations.count,0);assert.equal(report.before.ai_conversation_turns.count,0);
    for(let i=0;i<3;i++)ids.push((await client.query("INSERT INTO public.ai_conversations(title,created_at) VALUES('同じ名前',$1) RETURNING id",[new Date(Date.UTC(2026,11,7,0,i))])).rows[0].id);
    for(let i=1;i<=21;i++)await client.query('INSERT INTO public.ai_conversation_turns(conversation_id,prompt,response_text,created_at) VALUES($1,$2,$3,$4)',[ids[0],'Aの質問 '+i,i===21?'<script>alert("文字列として表示")</script>\n'+'長い文字列'.repeat(35):'Aの回答 '+i,new Date(Date.UTC(2026,11,7,1,i))]);
    await client.query('INSERT INTO public.ai_conversation_turns(conversation_id,prompt,response_text) VALUES($1,$2,$3)',[ids[1],'Bの質問','Bの回答']);
    Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true'});delete process.env.VERCEL_ENV;
    const app=express();app.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
    app.use('/api/ai/v2',(req,res,next)=>{
      report.requests.push({method:req.method,path:req.path,mode});
      if(req.method!=='GET'){res.status(405).json({success:false});return;}
      if(mode==='empty'&&req.path==='/conversations'){res.json({success:true,items:[]});return;}
      if(mode==='list-failure'&&req.path==='/conversations'){res.status(503).json({success:false,error:{code:'CONVERSATIONS_UNAVAILABLE'}});return;}
      if(mode==='history-failure'&&req.path.endsWith('/turns')){res.status(503).json({success:false,error:{code:'HISTORY_UNAVAILABLE'}});return;}
      if(mode==='delay'&&req.path==='/conversations/'+ids[0]+'/turns'){setTimeout(next,1500);return;}
      next();
    },createAiV2Router({generate:async()=>{throw Error('No generation in browser read fixture');}},{generate:async()=>{throw Error('No generation in browser read fixture');}}));
    app.get(['/ai/v2','/ai/v2/','/ai/v2/index.html'],(_req,res)=>res.sendFile(require('path').resolve('public/ai/v2/index.html')));
    app.use(express.static('public'));
    server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});report.fixtureIds={A:ids[0],B:ids[1],empty:ids[2]};fs.writeFileSync('docs/ai/v2/evidence/task-v2-09-browser-db.json',JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify({url:'http://127.0.0.1:'+server.address().port+'/ai/v2/',ids:report.fixtureIds,controlPath}));
    controlTimer=setInterval(()=>{const value=fs.readFileSync(controlPath,'utf8').trim();if(value==='finish'){void finish();return;}if(value!==mode&&['normal','empty','list-failure','history-failure','delay','stop'].includes(value)){mode=value;process.env.AI_V2_DEMO_ENABLED=mode==='stop'?'false':'true';report.modes.push(mode);console.log(JSON.stringify({mode}));}},200);
    process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{for(const line of chunk.trim().split(/\r?\n/)){if(line==='finish'){void finish();continue;}if(['normal','empty','list-failure','history-failure','delay','stop'].includes(line)){mode=line;process.env.AI_V2_DEMO_ENABLED=mode==='stop'?'false':'true';report.modes.push(mode);console.log(JSON.stringify({mode}));}}});
  }catch{report.status='fail';await finish();}
})().catch(()=>{console.error('UI fixture startup failed (details suppressed)');process.exitCode=1;});
