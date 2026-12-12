// Offline-only administrator attachment intake. The object mirror is local,
// never a live R2 bucket, and verified rows are not public attachments.
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {constants,existsSync,lstatSync,fstatSync,realpathSync,readFileSync,readSync,openSync,closeSync,writeSync,writeFileSync,fsyncSync,linkSync,unlinkSync,mkdirSync,readdirSync,statfsSync} from 'node:fs';
import {isAbsolute,resolve,join,dirname,relative,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkCurrentSchema} from './legacy-import.mjs';
import {verifyDatabase} from './backup-verify.mjs';
import {safeFileName,MAX_FILE_BYTES} from '../src/storage.ts';
import {fileRequirementDigest} from './legacy-review-files.mjs';

const MAX_FILE=256*1024*1024,MAX_TOTAL=3*1024**3,MAX_MANIFEST=32*1024**2,MAX_DB=64*1024**2,MAX_FILES=100;
const SHA=/^[0-9a-f]{64}$/,SOURCE=/^[a-z][a-z0-9-]{1,29}$/,BOARD=/^[A-Za-z0-9_]{1,20}$/,SLUG=/^[a-z][a-z0-9-]{1,39}$/;
const check=(ok,code)=>{if(!ok)throw Error(code)};
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const hash=x=>createHash('sha256').update(x).digest('hex');
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const control=/[\u0000-\u001f\u007f]/;
const badUnicode=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
function localPath(p){
 check(typeof p==='string'&&isAbsolute(p)&&!/^[/\\]{2}/.test(p),'local_absolute_path_required');
 const path=resolve(p);check(same(realpathSync.native(path),path),'noncanonical_path');return path;
}
function privateDir(p){
 const path=localPath(p),s=lstatSync(path);check(s.isDirectory()&&!s.isSymbolicLink(),'private_directory_required');
 if(process.platform!=='win32')check(s.uid===process.getuid()&&(s.mode&0o777)===0o700,'private_directory_required');
 return path;
}
function openRead(path,size,privateFile=true){
 path=localPath(path);
 const st=lstatSync(path);check(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size===size,'unsafe_or_changed_file');
 if(privateFile&&process.platform!=='win32')check(st.uid===process.getuid()&&(st.mode&0o777)===0o600,'private_file_required');
 const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
 try{
  const s=fstatSync(fd);
  check(s.isFile()&&s.nlink===1&&s.dev===st.dev&&s.ino===st.ino&&s.size===st.size&&s.mtimeMs===st.mtimeMs&&s.ctimeMs===st.ctimeMs,'file_changed');
  return {fd,st:s,path};
 }catch(e){closeSync(fd);throw e}
}
function unchanged(f){
 const s=fstatSync(f.fd),p=lstatSync(f.path);
 for(const t of [s,p])check(t.isFile()&&!t.isSymbolicLink()&&t.nlink===1&&t.dev===f.st.dev&&t.ino===f.st.ino&&t.size===f.st.size&&t.mtimeMs===f.st.mtimeMs&&t.ctimeMs===f.st.ctimeMs,'file_changed');
 check(same(realpathSync.native(f.path),f.path),'file_changed');
}
function hashFile(path,size,expected,out){
 const f=openRead(path,size),h=createHash('sha256'),buf=Buffer.allocUnsafe(1024*1024);
 let remaining=size;
 try{
  while(remaining){
   const n=readSync(f.fd,buf,0,Math.min(buf.length,remaining),null);check(n>0,'short_read');remaining-=n;h.update(buf.subarray(0,n));
   if(out!==undefined){let off=0;while(off<n){const w=writeSync(out,buf,off,n-off);check(w>0,'short_write');off+=w}}
  }
  check(readSync(f.fd,buf,0,1,null)===0,'file_changed');unchanged(f);
  const digest=h.digest('hex');if(expected)check(digest===expected,'payload_hash_mismatch');return digest;
 }finally{closeSync(f.fd)}
}
function readSmall(path,limit){
 const size=lstatSync(path).size;check(int(size,1,limit),'input_size');
 const f=openRead(path,size);
 try{const bytes=readFileSync(f.fd);check(bytes.length===size,'file_changed');unchanged(f);return bytes}finally{closeSync(f.fd)}
}
function json(bytes){try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{throw Error('invalid_json')}}
function publicPolicy(p){
 return p&&[0,1].includes(p.bo_list_level)&&[0,1].includes(p.bo_read_level)&&[0,1].includes(p.bo_download_level)&&p.bo_read_point===0&&p.bo_download_point===0&&[0,1].includes(p.bo_use_secret)&&p.bo_device==='both'&&p.bo_use_cert===''&&p.gr_use_access===0&&p.gr_device==='both';
}
export function normalizePackage(raw,completion,manifestSha,source){
 check(typeof source==='string'&&SOURCE.test(source)&&typeof manifestSha==='string'&&SHA.test(manifestSha),'review_identity');
 check(exact(raw,['format','source_snapshot_sha256','scope','boards','summary','files','count_adjustments','policy'])&&raw.format==='cloudboard-private-attachment-package-v1'&&typeof raw.source_snapshot_sha256==='string'&&SHA.test(raw.source_snapshot_sha256),'package_format');
 check(exact(raw.policy,['public','local_only','remote_upload','d1_rows_created','ordinary_upload_limit_changed','requires_admin_review'])&&raw.policy.public===false&&raw.policy.local_only===true&&raw.policy.remote_upload===false&&raw.policy.d1_rows_created===false&&raw.policy.ordinary_upload_limit_changed===false&&raw.policy.requires_admin_review===true,'private_package_required');
 check(raw.scope&&typeof raw.scope==='object'&&!Array.isArray(raw.scope)&&Object.keys(raw.scope).length>=1&&Object.keys(raw.scope).length<=20,'package_scope');
 const scope=Object.entries(raw.scope);
 check(exact(raw.boards,scope.map(([b])=>b))&&scope.every(([b,s])=>BOARD.test(b)&&typeof s==='string'&&SLUG.test(s)&&raw.boards[b]?.target_slug===s)&&new Set(scope.map(([,s])=>s)).size===scope.length&&new Set(scope.map(([b])=>b.toLowerCase())).size===scope.length,'package_scope');
 check(Array.isArray(raw.files)&&raw.files.length>=1&&raw.files.length<=MAX_FILES,'package_batch_limit');
 const files=[],slots=new Set(),objects=new Map(),paths=new Set(),keys=new Set();
 for(const f of raw.files){
  check(exact(f,['source_board','target_slug','source_id','source_post_id','source_kind','slot','source_path','original_name','bytes','sha256','blob','restricted_thread','above_ordinary_limit','target_post_id','target_attachment_id','publication']),'package_file_fields');
  check(typeof f.source_board==='string'&&Object.hasOwn(raw.scope,f.source_board)&&raw.scope[f.source_board]===f.target_slug&&int(f.source_id,1,2147483647)&&int(f.source_post_id,1,2147483647)&&int(f.slot,0,2147483647)&&['post','comment'].includes(f.source_kind)&&typeof f.restricted_thread==='boolean'&&int(f.bytes,1,MAX_FILE)&&typeof f.sha256==='string'&&SHA.test(f.sha256)&&f.blob==='objects/'+f.sha256+'.blob'&&f.above_ordinary_limit===(f.bytes>MAX_FILE_BYTES)&&f.target_post_id===null&&f.target_attachment_id===null&&f.publication==='held_private_admin_review','package_file');
  check(f.source_kind!=='post'||f.source_id===f.source_post_id,'package_post_relation');
  check(typeof f.source_path==='string'&&f.source_path.startsWith(f.source_board+'/')&&f.source_path.split('/').length===2&&!control.test(f.source_path)&&!/[\\:]/.test(f.source_path)&&!['.','..',''].includes(f.source_path.split('/')[1]),'package_path');
  check(typeof f.original_name==='string'&&f.original_name.length<=255&&!control.test(f.original_name)&&!badUnicode.test(f.original_name)&&f.original_name.trim().length>0,'package_name');
  const slot=f.source_board+':'+f.source_id+':'+f.slot,external=f.source_board+'-'+f.source_post_id;
  check(!slots.has(slot)&&!paths.has(f.source_path.toLowerCase()),'package_duplicate');slots.add(slot);paths.add(f.source_path.toLowerCase());
  check(!objects.has(f.sha256)||objects.get(f.sha256)===f.bytes,'package_object_size');objects.set(f.sha256,f.bytes);
  const object_key='legacy/'+hash(JSON.stringify([source,manifestSha,f.source_board,f.source_id,f.slot,f.sha256]));check(!keys.has(object_key),'object_key_collision');keys.add(object_key);
  files.push({source_board:f.source_board,source_post:external,source_slot:f.slot,source_kind:f.source_kind,target_slug:f.target_slug,restricted_thread:f.restricted_thread,public_policy:publicPolicy(raw.boards[f.source_board].policy),sha256:f.sha256,bytes:f.bytes,name:safeFileName(f.original_name),object_key});
 }
 const logical=files.reduce((n,f)=>n+f.bytes,0),unique=[...objects.values()].reduce((a,b)=>a+b,0);
 check(logical<=MAX_TOTAL&&raw.summary?.files===files.length&&raw.summary?.logical_bytes===logical&&raw.summary?.unique_objects===objects.size&&raw.summary?.unique_bytes===unique&&raw.summary?.ordinary_upload_limit_bytes===MAX_FILE_BYTES,'package_totals');
 check(exact(completion,['format','manifest_sha256','files','unique_objects','unique_bytes','remote_uploaded'])&&completion.format==='cloudboard-private-attachment-complete-v1'&&completion.manifest_sha256===manifestSha&&completion.files===files.length&&completion.unique_objects===objects.size&&completion.unique_bytes===unique&&completion.remote_uploaded===false,'package_completion');
 return {source,manifest_sha256:manifestSha,source_snapshot_sha256:raw.source_snapshot_sha256,logical_bytes:logical,unique_bytes:unique,files,objects};
}
export function loadPackage(path,source,expected){
 const root=privateDir(path);
 check(readdirSync(root).sort().join(',')==='complete.json,manifest.json,objects','package_entries');
 const manifest=readSmall(join(root,'manifest.json'),MAX_MANIFEST),digest=hash(manifest);check(expected===digest,'reviewed_manifest_mismatch');
 const plan=normalizePackage(json(manifest),json(readSmall(join(root,'complete.json'),4096)),digest,source);
 const objects=privateDir(join(root,'objects')),names=[...plan.objects.keys()].map(s=>s+'.blob').sort();
 check(JSON.stringify(readdirSync(objects).sort())===JSON.stringify(names),'package_objects');
 for(const [sha,size] of plan.objects)hashFile(join(objects,sha+'.blob'),size,sha);
 return {...plan,root};
}
const admin=(db,actor)=>int(actor,1,Number.MAX_SAFE_INTEGER)&&!!db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin' AND withdrawn_at IS NULL").get(actor);
const archiveTarget="SELECT p.id,b.id AS board_id,b.slug FROM legacy_import_batches x JOIN legacy_import_items pi ON pi.source=x.source AND pi.kind='post' AND pi.external_id=? JOIN posts p ON p.id=pi.target_id JOIN boards b ON b.id=p.board_id JOIN legacy_import_items bi ON bi.source=x.source AND bi.kind='board' AND bi.external_id=? AND bi.target_id=b.id JOIN board_groups g ON g.id=b.group_id WHERE x.source=? AND x.group_id=g.id AND p.deleted=0 AND p.secret=0 AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.download_level=10 AND b.upload_count=0 AND g.members_only=1 AND NOT EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id) AND NOT EXISTS(SELECT 1 FROM attachments a WHERE a.post_id=p.id AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l JOIN legacy_service_image_renderings r ON r.post_id=l.post_id WHERE l.attachment_id=a.id AND l.source=x.source AND a.state='active'))";
export function scopeIntakePlan(db,plan){
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_file_requirements'").get())return plan;
 const receipt=db.prepare('SELECT expected_files,expected_bytes,file_manifest_sha256,file_requirements_sha256 FROM legacy_review_service_stages WHERE source=?').get(plan.source);
 if(!receipt)return plan;
 check(receipt.expected_files>0&&receipt.file_manifest_sha256===plan.manifest_sha256,'reviewed_service_file_manifest');
 const required=db.prepare('SELECT * FROM legacy_service_file_requirements WHERE source=? ORDER BY source_post,source_slot LIMIT 101').all(plan.source);
 check(required.length===receipt.expected_files&&fileRequirementDigest(required)===receipt.file_requirements_sha256,'reviewed_service_file_requirements');
 const byKey=new Map(plan.files.map(f=>[JSON.stringify([f.source_post,f.source_slot]),f]));
 const files=required.map(r=>{
  const f=byKey.get(JSON.stringify([r.source_post,r.source_slot]));
  check(f&&f.source_kind==='post'&&f.public_policy&&!f.restricted_thread&&['source_board','source_post','source_slot','sha256','object_key','name','bytes'].every(k=>f[k]===r[k]),'reviewed_service_file_missing_or_changed');
  return f;
 });
 const logical_bytes=files.reduce((n,f)=>n+f.bytes,0),objects=new Map(files.map(f=>[f.sha256,f.bytes]));
 check(logical_bytes===receipt.expected_bytes,'reviewed_service_file_bytes');
 return {...plan,files,objects,logical_bytes,unique_bytes:[...objects.values()].reduce((n,v)=>n+v,0),reviewed_service_scope:true,package_files:plan.package_files??plan.files.length};
}
export function planIntake(db,plan,actor,batchDigest){
 check(admin(db,actor),'active_admin_required');
 plan=scopeIntakePlan(db,plan);
 const batch=db.prepare('SELECT digest FROM legacy_import_batches WHERE source=?').get(plan.source);
 check(batch&&typeof batchDigest==='string'&&SHA.test(batchDigest)&&batch.digest===batchDigest,'reviewed_batch_mismatch');
 const eligible=[],held={},byPost=new Map();
 const hold=k=>{held[k]=(held[k]||0)+1};
 const find=db.prepare(archiveTarget),existing=db.prepare('SELECT * FROM legacy_attachment_intake WHERE source=? AND source_post=? AND source_slot=?');
 const other=db.prepare('SELECT 1 FROM legacy_attachment_intake WHERE source=? AND manifest_sha256<>?').get(plan.source,plan.manifest_sha256);
 check(!other,'legacy_attachment_manifest_conflict');
 for(const f of plan.files){
  if(f.source_kind!=='post'){hold('comment_attachment');continue}
  if(!f.public_policy||f.restricted_thread){hold('source_access_review');continue}
  const target=find.get(f.source_post,f.source_board,plan.source);
  if(!target||target.slug!==f.target_slug){hold('post_mapping_required');continue}
  const prior=existing.get(plan.source,f.source_post,f.source_slot);
  if(prior){
   check(prior.post_id===target.id&&prior.source_board===f.source_board&&prior.sha256===f.sha256&&prior.object_key===f.object_key&&prior.bytes===f.bytes&&prior.name===f.name&&prior.manifest_sha256===plan.manifest_sha256,'intake_identity_conflict');
   check(prior.state!=='deleting','intake_cleanup_required');
  }else byPost.set(target.id,(byPost.get(target.id)||0)+1);
  eligible.push({...f,post_id:target.id,id:prior?.id??null,state:prior?.state??null});
 }
 for(const [post,adding] of byPost)if(db.prepare('SELECT COUNT(*) AS n FROM legacy_attachment_intake WHERE post_id=?').get(post).n+adding>10)throw Error('legacy_attachment_count_limit');
 const need=eligible.filter(f=>f.id===null).reduce((n,f)=>n+f.bytes,0),q=db.prepare('SELECT used_bytes,max_bytes FROM storage_quota WHERE id=1').get();
 check(q&&q.used_bytes+need<=q.max_bytes,'attachment_storage_limit');
 return {eligible,held,summary:{files:plan.files.length,eligible:eligible.length,held:plan.files.length-eligible.length,already_reserved:eligible.filter(f=>f.id!==null).length,additional_bytes:need,used_bytes:q.used_bytes,max_bytes:q.max_bytes,complete:eligible.length===plan.files.length}};
}
export function reserveIntake(db,plan,actor,digest){
 db.exec('BEGIN IMMEDIATE');
 try{
  const result=planIntake(db,plan,actor,digest);check(result.summary.complete,'incomplete_intake_mapping');
  const put=db.prepare("INSERT INTO legacy_attachment_intake(source,source_board,source_post,source_slot,post_id,actor_id,manifest_sha256,sha256,object_key,name,bytes) VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING id");
  let added=0;
  for(const f of result.eligible)if(f.id===null){f.id=put.get(plan.source,f.source_board,f.source_post,f.source_slot,f.post_id,actor,plan.manifest_sha256,f.sha256,f.object_key,f.name,f.bytes).id;f.state='reserved';added++}
  if(added)db.prepare("INSERT INTO audit_log(actor_id,action,target) VALUES(?,'legacy.attachment.reserve',?)").run(actor,plan.source);
  verifyDatabase(db);db.exec('COMMIT');return {files:result.eligible,added};
 }catch(e){db.exec('ROLLBACK');throw e}
}
function syncDir(path){if(process.platform!=='win32'){const fd=openSync(path,constants.O_RDONLY);try{fsyncSync(fd)}finally{closeSync(fd)}}}
function writeNew(path,data){
 const fd=openSync(path,'wx',0o600);try{writeFileSync(fd,data);fsyncSync(fd)}finally{closeSync(fd)}
}
function objectName(key){check(/^legacy\/[0-9a-f]{64}$/.test(key),'object_key');return key.slice(7)+'.blob'}
function storeObject(root,packageRoot,f){
 const name=objectName(f.object_key),dest=join(root,name),tmp=join(root,'.'+name+'.part');
 check(!existsSync(tmp),'interrupted_object_requires_review');
 if(existsSync(dest)){hashFile(dest,f.bytes,f.sha256);return false}
 const fd=openSync(tmp,'wx',0o600);let closed=false;
 try{
  hashFile(join(packageRoot,'objects',f.sha256+'.blob'),f.bytes,f.sha256,fd);fsyncSync(fd);closeSync(fd);closed=true;
  hashFile(tmp,f.bytes,f.sha256);linkSync(tmp,dest);return true;
 }finally{if(!closed)closeSync(fd);unlinkSync(tmp);syncDir(root)}
}
export function verifyIntakeFile(db,plan,file,actor,objects){
 check(admin(db,actor),'active_admin_required');
 const row=db.prepare('SELECT * FROM legacy_attachment_intake WHERE id=?').get(file.id);
 check(row&&row.source===plan.source&&row.manifest_sha256===plan.manifest_sha256&&row.object_key===file.object_key&&row.sha256===file.sha256&&row.bytes===file.bytes&&['reserved','verified'].includes(row.state),'intake_identity_conflict');
 hashFile(join(objects,objectName(row.object_key)),row.bytes,row.sha256);
 if(row.state==='verified')return false;
 db.exec('BEGIN IMMEDIATE');
 try{
  check(db.prepare("UPDATE legacy_attachment_intake SET state='verified',updated_at=unixepoch() WHERE id=? AND state='reserved' AND EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin' AND withdrawn_at IS NULL) RETURNING id").get(row.id,actor)?.id===row.id,'intake_verify_conflict');
  db.prepare("INSERT INTO audit_log(actor_id,action,target) VALUES(?,'legacy.attachment.verify',?)").run(actor,String(row.id));
  db.exec('COMMIT');return true;
 }catch(e){db.exec('ROLLBACK');throw e}
}
export function cancelLocalIntake(db,plan,actor,objects){
 check(admin(db,actor),'active_admin_required');
 const files=db.prepare('SELECT * FROM legacy_attachment_intake WHERE source=? ORDER BY id').all(plan.source);
 check(files.length<=MAX_FILES&&files.every(f=>f.manifest_sha256===plan.manifest_sha256&&plan.files.some(p=>p.object_key===f.object_key&&p.sha256===f.sha256&&p.bytes===f.bytes)),'intake_identity_conflict');
 let removed=0;
 for(const f of files){
  check(admin(db,actor),'active_admin_required');
  db.prepare("UPDATE legacy_attachment_intake SET state='deleting',updated_at=unixepoch() WHERE id=? AND state IN('reserved','verified')").run(f.id);
  const path=join(objects,objectName(f.object_key));
  // Release capacity only after the local object is removed or already absent.
  if(existsSync(path)){
   const st=lstatSync(path);check(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1,'unsafe_cleanup_object');
   if(process.platform!=='win32')check(st.uid===process.getuid()&&(st.mode&0o777)===0o600,'unsafe_cleanup_object');
   unlinkSync(path);syncDir(objects);
  }else{try{lstatSync(path);throw Error('unsafe_cleanup_object')}catch(e){if(e.code!=='ENOENT')throw e}}
  db.exec('BEGIN IMMEDIATE');
  try{
   check(db.prepare("DELETE FROM legacy_attachment_intake WHERE id=? AND state='deleting' AND EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin' AND withdrawn_at IS NULL) RETURNING id").get(f.id,actor)?.id===f.id,'intake_cleanup_conflict');
   db.prepare("INSERT INTO audit_log(actor_id,action,target) VALUES(?,'legacy.attachment.cancel',?)").run(actor,String(f.id));db.exec('COMMIT');removed++;
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 verifyDatabase(db);return removed;
}
function dbHash(path){const size=lstatSync(path).size;check(int(size,1,MAX_DB),'snapshot_size');for(const suffix of ['-wal','-shm','-journal'])check(!existsSync(path+suffix),'snapshot_not_static');return hashFile(path,size,null)}
function openDb(path,readOnly=false){const db=new DatabaseSync(path,{readOnly,allowExtension:false});try{db.exec('PRAGMA foreign_keys=ON');checkCurrentSchema(db);verifyDatabase(db);return db}catch(e){db.close();throw e}}
export async function runIntake({snapshot,packagePath,source,manifestSha,batchSha,actor,output,confirm,resume=false,cancel=false}){
 const input=localPath(snapshot);privateDir(dirname(input));const snapshotSha=dbHash(input);
 const fullPlan=loadPackage(packagePath,source,manifestSha);
 const base=openDb(input,true);
 let initial;
 try{
  const plan=scopeIntakePlan(base,fullPlan);
  initial=planIntake(base,plan,actor,batchSha);
  check(!base.prepare('SELECT 1 FROM legacy_attachment_intake WHERE source=?').get(source),'use_original_pre_intake_snapshot');
  const scope=plan.reviewed_service_scope?{reviewed_service_scope:true,package_files:plan.package_files,excluded_package_files:plan.package_files-plan.files.length}:{};
  if(!output){check(!resume&&!cancel&&!confirm,'preview_arguments');return {...initial.summary,...scope,reasons:initial.held,mode:'preview',remote_uploaded:false}}
  check(confirm===(plan.reviewed_service_scope?'stage-reviewed-files':'stage-private')&&initial.summary.complete,'incomplete_or_unconfirmed_intake');
  const target=resolve(output),parent=privateDir(dirname(target));
  const relation=relative(plan.root,target);
  check(isAbsolute(output)&&!/^[/\\]{2}/.test(output)&&!same(target,dirname(input))&&relation!==''&&(isAbsolute(relation)||relation==='..'||relation.startsWith('..'+sep)),'output_path');
  const identity=JSON.stringify({format:'cloudboard-local-attachment-intake-v1',source,manifestSha,batchSha,snapshotSha,actor,...scope});
  if(!resume&&!cancel){
   const free=statfsSync(parent);check(free.bavail*free.bsize>=plan.logical_bytes+MAX_DB,'insufficient_space');
   mkdirSync(target,{mode:0o700});
   writeNew(join(target,'intake.json'),identity);
   mkdirSync(join(target,'objects'),{mode:0o700});
   await backup(base,join(target,'review.sqlite'));if(process.platform!=='win32'){const {chmodSync}=await import('node:fs');chmodSync(join(target,'review.sqlite'),0o600)}
  }
  check(dbHash(input)===snapshotSha,'snapshot_changed');
  privateDir(target);
  const lock=join(target,'.lock');writeNew(lock,'local intake lock');
  try{
   check(readSmall(join(target,'intake.json'),4096).toString()===identity,'intake_review_identity');
   const known=new Set(['intake.json','objects','review.sqlite','.lock','complete.json','cancelled.json']);
   check(readdirSync(target).every(n=>known.has(n)),'unexpected_intake_entries');
   check(!existsSync(join(target,'cancelled.json')),'intake_cancelled');
   const objects=privateDir(join(target,'objects')),review=join(target,'review.sqlite');
   dbHash(review);
   const db=openDb(review);
   try{
    const names=new Set(plan.files.map(f=>objectName(f.object_key)));
    check(readdirSync(objects).every(n=>names.has(n)),'unexpected_or_interrupted_object');
    const marker=JSON.stringify({source,manifestSha,batchSha,files:plan.files.length,bytes:plan.logical_bytes,remote_uploaded:false,public:false});
    const complete=join(target,'complete.json');
    if(existsSync(complete)){
     check(readSmall(complete,4096).toString()===marker,'intake_completion_conflict');
     unlinkSync(complete);syncDir(target);
    }
    if(cancel){
     const removed=cancelLocalIntake(db,plan,actor,objects);
     check(readdirSync(objects).length===0,'orphan_local_object');
     writeNew(join(target,'cancelled.json'),JSON.stringify({source,removed,remote_uploaded:false}));syncDir(target);
     return {mode:'cancelled',removed,remote_uploaded:false};
    }
    const reserved=reserveIntake(db,plan,actor,batchSha);
    let written=0,verified=0;
    for(const f of reserved.files){
     if(storeObject(objects,plan.root,f))written++;
     if(verifyIntakeFile(db,plan,f,actor,objects))verified++;
    }
    verifyDatabase(db);
    const state=db.prepare("SELECT COUNT(*) AS n,COALESCE(SUM(bytes),0) AS bytes FROM legacy_attachment_intake WHERE source=? AND state='verified'").get(source);
    check(state.n===plan.files.length&&state.bytes===plan.logical_bytes,'intake_incomplete');
    writeNew(complete,marker);
    syncDir(target);
    return {mode:'staged-local',reserved:reserved.added,written,verified,files:state.n,bytes:state.bytes,...scope,ordinary_upload_limit:MAX_FILE_BYTES,remote_uploaded:false,public:false,output:target};
   }finally{db.close()}
  }finally{unlinkSync(lock);syncDir(target)}
 }finally{base.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.argv.length===3&&process.argv[2]==='--help')console.log('node scripts/legacy-attachment-intake.mjs --snapshot=TRUSTED_REVIEW.sqlite --package=PRIVATE_PACKAGE_DIR --source=SOURCE --manifest-sha=REVIEWED_SHA256 --batch-sha=REVIEWED_BATCH_SHA256 --actor=ADMIN_ID [--output=NEW_PRIVATE_DIR --confirm=stage-private [--resume=yes|--cancel=yes]]\nLocal mirror only; no live DB, R2 or public downloads.');
  else{
   const flags=new Map();
   for(const a of process.argv.slice(2)){const i=a.indexOf('=');check(i>2,'invalid_argument');const k=a.slice(0,i),v=a.slice(i+1);check(['--snapshot','--package','--source','--manifest-sha','--batch-sha','--actor','--output','--confirm','--resume','--cancel'].includes(k)&&v&&!flags.has(k),'invalid_argument');flags.set(k,v)}
   check(['--snapshot','--package','--source','--manifest-sha','--batch-sha','--actor'].every(k=>flags.has(k))&&(!flags.has('--resume')||flags.get('--resume')==='yes')&&(!flags.has('--cancel')||flags.get('--cancel')==='yes')&&!(flags.has('--resume')&&flags.has('--cancel')),'invalid_argument');
   console.log(JSON.stringify(await runIntake({snapshot:flags.get('--snapshot'),packagePath:flags.get('--package'),source:flags.get('--source'),manifestSha:flags.get('--manifest-sha'),batchSha:flags.get('--batch-sha'),actor:Number(flags.get('--actor')),output:flags.get('--output'),confirm:flags.get('--confirm'),resume:flags.has('--resume'),cancel:flags.has('--cancel')})));
  }
 }catch(e){console.error('Legacy attachment intake refused: '+(/^[a-z_]{3,100}$/.test(String(e.message))?e.message:'validation_or_io_failure'));process.exitCode=1}
}
