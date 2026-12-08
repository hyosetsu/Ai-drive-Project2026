'use strict';
require('dotenv').config({quiet:true});
const fs=require('node:fs'),{Client}=require('pg'),{randomUUID}=require('node:crypto'),assert=require('node:assert/strict'),{aggregate}=require('./aggregate-measurement.cjs');
// Targets (including temporary share credentials) are supplied in an ignored file.
(async()=>{const targets=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),reports=[];const c=new Client({connectionString:process.env.AI_V2_AUDIT_READ_URL});await c.connect();try{
for(const target of targets){const run='stop-'+target.environment+'-'+randomUUID(),observations=[],requests=[];let cookie='';
if(target.share){const auth=new URL(target.url);auth.searchParams.set('_vercel_share_token',target.share);const r=await fetch(auth,{redirect:'manual',signal:AbortSignal.timeout(15000)});cookie=r.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');await r.body?.cancel();assert.ok(cookie,'Authenticated cookie required');}
const startedAt=new Date().toISOString();
for(const [method,path,body]of [['GET','/api/ai/v2/conversations'],['GET','/api/ai/v2/conversations/1/turns'],['GET','/api/ai/v2/conversations/001/turns'],['GET','/api/ai/v2/unknown'],['POST','/api/ai/v2/conversations','{"prompt":"measurement fixture"}'],['POST','/api/ai/v2/conversations','{invalid'],['POST','/api/ai/v2/conversations/1/turns','{"prompt":"measurement fixture"}'],['POST','/api/ai/v2/conversations/1/turns','{invalid']]){
 const r=await fetch(target.url+path,{method,redirect:'manual',headers:{Cookie:cookie,'Content-Type':'application/json','x-ai-v2-audit-run':run,'x-ai-v2-audit-token':process.env.AI_V2_AUDIT_TOKEN},body,signal:AbortSignal.timeout(20000)});const data=await r.json();const request=r.headers.get('x-ai-v2-audit-request');assert.equal(r.status,503);assert.equal(data.error.code,'DEMO_DISABLED');assert.equal(r.headers.get('cache-control'),'no-store');assert.ok(request);assert.equal(request,data.error.requestId);if(method==='POST')assert.equal(data.error.saveState,'not_saved');requests.push(request);observations.push({method,path,status:r.status,code:data.error.code,cacheControl:r.headers.get('cache-control'),request});
}
const {rows}=await c.query('SELECT event_id AS event,run_id AS run,request_id AS request,boot_id AS boot,sha,environment,sequence,kind,counts,received_at FROM measurement_events WHERE run_id=$1',[run]);
const manifest={run,sha:target.sha,environment:target.environment,requests},result=aggregate(rows,manifest);assert.equal(result.zero,true,JSON.stringify(result));
for(const path of ['/ai/v2/','/ai/v2/app.js']){const r=await fetch(target.url+path,{headers:{Cookie:cookie},redirect:'manual',signal:AbortSignal.timeout(15000)});assert.equal(r.status,200);const text=await r.text();assert.ok(text.length>100);observations.push({method:'GET',path,status:r.status,bytes:Buffer.byteLength(text),scope:'static asset outside API measurement'});}
reports.push({environment:target.environment,url:target.url,sha:target.sha,deployment:target.deployment,startedAt,finishedAt:new Date().toISOString(),manifest,result,observations,rows});
fs.writeFileSync('docs/ai/v2/evidence/task-v2-13-cloud-measurement.json',JSON.stringify({recordedAt:new Date().toISOString(),status:reports.length===targets.length?'pass':'partial',reports},null,2)+'\n');console.log(JSON.stringify({environment:target.environment,result}));
}
}finally{await c.end();}})().catch(()=>{console.error('Cloud measurement did not establish zero; inspect sanitized evidence and target configuration');process.exitCode=1;});
