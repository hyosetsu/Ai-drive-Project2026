'use strict';
const Module=require('node:module'),{EventEmitter}=require('node:events'),fs=require('node:fs');
const mode=process.argv[2],output=process.argv[3],load=Module._load;
let queries=0,released=[],started=0;
const client=Object.assign(new EventEmitter(),{query:async()=>{queries++;if(mode==='db-failure')throw Error('mock db failure');return {rows:[],rowCount:0};},release:destroy=>released.push(!!destroy)});
Module._load=function(name,...args){if(name==='../../../../db')return {pool:{connect:async()=>{started++;return client;}}};if(name==='@google/genai')return {GoogleGenAI:class{models={countTokens:async()=>{if(mode==='sdk-failure')throw Error('mock sdk failure');return {totalTokens:1};},generateContent:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:'answer'}]}}]})};}};return load.call(this,name,...args);};
process.env.GEMINI_API_KEY='fake-key-not-a-credential';
const {measured,persistAuditEvent}=require('../../../dist/src/apps/ai/v2/aiV2Audit');
const {generateAiV2Answer}=require('../../../dist/src/apps/ai/v2/aiV2Service');
const {acquireV2Client,queryV2,readV2}=require('../../../dist/src/apps/ai/v2/aiV2Db');
let failed=false;
const sink=async e=>{if(mode==='collector-before'||mode==='collector-mid'&&e.kind==='db.query'&&queries===1)throw Error('collector unavailable');if(process.env.AUDIT_DURABLE_PROBE==='true')return persistAuditEvent(e);const fd=fs.openSync(output,'a');try{fs.writeSync(fd,JSON.stringify(e)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}};
(async()=>{try{await measured(process.env.AUDIT_PROBE_RUN||'positive',process.env.AUDIT_PROBE_ID||mode,sink,async()=>{
  if(mode==='collector-mid')return readV2('SELECT mock');
  if(mode!=='zero'){await generateAiV2Answer([{role:'user',parts:[{text:'q'}]}],{signal:new AbortController().signal,timeoutMs:1000});const c=await acquireV2Client();try{await queryV2(c,'SELECT mock');}finally{c.release();}}
});}catch{failed=true;}console.log(JSON.stringify({mode,failed,queries,started,released}));})().catch(()=>{process.exitCode=1;});
