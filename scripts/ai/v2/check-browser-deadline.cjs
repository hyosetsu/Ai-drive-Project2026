'use strict';
// Standalone browser timer probe; no app, database, AI, credentials or external requests.
const {createServer}=require('node:http');
const fs=require('node:fs');
const html=`<!doctype html><meta charset="utf-8"><title>V2 browser deadline probe</title>
<h1>45-second browser timeout probe</h1><pre id="result">Running...</pre><script>
(async()=>{const start=performance.now(),abort=new AbortController();let outcome='unexpected_success';
const timer=setTimeout(()=>abort.abort(),45000);
try{await fetch('/probe',{signal:abort.signal,cache:'no-store'});}catch(e){outcome=e.name;}
clearTimeout(timer);const result={task:'TASK-V2-07',outcome,elapsedMs:performance.now()-start,userAgent:navigator.userAgent,
status:outcome==='AbortError'&&performance.now()-start>=44500&&performance.now()-start<47500?'pass':'fail'};
document.querySelector('#result').textContent=JSON.stringify(result,null,2);
await fetch('/result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(result)});
})();</script>`;
let done=false;
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.method==='GET'&&req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);return;}
  if(req.method==='GET'&&req.url==='/probe'){const timer=setTimeout(()=>res.end('late'),60000);res.on('close',()=>clearTimeout(timer));return;}
  if(req.method==='POST'&&req.url==='/result'){
    let body='';for await(const chunk of req){body+=chunk;if(body.length>4096){res.writeHead(413);res.end();return;}}
    try{const result=JSON.parse(body);if(result.task!=='TASK-V2-07'||typeof result.elapsedMs!=='number')throw new Error();
      done=true;fs.writeFileSync('docs/ai/v2/evidence/task-v2-07-browser.json',JSON.stringify({...result,finishedAt:new Date().toISOString()},null,2)+'\n');
      console.log(JSON.stringify(result));res.end('ok');setTimeout(()=>{server.closeAllConnections();server.close();clearTimeout(deadline);},500);
    }catch{res.writeHead(400);res.end();}return;
  }
  res.writeHead(404);res.end();
});
const deadline=setTimeout(()=>{if(!done){console.error('Browser probe not completed');process.exitCode=1;}server.closeAllConnections();server.close();},90000);
server.listen(0,'127.0.0.1',()=>console.log('BROWSER_PROBE_URL=http://127.0.0.1:'+server.address().port+'/'));
