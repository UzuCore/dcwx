// Wrangler d1 export does not accept --persist-to. Point its isolated config at the E2E state.
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,rmSync,symlinkSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {verifyDump,restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {runImport} from './legacy-import.mjs';
import {runConverter} from './gnuboard5-convert.mjs';
import {fixtureDump,fixtureConfig,post,comment} from '../tests/fixtures/gnuboard5.mjs';
import {inventoryGnuboard5} from './gnuboard5-files.mjs';
import {runIntake} from './legacy-attachment-intake.mjs';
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
  let author,secondAuthor,actor;
  try{
   author=db.prepare("SELECT id FROM users WHERE username='qa_service_owner' AND role='member' AND active=1").get()?.id;
   secondAuthor=db.prepare("SELECT id FROM users WHERE username='qa_service_staff' AND role='member' AND active=1").get()?.id;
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
  assert.ok(secondAuthor&&secondAuthor!==author,'Second synthetic E2E account required');
  const g5dump=join(dir,'gnuboard5.sql'),g5config=join(dir,'g5-config.json'),g5dir=join(dir,'g5-converted'),g5stage=join(dir,'g5-stage.sqlite');
  const config=fixtureConfig();config.source='qa-gnuboard5-export';config.boards[0].slug='qa-gnuboard5-archive';config.html_mode='safe';config.notice_mode='preserve';
  const syntheticDump=fixtureDump({boards:[{table:'free',rows:[post(1,{wr_option:'html1',wr_subject:'QA historical rich text',wr_content:'<p>Archived <b>formatted</b> text</p>',wr_comment:2}),comment(2,1),comment(3,1,{wr_comment_reply:'A',wr_datetime:'2024-01-02 09:00:02',mb_id:'old_writer'})],meta:{bo_notice:'1'}}]});
  writeFileSync(g5dump,syntheticDump);writeFileSync(g5config,JSON.stringify(config));
  const conversion=runConverter({dump:g5dump,config:g5config,output:g5dir,confirm:'reviewed-public'});
  assert.equal(conversion.output_written,true);assert.equal(conversion.rich_posts,1);assert.equal(conversion.pinned_posts,1);assert.deepEqual(conversion.included,{boards:1,posts:1,comments:2,authors:2});
  const g5input=join(g5dir,'legacy.json'),g5map=join(g5dir,'author-map.json'),authorMap=JSON.parse(readFileSync(g5map,'utf8'));
  for(const a of authorMap.authors)a.user_id=a.source_id==='old_writer'?author:secondAuthor;
  writeFileSync(g5map,JSON.stringify(authorMap));
  const g5args={snapshot:file,input:g5input,mapping:g5map,actor};
  assert.equal((await runImport(g5args)).output_written,false);
  assert.equal((await runImport({...g5args,output:g5stage})).output_written,true);
  assert.equal(fingerprint(),before);assert.equal(readFileSync(g5dump,'utf8'),syntheticDump);
  const g5db=new DatabaseSync(g5stage,{readOnly:true});
  try{
   const counts=verifyDatabase(g5db);assert.equal(counts.posts,verified.counts.posts+1);assert.equal(counts.comments,verified.counts.comments+2);assert.equal(counts.users,verified.counts.users);
   assert.ok(g5db.prepare("SELECT 1 FROM boards b JOIN board_groups g ON g.id=b.group_id WHERE b.slug='qa-gnuboard5-archive' AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND g.members_only=1").get());
   assert.equal(g5db.prepare("SELECT COUNT(*) AS n FROM legacy_import_items WHERE source=?").get(config.source).n,4);
   assert.deepEqual({...g5db.prepare("SELECT body,body_html,pinned FROM posts WHERE title='QA historical rich text'").get()},{body:'Archived formatted text',body_html:'<p>Archived <strong>formatted</strong> text</p>',pinned:1});
  }finally{g5db.close()}
  console.log('Gnuboard5 SQL -> conversion -> actual Wrangler export staging -> verified archive PASS');
  const fileRoot=join(dir,'g5-data-file');mkdirSync(join(fileRoot,'free'),{recursive:true});
  const fileBytes=Buffer.from('QA file fixture');
  writeFileSync(join(fileRoot,'free','qa.bin'),fileBytes);
  const fileDump=fixtureDump({boards:[{table:'free',rows:[post(1,{wr_file:1})]}],files:[{bo_table:'free',wr_id:1,bf_source:'QA.bin',bf_file:'qa.bin',bf_filesize:fileBytes.length}]});
  const inventory=inventoryGnuboard5(fileDump,config,fileRoot);
  assert.equal(inventory.complete,true);assert.equal(inventory.verified_bytes,fileBytes.length);assert.equal(inventory.files[0].sha256,createHash('sha256').update(fileBytes).digest('hex'));
  console.log('Gnuboard5 local attachment inventory and SHA-256 PASS');
  // Exercise the actual Wrangler-export-derived archive and a separate local
  // object mirror. No original R2 state, remote credentials or live bucket.
  const pkg=join(dir,'intake-package'),pkgObjects=join(pkg,'objects'),intakeDir=join(dir,'intake-stage');
  mkdirSync(pkg,{mode:0o700});mkdirSync(pkgObjects,{mode:0o700});
  const sha=createHash('sha256').update(fileBytes).digest('hex'),bytes=fileBytes.length;
  writeFileSync(join(pkgObjects,sha+'.blob'),fileBytes,{mode:0o600});
  const policy={bo_list_level:1,bo_read_level:1,bo_download_level:1,bo_read_point:0,bo_download_point:0,bo_use_secret:1,bo_device:'both',bo_use_cert:'',gr_id:'public',gr_use_access:0,gr_device:'both'};
  const manifest=JSON.stringify({format:'cloudboard-private-attachment-package-v1',source_snapshot_sha256:createHash('sha256').update(syntheticDump).digest('hex'),scope:{free:config.boards[0].slug},boards:{free:{target_slug:config.boards[0].slug,target_name:'QA archive',policy,posts:1,comments:2}},summary:{files:1,logical_bytes:bytes,unique_objects:1,unique_bytes:bytes,ordinary_upload_limit_bytes:20000000},files:[{source_board:'free',target_slug:config.boards[0].slug,source_id:1,source_post_id:1,source_kind:'post',slot:0,source_path:'free/qa.bin',original_name:'QA.bin',bytes,sha256:sha,blob:'objects/'+sha+'.blob',restricted_thread:false,above_ordinary_limit:false,target_post_id:null,target_attachment_id:null,publication:'held_private_admin_review'}],count_adjustments:[],policy:{public:false,local_only:true,remote_upload:false,d1_rows_created:false,ordinary_upload_limit_changed:false,requires_admin_review:true}});
  const manifestSha=createHash('sha256').update(manifest).digest('hex');
  writeFileSync(join(pkg,'manifest.json'),manifest,{mode:0o600});
  writeFileSync(join(pkg,'complete.json'),JSON.stringify({format:'cloudboard-private-attachment-complete-v1',manifest_sha256:manifestSha,files:1,unique_objects:1,unique_bytes:bytes,remote_uploaded:false}),{mode:0o600});
  const archive=new DatabaseSync(g5stage,{readOnly:true});
  let batchSha,quotaBefore;
  try{batchSha=archive.prepare('SELECT digest FROM legacy_import_batches WHERE source=?').get(config.source).digest;quotaBefore=archive.prepare('SELECT used_bytes FROM storage_quota WHERE id=1').get().used_bytes}finally{archive.close()}
  const intakeArgs={snapshot:g5stage,packagePath:pkg,source:config.source,manifestSha,batchSha,actor};
  const stageFingerprint=createHash('sha256').update(readFileSync(g5stage)).digest('hex');
  assert.equal((await runIntake(intakeArgs)).eligible,1);
  const staged=await runIntake({...intakeArgs,output:intakeDir,confirm:'stage-private'});
  assert.equal(staged.files,1);assert.equal(staged.bytes,bytes);assert.equal(staged.remote_uploaded,false);
  assert.equal((await runIntake({...intakeArgs,output:intakeDir,confirm:'stage-private',resume:true})).reserved,0);
  const checked=new DatabaseSync(join(intakeDir,'review.sqlite'),{readOnly:true});
  let objectKey;
  try{
   verifyDatabase(checked);const row=checked.prepare('SELECT object_key,state,bytes FROM legacy_attachment_intake WHERE source=?').get(config.source);
   assert.equal(row.state,'verified');assert.equal(row.bytes,bytes);objectKey=row.object_key;
   assert.equal(checked.prepare('SELECT used_bytes FROM storage_quota WHERE id=1').get().used_bytes,quotaBefore+bytes);
  }finally{checked.close()}
  const localBucket=join(dir,'intake-r2-only'),r2Object='cloudboard-files/'+objectKey,download=join(dir,'intake-r2-readback.bin');
  const localR2=(verb,args=[])=>{
   const result=spawnSync(process.execPath,[resolve('node_modules/wrangler/bin/wrangler.js'),'r2','object',verb,r2Object,'--local','--persist-to',localBucket,'--config',join(dir,'wrangler.jsonc'),...args],{encoding:'utf8',timeout:60000});
   assert.equal(result.status,0,'Isolated local R2 '+verb+' failed');
  };
  localR2('put',['--file',join(intakeDir,'objects',objectKey.slice(7)+'.blob'),'--content-type','application/octet-stream','--storage-class','Standard']);
  localR2('get',['--file',download]);assert.equal(createHash('sha256').update(readFileSync(download)).digest('hex'),sha);
  localR2('delete');
  assert.equal((await runIntake({...intakeArgs,output:intakeDir,confirm:'stage-private',cancel:true})).removed,1);
  const cancelled=new DatabaseSync(join(intakeDir,'review.sqlite'),{readOnly:true});
  try{verifyDatabase(cancelled);assert.equal(cancelled.prepare('SELECT used_bytes FROM storage_quota WHERE id=1').get().used_bytes,quotaBefore)}finally{cancelled.close()}
  assert.equal(createHash('sha256').update(readFileSync(g5stage)).digest('hex'),stageFingerprint);
  assert.equal(fingerprint(),before);
  console.log('Private attachment intake -> local mirror -> isolated local R2 readback -> cleanup PASS');
 }
}finally{rmSync(dir,{recursive:true,force:true});}
