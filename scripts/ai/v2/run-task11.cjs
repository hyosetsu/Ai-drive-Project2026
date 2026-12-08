'use strict';
// Serial isolated-DB regression runner; historical evidence is restored byte-for-byte.
const fs=require('node:fs'),path=require('node:path'),{spawn,execFileSync}=require('node:child_process'),{createHash}=require('node:crypto');
require('dotenv').config({quiet:true});
const dir='docs/ai/v2/evidence',output=path.join(dir,'task-v2-11-run.json');
let report={task:'TASK-V2-11',status:'running',startedAt:new Date().toISOString(),baseCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim(),node:process.version,phases:[],realAiCalls:0};
if(process.argv.includes('--resume')){
  const previous=JSON.parse(fs.readFileSync(output,'utf8'));
  if(previous.baseCommit!==report.baseCommit)throw Error('Resume requires same base commit');
  report={...previous,status:'running',resumedAt:new Date().toISOString(),interruptedPhases:previous.phases.filter(p=>p.status!=='pass').map(p=>({name:p.name,status:'interrupted',startedAt:p.startedAt})),phases:previous.phases.filter(p=>p.status==='pass')};
}
const persist=()=>fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
const saved=new Map(fs.readdirSync(dir).filter(n=>/^task-v2-(?!11-)/.test(n)&&/\.(json|tap)$/.test(n)).map(n=>[n,fs.readFileSync(path.join(dir,n))]));
const env={...process.env,AI_V2_REAL_AI_TEST_ENABLED:'false',AI_V2_REGRESSION_EVIDENCE:'true',AI_V2_RUN_AUDIT:'true'};
for(const key of ['GEMINI_API_KEY','GOOGLE_API_KEY','GOOGLE_APPLICATION_CREDENTIALS','GOOGLE_GENAI_USE_VERTEXAI'])env[key]='';
async function phase(name,args,db=false,wall=false){
  const completed=report.phases.find(p=>p.name===name&&p.status==='pass');
  if(completed){if(!fs.existsSync(completed.tap)||completed.exitCode!==0||(args.includes('--test')&&(completed.fail!==0||completed.skipped!==0)))throw Error('Resume evidence invalid');console.log(JSON.stringify({phase:name,status:'previously-passed'}));return;}
  const item={name,status:'running',startedAt:new Date().toISOString(),args,isolatedDb:db,evidence:[]};report.phases.push(item);persist();console.log(JSON.stringify({phase:name,status:'running'}));
  const tapPath=path.join(dir,'task-v2-11-'+name+'.tap');let stdout='',stderr='';
  try{
    const code=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,args,{windowsHide:true,env:{...env,AI_V2_DB_TEST_ENABLED:db?'true':'false',AI_V2_WALL_CLOCK_TEST_ENABLED:wall?'true':'false'},stdio:['ignore','pipe','pipe']});child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data);child.once('error',reject);child.once('close',resolve);});
    fs.writeFileSync(tapPath,stdout+stderr);item.tap=tapPath;item.exitCode=code;
    if(args.includes('--test')){
      for(const kind of ['tests','pass','fail','skipped']){const match=stdout.match(new RegExp('^# '+kind+' (\\d+)$','m'));item[kind]=match?Number(match[1]):null;}
      if(item.fail!==0||item.skipped!==0||!item.tests)throw Error('Unpassed or skipped tests');
    }
    if(code!==0)throw Error('Phase exited unsuccessfully');item.status='pass';
  }catch{item.status='fail';throw Error('TASK-V2-11 phase failed: '+name);}
  finally{
    for(const [n,bytes]of saved){const p=path.join(dir,n),current=fs.readFileSync(p);if(!current.equals(bytes)){
      const copy=path.join(dir,'task-v2-11-'+name+'-'+n.replace(/^task-v2-/,''));fs.writeFileSync(copy,current);item.evidence.push(copy);fs.writeFileSync(p,bytes);
      if(n.endsWith('.json')){const data=JSON.parse(current.toString('utf8').replace(/^\uFEFF/,''));if(data.status&&data.status!=='pass'){item.status='fail';report.status='fail';}}
    }}item.finishedAt=new Date().toISOString();persist();console.log(JSON.stringify({phase:name,status:item.status,tests:item.tests,pass:item.pass}));
  }
  if(item.status!=='pass')throw Error('Nonpassing generated evidence');
}
(async()=>{
  if(process.env.AI_V2_DB_TEST_ENABLED!=='true'||process.env.V1_BASELINE_ISOLATION_CONFIRMED!=='true')throw Error('Explicit isolated DB opt-in required');
  const url=new URL(process.env.DATABASE_URL);if(url.hostname!==process.env.V1_BASELINE_DB_HOST||url.pathname!=='/ai_v2_development')throw Error('Unexpected database');
  const compiler=path.resolve(path.dirname(require.resolve('typescript/package.json')),require('typescript/package.json').bin.tsc);
  await phase('build',[compiler]);
  await phase('syntax',['--check','public/ai/v2/app.js']);
  const memory=fs.readdirSync('tests/ai/v2').filter(n=>n.endsWith('.test.cjs')&&!n.endsWith('.integration.test.cjs')&&n!=='database.test.cjs').map(n=>'tests/ai/v2/'+n);
  const legacy=fs.readdirSync('tests/ai').filter(n=>n.endsWith('.test.cjs')).map(n=>'tests/ai/'+n);
  await phase('unit',['--test','--test-reporter=tap',...memory,...legacy]);
  for(const [name,file,wall]of [['schema','database.test.cjs',false],['reads','reads.integration.test.cjs',false],['initial','initial.integration.test.cjs',false],['gemini-mock','gemini.integration.test.cjs',false],['concurrency','concurrency.integration.test.cjs',true],['recovery','recovery.integration.test.cjs',false],['full-flow','full-flow.integration.test.cjs',false]])await phase(name,['--test','--test-reporter=tap','tests/ai/v2/'+file],true,wall);
  report.status='pass';report.tests=report.phases.reduce((n,p)=>n+(p.tests??0),0);report.historicalEvidenceRestored=[...saved].every(([n,b])=>fs.readFileSync(path.join(dir,n)).equals(b));
  report.sourceSha256=Object.fromEntries(['index.ts',...fs.readdirSync('src/apps/ai/v2').map(n=>'src/apps/ai/v2/'+n),...fs.readdirSync('public/ai/v2').map(n=>'public/ai/v2/'+n),...memory,'tests/ai/v2/full-flow.integration.test.cjs','scripts/ai/v2/run-task11.cjs'].sort().map(p=>[p,createHash('sha256').update(fs.readFileSync(p)).digest('hex')]));
})().catch(error=>{report.status='fail';console.error(error.message);process.exitCode=1;}).finally(()=>{report.finishedAt=new Date().toISOString();persist();console.log(JSON.stringify({task:report.task,status:report.status,tests:report.tests}));});
