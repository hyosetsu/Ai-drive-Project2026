'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{fork}=require('node:child_process'),path=require('node:path');
const cases=[
  ['Production no DB', {NODE_ENV:'production',VERCEL_ENV:'production',AI_V2_DEMO_ENABLED:'true',AI_V2_PREVIEW_ENABLED:'true'}],
  ['Preview opt-ins no DB',{NODE_ENV:'development',VERCEL_ENV:'preview',VERCEL:'1',VERCEL_GIT_COMMIT_REF:'feature/ai-app-v2',AI_V2_DEMO_ENABLED:'true',AI_V2_PREVIEW_ENABLED:'true'}],
  ['flag unset',{NODE_ENV:'development'}],['flag empty',{NODE_ENV:'development',AI_V2_DEMO_ENABLED:''}],
  ['flag false',{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'false'}],['flag TRUE',{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'TRUE'}],
  ['flag 1',{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'1'}],['other environment',{NODE_ENV:'test',AI_V2_DEMO_ENABLED:'true'}],
  ['empty Vercel environment',{NODE_ENV:'development',VERCEL_ENV:'',AI_V2_DEMO_ENABLED:'true'}],
  ['non-loopback spoof',{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true',TASK12_PEER:'192.0.2.12'}],
];
const message=child=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>{cleanup();reject(Error('Probe deadline'));},10000);const onMessage=value=>{cleanup();resolve(value);};const onExit=()=>{cleanup();reject(Error('Probe exited'));};function cleanup(){clearTimeout(timer);child.removeListener('message',onMessage);child.removeListener('exit',onExit);}child.once('message',onMessage);child.once('exit',onExit);});
for(const [name,settings]of cases)test('deployed entry stopped: '+name,async t=>{
  const env={...process.env,DATABASE_URL:'',GEMINI_API_KEY:'',GOOGLE_API_KEY:'',AI_DEMO_ENABLED:'false',AI_V2_PREVIEW_ENABLED:'false'};
  for(const key of Object.keys(env))if(key.startsWith('VERCEL')||key==='AI_V2_DEMO_ENABLED'||key==='TASK12_PEER')delete env[key];Object.assign(env,settings);
  const child=fork(path.resolve('tests/ai/v2/environment-probe.cjs'),[],{env,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
  t.after(async()=>{if(child.exitCode!==null)return;await new Promise(resolve=>{const timer=setTimeout(()=>child.kill(),2000);child.once('exit',()=>{clearTimeout(timer);resolve();});if(child.connected)child.send('finish',error=>{if(error)child.kill();});else child.kill();});});
  const start=await message(child);assert.equal(start.ready,true);const root='http://127.0.0.1:'+start.port;
  const routes=[['GET','/api/ai/v2/conversations'],['POST','/api/ai/v2/conversations','{"prompt":"q"}'],['GET','/api/ai/v2/conversations/1/turns'],['POST','/api/ai/v2/conversations/1/turns','{"prompt":"q"}'],['POST','/api/ai/v2/conversations','{invalid'],['GET','/api/ai/v2/conversations/001/turns'],['POST','/api/ai/v2/unknown','{invalid']];
  for(const [method,route,body]of routes){const r=await fetch(root+route,{method,headers:{'Content-Type':'application/json','X-Forwarded-For':'127.0.0.1','X-Forwarded-Host':'localhost'},body,signal:AbortSignal.timeout(5000)});assert.equal(r.status,503);assert.equal(r.headers.get('cache-control'),'no-store');const data=await r.json();assert.equal(data.error.code,'DEMO_DISABLED');if(method==='POST')assert.equal(data.error.saveState,'not_saved');}
  for(const route of ['/ai/v2','/ai/v2/','/ai/v2/index.html','/ai/v2/app.js','/ai/v2/style.css']){const r=await fetch(root+route);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.ok((await r.text()).length>0);}
  const stats=message(child);child.send('stats');assert.deepEqual(await stats,{forbiddenImports:0,parsed:0,generated:0});
});
