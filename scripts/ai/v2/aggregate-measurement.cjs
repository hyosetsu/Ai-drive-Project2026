'use strict';
const operations=['ai.entry','ai.countTokens','ai.generateContent','db.acquire','db.query'];
function aggregate(rows,manifest){
  const failures=[],totals=Object.fromEntries(operations.map(k=>[k,0]));
  const expected=new Set(manifest.requests);
  if(!expected.size||expected.size!==manifest.requests.length)failures.push('empty/duplicate manifest');
  const grouped=new Map();
  for(const r of rows){if(r.run!==manifest.run||r.sha!==manifest.sha||r.environment!==manifest.environment||!expected.has(r.request))failures.push('unexpected identity');const a=grouped.get(r.request)||[];a.push(r);grouped.set(r.request,a);}
  for(const id of expected){const a=(grouped.get(id)||[]).sort((x,y)=>x.sequence-y.sequence);if(a.length<2||a[0]?.kind!=='accepted'||a.at(-1)?.kind!=='finished')failures.push('missing receipt '+id);
    const counts=Object.fromEntries(operations.map(k=>[k,0]));const events=new Set();
    for(let i=0;i<a.length;i++){const r=a[i];if(r.sequence!==i+1||events.has(r.event)||r.boot!==a[0].boot)failures.push('sequence/boot '+id);events.add(r.event);if(operations.includes(r.kind))counts[r.kind]++;else if(!['accepted','finished'].includes(r.kind)||i>0&&r.kind==='accepted'||i<a.length-1&&r.kind==='finished')failures.push('invalid event '+id);for(const k of operations)if(r.counts[k]!==counts[k])failures.push('counter mismatch '+id);}
    for(const k of operations)totals[k]+=counts[k];
  }
  return {status:failures.length?'invalid':'complete',failures,requests:expected.size,events:rows.length,boots:[...new Set(rows.map(r=>r.boot))],totals,zero:failures.length===0&&Object.values(totals).every(n=>n===0)};
}
module.exports={aggregate,operations};
