'use strict';
require('tsx/cjs');
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
process.env.DATABASE_URL='postgresql://fixture@127.0.0.1:1/unused';
const {pool}=require('../../../db.ts');
const {aiV2Router}=require('../../../src/apps/ai/v2/aiV2Router.ts');
let server;let rows;let fail;let calls;
pool.query=async(sql,params)=>{calls.push({sql,params});if(fail)throw new Error('secret-database-sentinel');return {rows};};
pool.connect=async()=>{throw new Error('Reads must not acquire a transaction connection');};
test.before(async()=>{const app=express();app.use('/api/ai/v2',aiV2Router);server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});});
test.after(async()=>{await new Promise(resolve=>server.close(resolve));await pool.end();});
test.beforeEach(()=>{Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true'});delete process.env.VERCEL_ENV;rows=[];fail=false;calls=[];});
const root='/api/ai/v2/conversations';
async function get(path=root){const r=await fetch('http://127.0.0.1:'+server.address().port+path);return {status:r.status,cache:r.headers.get('cache-control'),json:await r.json()};}
function readOnly(){assert.equal(calls.length,1);assert.match(calls[0].sql.trim(),/^SELECT /);assert.doesNotMatch(calls[0].sql,/\b(?:INSERT|UPDATE|DELETE|FOR UPDATE)\b/i);}
test('empty list is 200 items[] and no-store',async()=>{const r=await get();assert.deepEqual(r.json,{success:true,items:[]});assert.equal(r.status,200);assert.equal(r.cache,'no-store');readOnly();});
test('list returns all ordered rows, string BIGINT IDs and ISO dates only',async()=>{
  rows=Array.from({length:23},(_,i)=>({id:String(9007199254741023n-BigInt(i)),title:'same title',created_at:new Date('2026-12-07T00:00:00Z')}));
  const r=await get();assert.equal(r.json.items.length,23);assert.deepEqual(r.json.items.map(x=>x.id),rows.map(x=>x.id));assert.deepEqual(Object.keys(r.json.items[0]),['id','title','createdAt']);assert.equal(r.json.items[0].createdAt,'2026-12-07T00:00:00.000Z');readOnly();assert.match(calls[0].sql,/ORDER BY created_at DESC, id DESC/);assert.doesNotMatch(calls[0].sql,/LIMIT/i);
});
test('nonexistent valid ID is 404, never an empty history success',async()=>{const r=await get(root+'/9223372036854775807/turns');assert.equal(r.status,404);assert.equal(r.json.error.code,'CONVERSATION_NOT_FOUND');assert.equal('items' in r.json,false);readOnly();assert.deepEqual(calls[0].params,['9223372036854775807']);assert.match(calls[0].sql,/WHERE c.id = \$1/);});
test('existing empty history is 200 with processing false',async()=>{
  rows=[{conversation_id:'1',processing:false,id:null,prompt:null,response_text:null,created_at:null}];
  const r=await get(root+'/1/turns');assert.deepEqual(r.json,{success:true,conversationId:'1',processing:false,items:[]});assert.equal(r.status,200);readOnly();
});
for(const processing of [false,true])test('history and processing '+processing+' are mapped from one snapshot',async()=>{
  rows=[{conversation_id:'9',processing,id:'9007199254740993',prompt:'q',response_text:'<script>fixture</script>',created_at:new Date('2026-12-07T00:00:00Z')}];
  const r=await get(root+'/9/turns');assert.equal(r.status,200);assert.equal(r.json.processing,processing);assert.deepEqual(r.json.items,[{id:'9007199254740993',conversationId:'9',prompt:'q',response:'<script>fixture</script>',createdAt:'2026-12-07T00:00:00.000Z'}]);assert.equal('processing_token' in r.json,false);readOnly();assert.match(calls[0].sql,/LEFT JOIN LATERAL/);assert.match(calls[0].sql,/ORDER BY created_at DESC, id DESC LIMIT 20/);assert.match(calls[0].sql,/processing_token IS NOT NULL OR c.processing_expires_at IS NOT NULL/);assert.deepEqual(calls[0].params,['9']);
});
for(const [path,code] of [[root,'CONVERSATIONS_UNAVAILABLE'],[root+'/1/turns','HISTORY_UNAVAILABLE']])test(code+' returns fixed 503, no empty items or raw exception',async()=>{
  fail=true;const r=await get(path);assert.equal(r.status,503);assert.equal(r.cache,'no-store');assert.equal(r.json.error.code,code);assert.equal('items' in r.json,false);assert.equal(JSON.stringify(r).includes('secret-database-sentinel'),false);assert.ok(r.json.error.requestId);readOnly();
});
test('mapping failure returns 503 rather than malformed success',async()=>{rows=[{id:'1',title:'bad fixture',created_at:null}];const r=await get();assert.equal(r.status,503);assert.equal(r.json.error.code,'CONVERSATIONS_UNAVAILABLE');});
test('invalid ID and stopped APIs never query even when DB is unavailable',async()=>{
  fail=true;assert.equal((await get(root+'/001/turns')).status,400);assert.equal(calls.length,0);process.env.AI_V2_DEMO_ENABLED='false';assert.equal((await get()).status,503);assert.equal((await get(root+'/1/turns')).json.error.code,'DEMO_DISABLED');assert.equal(calls.length,0);
});
