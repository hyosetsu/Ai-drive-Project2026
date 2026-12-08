'use strict';
// No authentication or AI credentials: measure the platform protection boundary only.
const fs=require('node:fs');
const hosts=['ai-drive-project2026-n7dd6wddt-hyosetsus-projects.vercel.app','ai-drive-project2026-git-feature-ai-app-v2-hyosetsus-projects.vercel.app'];
(async()=>{
  const observations=[];
  for(const host of hosts)for(const [method,path] of [['GET','/ai/v2/'],['GET','/api/ai/v2/conversations'],['POST','/api/ai/v2/conversations'],['GET','/api/ai/v2/conversations/1/turns'],['POST','/api/ai/v2/conversations/1/turns']]){
    const r=await fetch('https://'+host+path,{method,redirect:'manual',signal:AbortSignal.timeout(15000),...(method==='POST'?{headers:{'Content-Type':'application/json'},body:'{invalid'}:{})});
    const location=r.headers.get('location');
    const protectionOrigin=location?new URL(location,'https://'+host).origin:null;
    const pass=method==='GET'?r.status===302&&protectionOrigin==='https://vercel.com':r.status===401&&protectionOrigin===null;
    observations.push({host,method,path,status:r.status,protectionOrigin,pass});
    await r.body?.cancel();
  }
  const result={task:'TASK-V2-12',recordedAt:new Date().toISOString(),status:observations.every(r=>r.pass)?'pass':'fail',scope:'Unauthenticated platform boundary; not application POST stop measurement',observations};
  fs.writeFileSync('docs/ai/v2/evidence/task-v2-12-protection-after.json',JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify({status:result.status,requests:observations.length}));
  if(result.status!=='pass')process.exitCode=1;
})().catch(()=>{console.error('Protection probe failed');process.exitCode=1;});
