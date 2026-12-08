'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { createServer } = require('node:http');
const express = require('express');

test('compiled entry isolates V2 and preserves V1, TOP, TODO CRUD and DB pages after V2 failures',async t=>{
  Object.assign(process.env,{DATABASE_URL:'postgresql://fixture@127.0.0.1:1/unused',NODE_ENV:'development',
    AI_V2_DEMO_ENABLED:'true',AI_DEMO_ENABLED:'true',GEMINI_API_KEY:'fixture-only-key'});
  for(const key of Object.keys(process.env)) if(key.startsWith('VERCEL'))delete process.env[key];
  let generated=0;let connected=0;let queries=0;let history=[];let todos=[];
  const { pool }=require('../../../dist/db.js');
  const fakeQuery=async(sql,values=[])=>{
    if(typeof sql!=='string'){values=sql.values;sql=sql.text;}
    if(/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)||sql.includes('set_config'))return {rows:[],rowCount:0};
    if(sql.endsWith('FOR SHARE'))return {rows:[{id:values[0]}],rowCount:1};
    queries++;
    if(sql.includes('INSERT INTO ai_qa_logs')) {
      const row={id:'1',prompt:values[0],response_text:values[1],created_at:new Date('2026-12-07T00:00:00Z')};history=[row];return {rows:[row]};
    }
    if(sql.includes('FROM ai_qa_logs')) return {rows:history};
    if(sql.includes('connection_test'))return {rows:[{connection_test:1}]};
    if(sql.includes('FROM public.ai_conversations'))return {rows:[]};
    if(sql.includes('FROM products'))return {rows:[]};
    if(sql.includes('INSERT INTO todo_tasks')) {todos=[{id:1,title:values[0],completed:false,created_at:new Date()}];return {rows:todos};}
    if(sql.includes('UPDATE todo_tasks')) {todos[0].completed=values[0];return {rows:todos};}
    if(sql.includes('DELETE FROM todo_tasks')) {todos=[];return {rows:[{id:1}]};}
    if(sql.includes('FROM todo_tasks'))return {rows:todos};
    throw new Error('Unexpected SQL in regression fixture');
  };
  pool.query=fakeQuery;
  pool.connect=async()=>{connected++;const client=new EventEmitter();client.query=fakeQuery;client.release=()=>{};return client;};
  const gemini=createServer(async(req,res)=>{for await(const _part of req){}generated++;res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({candidates:[{content:{parts:[{text:'fixture answer'}]}}]}));});
  gemini.listen(0,'127.0.0.1');await once(gemini,'listening');
  process.env.GOOGLE_GEMINI_BASE_URL='http://127.0.0.1:'+gemini.address().port;
  let server;
  t.after(async()=>{if(server)await new Promise(resolve=>server.close(resolve));await new Promise(resolve=>gemini.close(resolve));await pool.end();});
  const listen=express.application.listen;
  express.application.listen=function(_port,callback){server=listen.call(this,0,'127.0.0.1',callback);return server;};
  try{require('../../../dist/index.js');}finally{express.application.listen=listen;}
  await once(server,'listening');
  const send=async(path,method='GET',body)=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+path,{method,
      ...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
    const text=await r.text();let json;try{json=JSON.parse(text);}catch{}
    return {status:r.status,text,json,cache:r.headers.get('cache-control')};
  };
  assert.equal((await send('/api/ai/v2/conversations')).status,200);assert.equal(queries,1);queries=0;connected=0;
  assert.equal((await send('/api/ai/v2/conversations','POST',{prompt:''})).status,400);
  assert.equal((await send('/api/ai/v2/unknown')).status,404);
  process.env.AI_V2_DEMO_ENABLED='false';
  assert.equal((await send('/api/ai/v2/conversations','POST',{prompt:'q'})).status,503);
  assert.equal(generated,0);assert.equal(queries,0);assert.equal(connected,0);
  for(const path of ['/ai/v2','/ai/v2/','/ai/v2/index.html','/ai/v2/app.js','/ai/v2/style.css']){
    const page=await send(path);assert.equal(page.status,200);assert.equal(page.cache,'no-store');
    if(!path.endsWith('.js')&&!path.endsWith('.css'))assert.ok(page.text.includes('保存した会話'));
    assert.equal(generated,0);assert.equal(queries,0);assert.equal(connected,0);
  }
  for(const path of ['/','/todo','/ai','/ai/','/db-sample'])assert.equal((await send(path)).status,200);
  assert.equal((await send('/api/db-check')).json.database,'connected');
  assert.equal((await send('/api/v1/todos')).json.data.length,0);
  assert.equal((await send('/api/v1/todos','POST',{title:'fixture task'})).status,201);
  assert.equal((await send('/api/v1/todos/1','PATCH',{completed:true})).json.data.completed,true);
  assert.equal((await send('/api/v1/todos')).json.data[0].completed,true);
  assert.equal((await send('/api/v1/todos/1','DELETE')).status,204);
  assert.equal((await send('/api/v1/todos')).json.data.length,0);
  const ai=await send('/api/ai/ask','POST',{question:'fixture question'});
  assert.equal(ai.status,201);assert.equal(ai.json.data.response,'fixture answer');assert.equal(generated,1);assert.equal(connected,1);
  const listed=await send('/api/ai/history');assert.equal(listed.status,200);assert.equal(listed.json.items[0].id,ai.json.data.id);
  process.env.AI_DEMO_ENABLED='false';const q=queries;
  assert.equal((await send('/api/ai/history')).status,503);assert.equal(queries,q);assert.equal(generated,1);
});
