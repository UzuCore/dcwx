// Wrangler d1 export does not accept --persist-to. Point its isolated config at the E2E state.
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,rmSync,symlinkSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {verifyDump,restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {runImport} from './legacy-import.mjs';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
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
 if(process.argv.includes('--legacy-import')){
  const {db}=restoreTrustedDump(file);
  let author,actor;
  try{
   author=db.prepare("SELECT id FROM users WHERE username='qa_service_owner' AND role='member' AND active=1").get()?.id;
   actor=db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 ORDER BY id LIMIT 1").get()?.id;
  }finally{db.close();}
  assert.ok(author&&actor,'Synthetic E2E accounts required');
  const source='qa-legacy-export',input=join(dir,'legacy.json'),mapping=join(dir,'author-map.json'),output=join(dir,'staged.sqlite');
  writeFileSync(input,JSON.stringify({format:'cloudboard-public-text-v1',source,boards:[{id:'b',slug:'qa-legacy-archive',name:'QA Legacy Archive',visibility:'public'}],posts:[{id:'p',board_id:'b',author:'a',title:'QA imported text',body:'Synthetic archive content',created_at:946684800,updated_at:946684800,visibility:'public',format:'text',attachment_count:0,pinned:false}],comments:[{id:'c',post_id:'p',author:'a',body:'Synthetic comment',created_at:946684801,parent_id:null,visibility:'public',format:'text'}]}));
  writeFileSync(mapping,JSON.stringify({format:'cloudboard-author-map-v1',source,authors:[{source_id:'a',user_id:author}]}));
  const fingerprint=()=>createHash('sha256').update(readFileSync(file)).digest('hex');
  const before=fingerprint(),args={snapshot:file,input,mapping,actor};
  assert.equal((await runImport(args)).output_written,false);assert.ok(!existsSync(output));
  const result=await runImport({...args,output});assert.equal(result.output_written,true);assert.equal(fingerprint(),before);
  const saved=new DatabaseSync(output,{readOnly:true});
  try{
   const counts=verifyDatabase(saved);assert.equal(counts.posts,verified.counts.posts+1);assert.equal(counts.comments,verified.counts.comments+1);
   assert.equal(counts.users,verified.counts.users);
   assert.ok(saved.prepare("SELECT 1 FROM boards b JOIN board_groups g ON g.id=b.group_id WHERE b.slug='qa-legacy-archive' AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND g.members_only=1").get());
   assert.equal(saved.prepare("SELECT COUNT(*) AS n FROM legacy_import_items WHERE source=?").get(source).n,3);
  }finally{saved.close();}
  console.log('Actual Wrangler export -> preview -> staged SQLite -> verified archive PASS');
 }
}finally{rmSync(dir,{recursive:true,force:true});}
