'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{fork}=require('node:child_process'),path=require('node:path');
const {mkdtemp,rm,writeFile}=require('node:fs/promises'),{tmpdir}=require('node:os');
const cases=[
  ['Production no DB', {NODE_ENV:'production',VERCEL_ENV:'production',VERCEL:'1',AI_V2_DEMO_ENABLED:'true',AI_V2_PREVIEW_ENABLED:'true'}],
  ['Preview opt-ins no DB',{NODE_ENV:'development',VERCEL_ENV:'preview',VERCEL:'1',VERCEL_GIT_COMMIT_REF:'feature/ai-app-v2',AI_V2_DEMO_ENABLED:'true',AI_V2_PREVIEW_ENABLED:'true'}],
  ['flag unset',{NODE_ENV:'development'}],['flag empty',{NODE_ENV:'development',AI_V2_DEMO_ENABLED:''}],
  ['flag false',{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'false'}],['flag TRUE',{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'TRUE'}],
  ['flag 1',{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'1'}],['other environment',{NODE_ENV:'test',AI_V2_DEMO_ENABLED:'true'}],
  ['empty Vercel environment',{NODE_ENV:'development',VERCEL_ENV:'',AI_V2_DEMO_ENABLED:'true'}],
  ['non-loopback spoof',{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true',TASK12_PEER:'192.0.2.12'}],
];
const message=child=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>{cleanup();reject(Error('Probe deadline'));},10000);const onMessage=value=>{cleanup();resolve(value);};const onExit=()=>{cleanup();reject(Error('Probe exited'));};function cleanup(){clearTimeout(timer);child.removeListener('message',onMessage);child.removeListener('exit',onExit);}child.once('message',onMessage);child.once('exit',onExit);});
async function startProbe(t, settings, dotenvContents) {
  const directory=await mkdtemp(path.join(tmpdir(),'ai-v2-env-'));
  let child;
  t.after(async () => {
    if (child?.pid && child.exitCode===null && child.signalCode===null) {
      await new Promise(resolve => {
        const timer=setTimeout(()=>child.kill(),2000);
        child.once('exit',()=>{clearTimeout(timer);resolve();});
        if (child.connected) child.send('finish',error=>{if(error)child.kill();});
        else child.kill();
      });
    }
    await rm(directory,{recursive:true,force:true});
  });
  const env={...process.env,DATABASE_URL:'',GEMINI_API_KEY:'',GOOGLE_API_KEY:'',AI_DEMO_ENABLED:'false',AI_V2_PREVIEW_ENABLED:'false'};
  for(const key of Object.keys(env))if(/^(VERCEL|DOTENV_CONFIG_)|^(NODE_ENV|NODE_OPTIONS|AI_V2_DEMO_ENABLED|TASK12_PEER)$/i.test(key))delete env[key];
  Object.assign(env,settings);
  if (dotenvContents === undefined) {
    env.DOTENV_CONFIG_PATH=path.join(directory,'.env');
  } else {
    await writeFile(path.join(directory,'.env'),dotenvContents);
  }
  const cwd=dotenvContents === undefined ? process.cwd() : directory;
  child=fork(path.resolve('tests/ai/v2/environment-probe.cjs'),[],{cwd,env,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
  const start=await message(child);
  assert.equal(start.ready,true);
  return {child,root:'http://127.0.0.1:'+start.port};
}
for(const [name,settings]of cases)test('deployed entry stopped: '+name,async t=>{
  const {child,root}=await startProbe(t,settings);
  const routes=[['GET','/api/ai/v2/conversations'],['POST','/api/ai/v2/conversations','{"prompt":"q"}'],['GET','/api/ai/v2/conversations/1/turns'],['POST','/api/ai/v2/conversations/1/turns','{"prompt":"q"}'],['POST','/api/ai/v2/conversations','{invalid'],['GET','/api/ai/v2/conversations/001/turns'],['POST','/api/ai/v2/unknown','{invalid']];
  for(const [method,route,body]of routes){const r=await fetch(root+route,{method,headers:{'Content-Type':'application/json','X-Forwarded-For':'127.0.0.1','X-Forwarded-Host':'localhost'},body,signal:AbortSignal.timeout(5000)});assert.equal(r.status,503);assert.equal(r.headers.get('cache-control'),'no-store');const data=await r.json();assert.equal(data.error.code,'DEMO_DISABLED');if(method==='POST')assert.equal(data.error.saveState,'not_saved');}
  for(const route of ['/ai/v2','/ai/v2/','/ai/v2/index.html','/ai/v2/app.js','/ai/v2/style.css']){const r=await fetch(root+route);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.ok((await r.text()).length>0);}
  const stats=message(child);child.send('stats');assert.deepEqual(await stats,{forbiddenImports:0,parsed:0,generated:0});
});

test('the built entry reads local .env before the first V2 request without loading DB', async t => {
  const {child,root}=await startProbe(t,{},'NODE_ENV=development\nAI_V2_DEMO_ENABLED=true\n');
  const response=await fetch(root+'/api/ai/v2/conversations/001/turns',{signal:AbortSignal.timeout(5000)});
  assert.equal(response.status,400);
  assert.equal((await response.json()).error.code,'INVALID_CONVERSATION_ID');
  const stats=message(child);
  child.send('stats');
  assert.deepEqual(await stats,{forbiddenImports:0,parsed:0,generated:0});
});
