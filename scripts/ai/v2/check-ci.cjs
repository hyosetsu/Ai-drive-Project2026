'use strict';
// CI has no database or AI credentials. Live isolated-DB checks are separate evidence.
const fs=require('node:fs'),{spawnSync}=require('node:child_process');
const files=['tests/ai','tests/ai/v2'].flatMap(dir=>fs.readdirSync(dir).filter(n=>n.endsWith('.test.cjs')&&!n.endsWith('.integration.test.cjs')&&n!=='database.test.cjs').map(n=>dir+'/'+n));
const r=spawnSync(process.execPath,['--test',...files],{stdio:'inherit',windowsHide:true,env:{...process.env,AI_V2_DB_TEST_ENABLED:'false',AI_V2_REAL_AI_TEST_ENABLED:'false',GEMINI_API_KEY:'',GOOGLE_API_KEY:''}});
process.exitCode=r.status??1;
