'use strict';
require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { request } = require('node:http');
const Module = require('node:module');
const express = require('express');
const { gzipSync } = require('node:zlib');

let parsed = 0;
let forbiddenImports = 0;
const load = Module._load;
const originalJson = express.json;
Module._load = function(name, ...args) {
  if (name === 'pg' || name.includes('@google/genai') || /(?:^|[\/])db(?:\.ts)?$/.test(name)) {
    forbiddenImports++; throw new Error('V2 initialization must not import database or SDK');
  }
  return load.call(this,name,...args);
};
express.json = options => {
  assert.deepEqual(options,{limit:16384,strict:true,inflate:false});
  const parser = originalJson(options);
  return (req,res,next) => { parsed++; return parser(req,res,next); };
};
let aiV2Router;
try { ({ aiV2Router } = require('../../../src/apps/ai/v2/aiV2Router.ts')); }
finally { express.json = originalJson; Module._load = load; }

// V1 imports are allowed after the V2-only import assertion. No real DB/AI.
process.env.DATABASE_URL = 'postgresql://fixture@127.0.0.1:1/unused';
const { pool } = require('../../../db.ts');
const { aiRouter } = require('../../../src/apps/ai/aiRouter.ts');
const { aiV2FinalErrorHandler } = require('../../../src/apps/ai/v2/aiV2Error.ts');
let dbCalls = 0;
pool.query = async () => { dbCalls++; return { rows:[] }; };
pool.connect = async () => require('./db-fixture.cjs').readClient(pool.query);
let server;
let peer;
test.before(async () => {
  const app = express();
  app.use((req,_res,next) => {
    if (peer !== undefined) Object.defineProperty(req.socket,'remoteAddress',{configurable:true,value:peer});
    next();
  });
  app.use('/api/ai/v2',aiV2Router);
  app.use('/api/ai',aiRouter);
  server = await new Promise(resolve => { const s=app.listen(0,'127.0.0.1',()=>resolve(s)); });
});
test.after(async () => { await new Promise(resolve=>server.close(resolve)); await pool.end(); });
test.beforeEach(() => {
  for (const key of Object.keys(process.env)) if (key.startsWith('VERCEL')) delete process.env[key];
  Object.assign(process.env,{NODE_ENV:'development',AI_V2_DEMO_ENABLED:'true',AI_V2_PREVIEW_ENABLED:'false',AI_DEMO_ENABLED:'false'});
  peer=undefined; parsed=0; dbCalls=0;
});
function send(method,path,body,headers={}) {
  return new Promise((resolve,reject) => {
    const req=request({host:'127.0.0.1',port:server.address().port,path,method,headers:{
      ...(body === undefined ? {} : {'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}),...headers,
    }},res=>{
      let text='';res.setEncoding('utf8');res.on('data',c=>text+=c);res.on('end',()=>{
        try {resolve({status:res.statusCode,cache:res.headers['cache-control'],json:JSON.parse(text)});}catch(e){reject(e);}
      });
    });
    req.on('error',reject);req.end(body);
  });
}
function expectError(response,status,code,expectedDbCalls=0) {
  assert.equal(response.status,status);assert.equal(response.cache,'no-store');
  assert.equal(response.json.success,false);assert.equal(response.json.error.code,code);
  assert.match(response.json.error.requestId,/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert.equal(dbCalls,expectedDbCalls); assert.equal(forbiddenImports,0);
}
const root='/api/ai/v2/conversations';
const disabledRoutes=[['GET',root],['POST',root,'{"prompt":"q"}'],['GET',root+'/1/turns'],['POST',root+'/1/turns','{"prompt":"q"}'],
  ['POST',root,'{invalid'],['GET',root+'/001/turns'],['POST','/api/ai/v2/unknown','{invalid']];
for (const [label,change] of [
  ['flag unset',()=>delete process.env.AI_V2_DEMO_ENABLED],
  ...['','false','TRUE','1'].map(v=>['flag '+JSON.stringify(v),()=>process.env.AI_V2_DEMO_ENABLED=v]),
  ['NODE_ENV unset',()=>delete process.env.NODE_ENV],
  ['NODE_ENV production',()=>process.env.NODE_ENV='production'],
  ['VERCEL_ENV production despite opt-ins',()=>Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'production',AI_V2_PREVIEW_ENABLED:'true'})],
  ['Preview despite branch, host and opt-in',()=>Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'feature/ai-app-v2',AI_V2_PREVIEW_ENABLED:'true',VERCEL_URL:'localhost'})],
  ['empty VERCEL_ENV',()=>process.env.VERCEL_ENV=''],
  ['unsupported environment',()=>process.env.VERCEL_ENV='test'],
  ['non-loopback with forwarded spoof',()=>peer='192.0.2.10'],
]) test('disabled '+label+' precedes parsing, IDs and unknown-route handling',async()=>{
  change();
  const ids=new Set();
  for (const [method,path,body] of disabledRoutes) {
    const r=await send(method,path,body,{'X-Forwarded-For':'127.0.0.1','X-Forwarded-Host':'localhost','Content-Encoding':'gzip'});
    expectError(r,503,'DEMO_DISABLED');ids.add(r.json.error.requestId);
  }
  assert.equal(parsed,0);assert.equal(ids.size,disabledRoutes.length);
});
for (const address of ['127.0.0.1','::1','::ffff:127.0.0.1']) test('local '+address+' permits reads; unconfigured initial AI fails closed',async()=>{
  peer=address;
  const list=await send('GET',root);assert.equal(list.status,200);assert.deepEqual(list.json.items,[]);
  expectError(await send('POST',root,'{"prompt":"q"}'),503,'AI_UNAVAILABLE',1);
  expectError(await send('GET',root+'/1/turns'),404,'CONVERSATION_NOT_FOUND',2);
  expectError(await send('POST',root+'/1/turns','{"prompt":"q"}'),404,'CONVERSATION_NOT_FOUND',2);
});
test('V2 flags remain separate from V1, and unknown V2 does not fall through',async()=>{
  assert.equal((await send('GET',root)).status,200);assert.equal(dbCalls,1);dbCalls=0;
  expectError(await send('GET','/api/ai/v2/unknown'),404,'NOT_FOUND');
  expectError(await send('GET','/api/ai/history'),503,'DEMO_DISABLED');
  process.env.AI_V2_DEMO_ENABLED='false';process.env.AI_DEMO_ENABLED='true';
  expectError(await send('GET',root),503,'DEMO_DISABLED');
  const history=await send('GET','/api/ai/history');assert.equal(history.status,200);assert.deepEqual(history.json.items,[]);assert.equal(dbCalls,1);
  const invalidV1=await send('POST','/api/ai/ask','{"question":""}');assert.equal(invalidV1.status,422);assert.equal(invalidV1.json.error.code,'VALIDATION_ERROR');assert.equal(dbCalls,1);
});
for (const id of ['0','-1','001','1e3','1.5','9223372036854775808','abc']) test('HTTP invalid ID '+id+' rejects GET and POST',async()=>{
  for (const method of ['GET','POST']) expectError(await send(method,root+'/'+id+'/turns',method==='POST'?'{}':undefined),400,'INVALID_CONVERSATION_ID');
});
test('maximum valid BIGINT ID is preserved and reaches scaffold',async()=>{
  expectError(await send('GET',root+'/9223372036854775807/turns'),404,'CONVERSATION_NOT_FOUND',1);
  expectError(await send('POST',root+'/9223372036854775807/turns','{"prompt":"q"}'),404,'CONVERSATION_NOT_FOUND',1);
});
test('malformed percent-encoded ID is a fixed 400 response',async()=>{
  expectError(await send('GET',root+'/%E0%A4%A/turns'),400,'INVALID_CONVERSATION_ID');
});
for(const body of ['{bad','null','1','"q"','[]','{}','{"prompt":null}','{"prompt":""}','{"prompt":" \\u200b "}','{"prompt":"q","role":"model"}','{"prompt":"\\u0000"}','{"prompt":"\\ud800"}','{"prompt":"\\udc00"}']) {
  test('HTTP rejects JSON/body boundary '+body,async()=>{
    const r=await send('POST',root,body);assert.equal(r.status,400);assert.equal(r.json.error.saveState,'not_saved');assert.equal(dbCalls,0);
  });
}
for (const size of [16383,16384,16385]) test('UTF-8 JSON body '+size+' bytes',async()=>{
  const base=JSON.stringify({prompt:'😀'});const body=base+' '.repeat(size-Buffer.byteLength(base));assert.equal(Buffer.byteLength(body),size);
  expectError(await send('POST',root,body),size>16384?413:503,size>16384?'PAYLOAD_TOO_LARGE':'AI_UNAVAILABLE');
});
for(const length of [1,2000,2001]) test('HTTP emoji '+length+' code points',async()=>{
  expectError(await send('POST',root,JSON.stringify({prompt:'😀'.repeat(length)})),length>2000?400:503,length>2000?'INVALID_PROMPT':'AI_UNAVAILABLE');
});
test('wrong Content-Type, charset and compression reject before controller',async()=>{
  expectError(await send('POST',root,'{"prompt":"q"}',{'Content-Type':'text/plain'}),400,'INVALID_BODY');
  expectError(await send('POST',root,'{"prompt":"q"}',{'Content-Type':'application/json; charset=iso-8859-1'}),400,'INVALID_BODY');
  for(const encoding of ['gzip','br','deflate']) expectError(await send('POST',root,gzipSync('{bad'),{'Content-Encoding':encoding}),415,'UNSUPPORTED_CONTENT_ENCODING');
});
test('fixed responses do not reflect request secrets or raw exceptions',async()=>{
  const sentinel='secret-sentinel-task-v2-03';
  const r=await send('POST',root,'{'+sentinel);expectError(r,400,'INVALID_BODY');assert.equal(JSON.stringify(r).includes(sentinel),false);
  const res={locals:{requestId:'test'},headersSent:false,status(n){this.statusCode=n;return this;},json(data){this.data=data;return this;}};
  aiV2FinalErrorHandler(new Error(sentinel),{method:'POST'},res,()=>{throw new Error('unexpected next');});
  assert.equal(res.statusCode,500);assert.equal(res.data.error.code,'INTERNAL_ERROR');assert.equal('saveState' in res.data.error,false);assert.equal(JSON.stringify(res.data).includes(sentinel),false);
});
