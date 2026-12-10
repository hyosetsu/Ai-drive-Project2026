'use strict';
// Separate process: the deployed app must stop V2 without importing DB or SDK.
const Module=require('node:module'),express=require('express');
const {Server}=require('node:http');
const load=Module._load,json=express.json,use=express.application.use,listen=Server.prototype.listen;
let forbiddenImports=0,parsed=0,generated=0,server,injected=false;
Module._load=function(name,...args){if(name==='pg'||/@google\/genai/.test(name)||/(?:^|[\\/])db(?:\.[cm]?js)?$/.test(name)){forbiddenImports++;throw Error('Forbidden dependency on stopped path');}return load.call(this,name,...args);};
express.json=options=>{const parser=json(options);return (req,res,next)=>{parsed++;return parser(req,res,next);};};
express.application.use=function(...args){if(!injected){injected=true;use.call(this,(req,_res,next)=>{if(process.env.TASK12_PEER)Object.defineProperty(req.socket,'remoteAddress',{configurable:true,value:process.env.TASK12_PEER});next();});}return use.apply(this,args);};
function listenOnLoopback(httpServer, callback) {
  server = listen.call(httpServer, 0, '127.0.0.1', callback);
  server.once('listening', () => process.send({ ready: true, port: server.address().port }));
  return server;
}
Server.prototype.listen = function (_port, _host, callback) {
  if (process.env.VERCEL) throw Error('Vercel must own the listener');
  return listenOnLoopback(this, callback);
};
process.on('message',message=>{if(message==='stats')process.send({forbiddenImports,parsed,generated});if(message==='finish')server.close(()=>process.exit(0));});
try {
  require('../../../dist/src/apps/ai/v2/aiV2Service.js').generateAiV2Answer=async()=>{generated++;throw Error('Forbidden generation');};
  const { default: httpServer } = require('../../../dist/index.js');
  if (process.env.VERCEL) {
    if (!(httpServer instanceof Server)) throw Error('Expected an exported HTTP server on Vercel');
    listenOnLoopback(httpServer);
  }
}
catch{process.send({ready:false,forbiddenImports});process.exitCode=1;process.disconnect();}
