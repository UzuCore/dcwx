// Wrangler d1 export does not accept --persist-to. Point its isolated config at the E2E state.
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {verifyDump} from './backup-verify.mjs';
const state=resolve('.wrangler/e2e');
if(!existsSync(join(state,'private','initial-admin.json'))||!existsSync(join(state,'v3','d1')))throw Error('Isolated E2E fixture required');
const dir=mkdtempSync(join(tmpdir(),'cloudboard-export-qa-'));
try{
 copyFileSync('wrangler.jsonc',join(dir,'wrangler.jsonc'));
 mkdirSync(join(dir,'.wrangler'));
 symlinkSync(state,join(dir,'.wrangler','state'),process.platform==='win32'?'junction':'dir');
 const file=join(dir,'qa.sql');
 const r=spawnSync(process.execPath,[resolve('node_modules/wrangler/bin/wrangler.js'),'d1','export','cloudboard-db','--local','--config',join(dir,'wrangler.jsonc'),'--output',file],{encoding:'utf8',timeout:60000});
 if(r.status!==0)throw Error('Isolated D1 export failed');
 const verified=verifyDump(file);
 if(verified.counts.users<2||verified.counts.visit_buckets<1)throw Error('Unexpected export fixture');
 console.log('Local D1 export restore verified: '+verified.bytes+' bytes');
}finally{rmSync(dir,{recursive:true,force:true});}
