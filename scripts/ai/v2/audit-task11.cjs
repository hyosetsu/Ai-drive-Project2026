'use strict';
// Resolve every adopted test ID to named, passing assertions; never infer remote success.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const dir='docs/ai/v2/evidence/',run=JSON.parse(fs.readFileSync(dir+'task-v2-11-run.json','utf8'));
assert.equal(run.status,'pass');assert.equal(run.historicalEvidenceRestored,true);
for(const [file,hash]of Object.entries(run.sourceSha256))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash,'Measured source changed: '+file);
const evidence=new Map(run.phases.filter(p=>p.tests).map(p=>[p.name,{...p,names:[...fs.readFileSync(p.tap,'utf8').matchAll(/^\s*# Subtest: (.+)$/gm)].map(m=>m[1])}]));
const refs={
  '01':[['unit','initial state disabled until successful list'],['full-flow','served V2 assets']],
  '02':[['unit','new conversation creates no API/DB request'],['full-flow','reload is unselected']],
  '03':[['full-flow','40-codepoint titles'],['reads','same-title list']],
  '04':[['unit','A/B/A switching']],
  '05':[['full-flow','reload is unselected']],
  '06':[['reads','exactly latest 20 of 21'],['unit','latest 20 descending API turns']],
  '07':[['reads','zero conversations'],['unit','empty list and empty conversation']],
  '08':[['full-flow','UI initial and additional POST'],['initial','normal first POST']],
  '09':[['full-flow','UI initial and additional POST'],['unit','additional 201 uses fixed conversation']],
  '10':[['unit','[0156] saved turns produce exact scoped contents']],
  '11':[['unit','A second question roles user/model/user']],
  '12':[['reads','B: isolated history'],['full-flow','six saved turns'],['unit','different selected conversations']],
  '13':[['unit','no HTTP success before COMMIT']],
  '14':[['unit','prompt rejects missing|prompt rejects null|prompt rejects numeric']],
  '15':[['unit','prompt rejects empty|prompt rejects whitespace|prompt rejects zero-width']],
  '16':[['unit','prompt accepts 2000|prompt rejects 2001|valid Unicode boundary']],
  '17':[['unit','prompt accepts keep|prompt accepts 2000 emoji']],
  '18':[['unit','HTTP invalid ID|maximum valid BIGINT ID']],
  '19':[['reads','nonexistent valid ID 404'],['concurrency','invalid/missing IDs']],
  '20':[['unit','UTF-8 JSON body 1638']],
  '21':[['unit','HTTP rejects JSON/body boundary|wrong Content-Type']],
  '22':[['reads','DB outages return distinct fixed 503'],['full-flow','actual read acquisition failure']],
  '23':[['reads','DB outages return distinct fixed 503'],['unit','history failure clears old content']],
  '24':[['unit','DB failure stops before generation'],['concurrency','AI/context/empty-answer failures']],
  '25':[['initial','AI failure leaves counts unchanged'],['unit','unsafe output empty|AI exception has no DB']],
  '26':[['initial','turn INSERT failure rolls back']],
  '27':[['concurrency','INSERT failure rolls back and unlocks']],
  '28':[['initial','lost success response'],['concurrency','COMMIT acknowledgement loss'],['unit','AC01/02/03']],
  '29':[['unit','AC01/02/03']],
  '30':[['unit','AC06: additional unknown|AC04/05']],
  '31':[['unit','AC04/05']],
  '32':[['unit','rapid submits']],
  '33':[['unit','rapid submits|pagehide aborts submission|stale GET stop during POST']],
  '34':[['concurrency','same conversation: second HTTP POST']],
  '35':[['concurrency','different conversations run concurrently']],
  '36':[['concurrency','AI/context/empty-answer failures|failed cleanup is unsafe']],
  '37':[['concurrency','expired old process cannot save']],
  '38':[['concurrency','save/expiry contention']],
  '39':[['concurrency','real 30s AI / 45s browser / 60s server'],['unit','45s configured timer']],
  '40':[['schema','foreign key|FK|orphan'],['reads','same-time turns'],['full-flow','no DB truncation']],
  '41':[['full-flow','SQL and HTML payloads']],
  '42':[['full-flow','served V2 assets'],['unit','pagehide clears sensitive view|stale GET stop during POST']],
  '43':[['unit','disabled NODE_ENV production|disabled VERCEL_ENV production']],
  '44':[['unit','disabled flag|disabled unsupported environment|initial and late DEMO_DISABLED']],
  '46':[['unit','disabled .*precedes parsing']],
  '48':[['full-flow','real V1/TOP/TODO/DB/products regression|V1 stop still bypasses']],
  'A01':[['concurrency','post-COMMIT context includes preceding saved turn']],
  'A02':[['concurrency','real 30s AI / 45s browser / 60s server']],
  'A03':[['unit','disabled Preview despite branch']],
  'A04':[['unit','confirmed .*preserves input'],['full-flow','UI .*preserves input/DB']],
  'A05':[['initial','save started before deadline'],['unit','deadline during BEGIN|deadline after generation']],
  'A07':[['recovery','expired recovery refuses unsafe DB state']],
  'A08':[['unit','prompt rejects NUL|lone.*surrogate|invalid AI answer is not saved|only visible text persists']],
  'A09':[['gemini-mock','limit preserves DB'],['full-flow','UI input-limit|UI output-limit']],
};
const excluded={
  '45':'DEC-V2-11でPreview正常系を採用していない。認証保護を変更・有効化していない。停止模擬はA03で確認。',
  '47':'ローカル単一プロセスを採用。Preview複数実行単位の正常系は未採用。独立DB接続の排他は34～38で別途実測。',
  'A06':'Previewを許可・保護変更する運用を実施しない。環境フラグは停止を維持。公開操作の順序実証は未実施で合格にしない。',
};
const partial=new Set(['43','44','46','A03']);
const doc=fs.readFileSync('docs/ai/v2/design.md','utf8'),resultsPath='docs/ai/v2/04_test_results.md';
const registry=fs.readFileSync(resultsPath,'utf8').split(/\r?\n/).filter(line=>/^\| TEST-DRAFT-(?:\d{2}|A\d{2}) \|/.test(line));assert.equal(registry.length,57);
const numbers=text=>text.split(/[、,]/).flatMap(part=>{const m=part.match(/(\d+)(?:[～〜-](\d+))?/);return !m?[]:Array.from({length:Number(m[2]??m[1])-Number(m[1])+1},(_,i)=>Number(m[1])+i);});
const reqToDes=new Map([...doc.matchAll(/^\| REQ-V2-(\d{2}) \|[^|]*\| ([^|]+) \|/gm)].map(m=>[Number(m[1]),numbers(m[2])]));assert.equal(reqToDes.size,39);
const inherited=JSON.parse(fs.readFileSync(dir+'task-v2-10-summary.json','utf8'));
for(const p of ['public/ai/v2/app.js','public/ai/v2/index.html','public/ai/v2/style.css'])assert.equal(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),inherited.sourceSha256[p],'Browser evidence source changed: '+p);
const rows=registry.map(line=>{
  const columns=line.split('|'),id=columns[1].trim().replace('TEST-DRAFT-',''),requirements=numbers(columns[3]);
  const item={id:'TEST-DRAFT-'+id,plannedEnvironment:columns[2].trim(),requirements:requirements.map(n=>'REQ-V2-'+String(n).padStart(2,'0')),designReferences:[...new Set(requirements.flatMap(n=>reqToDes.get(n)??[]))].sort((a,b)=>a-b).map(n=>'DES-V2-'+String(n).padStart(2,'0')),operation:columns[4].trim(),expected:columns[5].trim()};
  if(excluded[id])return {...item,status:'適用対象外',reason:excluded[id],remoteStatus:'未実施・有効化なし',evidence:['docs/ai/v2/04_test_results.md']};
  assert.ok(refs[id],'Missing ID mapping '+id);
  const assertions=refs[id].map(([phase,pattern])=>{const found=evidence.get(phase);assert.ok(found&&found.status==='pass','Phase not pass '+phase);const matches=found.names.filter(n=>new RegExp(pattern).test(n));assert.ok(matches.length,'No named assertion: '+id+' / '+pattern);return {phase,tap:found.tap,testNames:matches};});
  return {...item,status:partial.has(id)?'一部合格':'合格',scope:partial.has(id)?'環境停止模擬・ローカル画面のみ。実配置の確認はTASK-V2-12で未実施。':'ローカル・単体模擬・隔離DB（実ブラウザは09/10の同一画面ソース証跡を継承）',remoteStatus:partial.has(id)?'未実施（TASK-V2-12）':undefined,assertions};
});
assert.equal(new Set(rows.map(r=>r.id)).size,57);assert.equal(new Set(rows.flatMap(r=>r.requirements)).size,39);
const acceptance=[['01','28'],['02','29','30'],['03','29'],['04','31'],['05','30','31'],['06','30','36','37','38']].map(([id,...tests])=>({id:'AC-V2-17-'+id,status:'合格',tests:tests.map(n=>'TEST-DRAFT-'+n)}));
const counts=Object.fromEntries(['合格','一部合格','適用対象外'].map(status=>[status,rows.filter(r=>r.status===status).length]));
const report={task:'TASK-V2-11',status:'complete_for_local_scope',recordedAt:new Date().toISOString(),baseCommit:run.baseCommit,tests:run.tests,counts,allProjectAcceptanceComplete:false,remoteEnvironmentVerified:false,rows,acceptance,inheritedBrowserEvidence:['task-v2-09-browser-observations.json','task-v2-10-browser-observations.json','task-v2-10-browser-db.json'],remaining:'TASK-V2-12 real environment placement/stopping checks; no Preview activation',sourceSha256:run.sourceSha256};
fs.writeFileSync(dir+'task-v2-11-matrix.json',JSON.stringify(report,null,2)+'\n');
let results=fs.readFileSync(resultsPath,'utf8').replace(/\r\n/g,'\n');for(const row of rows){const original=registry.find(line=>line.includes('| '+row.id+' |')),c=original.split('|');c[c.length-3]=' [TASK-V2-11対応表](evidence/task-v2-11-matrix.json) '+(row.assertions?row.assertions.map(a=>a.phase).join('・'):'DEC-V2-11')+' ';c[c.length-2]=' '+row.status+(row.remoteStatus?'（'+row.remoteStatus+'）':'（ローカル適用範囲）')+' ';results=results.replace(original,c.join('|'));}fs.writeFileSync(resultsPath,results);
console.log(JSON.stringify({task:report.task,status:report.status,counts,requirements:39,acceptance:6,tests:run.tests}));
