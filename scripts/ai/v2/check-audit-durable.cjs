'use strict';
require('dotenv').config({quiet:true});
const {Client}=require('pg'),{randomUUID}=require('node:crypto'),{execFile}=require('node:child_process'),{promisify}=require('node:util'),fs=require('node:fs'),{aggregate}=require('./aggregate-measurement.cjs');
(async()=>{
 const run='positive-'+randomUUID(),c=new Client({connectionString:process.env.AI_V2_AUDIT_READ_URL});await c.connect();
 try{
  const requests=['success','sdk-failure','db-failure','collector-before','collector-mid','zero-one','zero-two','restart'];
  const results=await Promise.all(requests.slice(0,-1).map(async id=>{const mode=id.startsWith('zero-')?'zero':id;const {stdout}=await promisify(execFile)(process.execPath,['tests/ai/v2/audit-probe.cjs',mode,'unused'],{windowsHide:true,env:{...process.env,AUDIT_DURABLE_PROBE:'true',AUDIT_PROBE_RUN:run,AUDIT_PROBE_ID:id}});return JSON.parse(stdout);}));
  const last=await promisify(execFile)(process.execPath,['tests/ai/v2/audit-probe.cjs','zero','unused'],{windowsHide:true,env:{...process.env,AUDIT_DURABLE_PROBE:'true',AUDIT_PROBE_RUN:run,AUDIT_PROBE_ID:'restart'}});results.push(JSON.parse(last.stdout));
  const {rows}=await c.query('SELECT event_id AS event,run_id AS run,request_id AS request,boot_id AS boot,sha,environment,sequence,kind,counts FROM measurement_events WHERE run_id=$1',[run]);
  const m=ids=>({run,sha:'local',environment:'local',requests:ids});
  const good=aggregate(rows.filter(r=>['success','sdk-failure','db-failure'].includes(r.request)),m(['success','sdk-failure','db-failure']));
  const zero=aggregate(rows.filter(r=>['zero-one','zero-two','restart'].includes(r.request)),m(['zero-one','zero-two','restart']));
  const invalid=aggregate(rows.filter(r=>r.request.startsWith('collector-')),m(['collector-before','collector-mid']));
  const expected={'ai.entry':3,'ai.countTokens':3,'ai.generateContent':2,'db.acquire':2,'db.query':2};
  const pass=good.status==='complete'&&JSON.stringify(good.totals)===JSON.stringify(expected)&&zero.zero&&zero.boots.length===3&&!invalid.zero&&results.find(r=>r.mode==='collector-mid').released[0]===true;
  const report={recordedAt:new Date().toISOString(),run,status:pass?'pass':'fail',sink:'Independent ai_v2_audit database, INSERT-only writer',results,positive:good,zero,collectorFailures:invalid,rows};fs.writeFileSync('docs/ai/v2/evidence/task-v2-13-audit-positive.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({status:report.status,positive:good.totals,zero:zero.zero,boots:zero.boots.length}));if(!pass)process.exitCode=1;
 }finally{await c.end();}
})().catch(()=>{console.error('Durable audit verification failed');process.exitCode=1;});
