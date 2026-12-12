// Prepare a unified, isolated local R2 image of an already completed private
// migration bundle. Never open the original persistence with Miniflare.
// Ordinary legacy files remain verified reservations, not downloadable rows.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {lstatSync,realpathSync,readdirSync,readFileSync,mkdirSync,copyFileSync,chmodSync,rmSync,existsSync,openSync,closeSync,fstatSync,readSync,writeFileSync,fsyncSync,constants,statfsSync} from 'node:fs';
import {resolve,dirname,join,isAbsolute,relative,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkCurrentSchema} from './legacy-import.mjs';
import {verifyDatabase} from './backup-verify.mjs';
import {localR2} from './legacy-image-intake.mjs';

const check=(ok,code)=>{if(!ok)throw Error(code)};
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hash=b=>createHash('sha256').update(b).digest('hex');
const canonical=p=>process.platform==='win32'?p.toLowerCase():p;
const CHUNK=8*1024**2,MAX_FILE=256*1024**2,MAX_DB=64*1024**2;
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
function safe(path,dir=false,privateRoot=false){
 check(isAbsolute(path)&&!/^[/\\]{2}/.test(path),'bundle_local_path');
 const p=resolve(path),s=lstatSync(p);
 check(!s.isSymbolicLink()&&canonical(realpathSync.native(p))===canonical(p)&&(dir?s.isDirectory():s.isFile()&&s.nlink===1),'bundle_unsafe_path');
 if(process.platform!=='win32'&&privateRoot)check(s.uid===process.getuid()&&(s.mode&0o777)===(dir?0o700:0o600),'bundle_private_mode');
 return {p,s};
}
function bounded(path,limit){
 const {p,s}=safe(path);check(s.size>0&&s.size<=limit,'bundle_input_size');
 const fd=openSync(p,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
 try{check(same(s,fstatSync(fd)),'bundle_input_changed');const b=readFileSync(fd);check(b.length===s.size&&same(s,fstatSync(fd))&&same(s,lstatSync(p)),'bundle_input_changed');return b}finally{closeSync(fd)}
}
const separated=(a,b)=>{const r=relative(canonical(a),canonical(b));return isAbsolute(r)||r==='..'||r.startsWith('..'+sep)};
const sorted=a=>[...a].sort();
const exactNames=(dir,names)=>check(JSON.stringify(sorted(readdirSync(dir)))===JSON.stringify(sorted(names)),'bundle_unexpected_entries');
function marker(path,value){const fd=openSync(path,'wx',0o600);try{writeFileSync(fd,JSON.stringify(value)+'\n');fsyncSync(fd)}finally{closeSync(fd)}}

// Copy only the isolated R2 persistence, bounded by object count and size.
// Refuse symlinks, hardlinks, and any change observed during the copy.
function persistenceTree(root,dest=null){
 const entries=[];let size=0;
 function walk(from,to,depth){
  check(depth<=10&&entries.length<5000,'bundle_persistence_limit');safe(from,true);
  if(to)mkdirSync(to,{mode:0o700});
  for(const name of sorted(readdirSync(from))){
   check(entries.length<5000,'bundle_persistence_limit');
   const p=join(from,name),s=lstatSync(p),target=to?join(to,name):null;
   check(!s.isSymbolicLink(),'bundle_unsafe_path');
   if(s.isDirectory()){entries.push([relative(root,p),'dir']);walk(p,target,depth+1);continue}
   safe(p);size+=s.size;check(size<=768*1024**2,'bundle_persistence_limit');
   entries.push([relative(root,p),s.size,s.mtimeMs,s.ctimeMs,s.ino,s.dev]);
   if(target){copyFileSync(p,target,constants.COPYFILE_EXCL);if(process.platform!=='win32')chmodSync(target,0o600);check(same(s,lstatSync(p)),'bundle_input_changed')}
  }
 }
 walk(root,dest,0);return {entries,size};
}
function openMirror(path,row){
 const {p,s}=safe(path);check(s.size===row.bytes&&row.bytes>0&&row.bytes<=MAX_FILE,'bundle_file_size');
 const fd=openSync(p,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
 try{check(same(s,fstatSync(fd)),'bundle_input_changed');return {p,s,fd}}catch(e){closeSync(fd);throw e}
}
function readPart(f,offset,length){
 const data=Buffer.allocUnsafe(length);let n=0;
 while(n<length){const got=readSync(f.fd,data,n,length-n,offset+n);check(got>0,'bundle_file_short');n+=got}
 return data;
}
async function putMirror(bucket,row,path){
 const f=openMirror(path,row),digest=createHash('sha256');let upload=null,finished=false;
 try{
  check(!await bucket.head(row.object_key),'bundle_r2_key_conflict');
  const meta={httpMetadata:{contentType:'application/octet-stream'}};
  if(row.bytes<=CHUNK){
   const data=readPart(f,0,row.bytes);digest.update(data);check(digest.digest('hex')===row.sha256,'bundle_file_hash');
   const obj=await bucket.put(row.object_key,data,meta);check(obj?.size===row.bytes,'bundle_r2_write');
  }else{
   upload=await bucket.createMultipartUpload(row.object_key,meta);
   const parts=[];
   for(let offset=0;offset<row.bytes;offset+=CHUNK){
    const data=readPart(f,offset,Math.min(CHUNK,row.bytes-offset));digest.update(data);
    parts.push(await upload.uploadPart(parts.length+1,data));
   }
   check(digest.digest('hex')===row.sha256,'bundle_file_hash');
   const obj=await upload.complete(parts);finished=true;check(obj?.size===row.bytes,'bundle_r2_write');
  }
  check(same(f.s,fstatSync(f.fd))&&same(f.s,lstatSync(f.p)),'bundle_input_changed');
 }finally{try{if(upload&&!finished)await upload.abort()}finally{closeSync(f.fd)}}
}
async function verifyObject(bucket,row){
 const obj=await bucket.get(row.object_key);
 check(obj&&obj.size===row.bytes&&obj.httpMetadata?.contentType===row.mime,'bundle_r2_metadata');
 const digest=createHash('sha256');let n=0;
 for await(const data of obj.body){n+=data.byteLength;check(n<=row.bytes,'bundle_r2_size');digest.update(data)}
 check(n===row.bytes&&digest.digest('hex')===row.sha256,'bundle_r2_hash');
}
async function verifyKeys(bucket,rows){
 const remaining=new Set(rows.map(r=>r.object_key));let cursor;
 for(let pages=0;;pages++){
  check(pages<4,'bundle_r2_listing');const p=await bucket.list({limit:1000,...(cursor?{cursor}:{})});
  for(const r of p.objects)check(remaining.delete(r.key),'bundle_r2_unexpected_key');
  if(!p.truncated)break;check(p.cursor&&p.cursor!==cursor,'bundle_r2_listing');cursor=p.cursor;
 }
 check(remaining.size===0,'bundle_r2_missing_key');
}
function readPlan(db,r){
 checkCurrentSchema(db);verifyDatabase(db);
 const batch=db.prepare('SELECT x.digest,x.board_count,x.post_count,x.comment_count,x.archived_members,s.* FROM legacy_import_batches x JOIN legacy_review_service_stages s ON s.source=x.source WHERE x.source=?').get(r.source);
 check(batch&&batch.digest===r.target_batch_sha256&&batch.review_digest===r.source_batch_sha256&&batch.post_count===r.posts&&batch.comment_count===r.comments&&batch.archived_members===r.archived_members&&batch.expected_files===r.files&&batch.expected_bytes===r.file_bytes&&batch.expected_images===r.images&&batch.expected_image_bytes===r.image_bytes,'bundle_database_identity');
 check(db.prepare('SELECT COUNT(*) AS n FROM legacy_import_batches').get().n===1,'bundle_batch_scope');
 const files=db.prepare("SELECT object_key,sha256,bytes,state FROM legacy_attachment_intake WHERE source=? ORDER BY object_key LIMIT 101").all(r.source).map(f=>({...f,mime:'application/octet-stream'}));
 const images=db.prepare("SELECT a.object_key,a.bytes,a.image_mime AS mime,a.state,q.sha256 FROM legacy_service_image_bindings l JOIN legacy_service_image_requirements q ON q.source=l.source AND q.source_post=l.source_post AND q.ordinal=l.ordinal JOIN attachments a ON a.id=l.attachment_id WHERE l.source=? ORDER BY a.object_key LIMIT 2001").all(r.source);
 check(files.length===r.files&&files.length<=100&&files.every(f=>f.state==='verified'&&/^legacy\/[a-f0-9]{64}$/.test(f.object_key)&&hex(f.sha256))&&files.reduce((n,f)=>n+f.bytes,0)===r.file_bytes&&r.file_bytes<=3*1024**3,'bundle_file_requirements');
 check(images.length===r.images&&images.length<=2000&&images.every(f=>f.state==='active'&&hex(f.sha256))&&images.reduce((n,f)=>n+f.bytes,0)===r.image_bytes&&r.image_bytes<=512*1024**2,'bundle_image_requirements');
 check(db.prepare('SELECT COUNT(*) AS n FROM attachments').get().n===images.length&&db.prepare('SELECT COUNT(*) AS n FROM legacy_attachment_intake').get().n===files.length,'bundle_unrelated_attachments');
 const extras=db.prepare('SELECT object_key,sha256,bytes FROM legacy_complete_objects WHERE source=? ORDER BY object_key LIMIT 2101').all(r.source).map(f=>({...f,mime:'application/octet-stream'}));
 check(extras.length===(r.archive_objects??0)&&extras.reduce((n,f)=>n+f.bytes,0)===(r.archive_bytes??0)&&(!extras.length||r.archive_content_complete===true),'bundle_archive_objects');
 const all=[...images,...files,...extras];check(new Set(all.map(f=>f.object_key)).size===all.length,'bundle_r2_key_conflict');
 return {files,images,extras,all};
}
export async function runBundleR2({bundle,bundleSha,output,confirm}){
 check(hex(bundleSha)&&!!output===!!confirm&&(!confirm||confirm==='stage-local-r2'),'bundle_confirmation');
 const root=safe(bundle,true,true).p,receiptPath=join(root,'complete.json'),database=join(root,'review.sqlite');
 const receiptBytes=bounded(receiptPath,16384);check(hash(receiptBytes)===bundleSha,'bundle_receipt_hash');
 const r=JSON.parse(receiptBytes);
 check(r.format==='cloudboard-private-migration-bundle-v1'&&r.public===false&&r.remote_uploaded===false&&r.output_written===true&&typeof r.source==='string'&&hex(r.database_sha256)&&hex(r.target_batch_sha256)&&hex(r.source_batch_sha256),'bundle_receipt');
 check([r.posts,r.comments,r.archived_members,r.images,r.files,r.image_bytes,r.file_bytes].every(n=>Number.isSafeInteger(n)&&n>=0)&&r.images+r.files+(r.archive_objects??0)>0,'bundle_receipt_counts');
 const imageRoot=join(root,'image-r2'),mirror=join(root,'attachment-objects'),archive=join(root,'archive-objects');
 exactNames(root,['complete.json','review.sqlite',...(r.images?['image-r2']:[]),...(r.files?['attachment-objects']:[]),...(r.archive_objects?['archive-objects']:[])]);
 check(hash(bounded(database,MAX_DB))===r.database_sha256,'bundle_database_hash');
 const db=new DatabaseSync(database,{readOnly:true,allowExtension:false});let plan;
 try{plan=readPlan(db,r)}finally{db.close()}
 const names=plan.files.map(f=>f.object_key.slice(7)+'.blob');
 if(r.files){safe(mirror,true);exactNames(mirror,names);for(let i=0;i<names.length;i++){const f=openMirror(join(mirror,names[i]),plan.files[i]);closeSync(f.fd)}}
 if(plan.extras.length){safe(archive,true);exactNames(archive,plan.extras.map(f=>f.sha256+'.blob'));for(const f of plan.extras){const handle=openMirror(join(archive,f.sha256+'.blob'),f);closeSync(handle.fd)}}
 const imageTree=r.images?persistenceTree(imageRoot):null;
 const summary={source:r.source,posts:r.posts,comments:r.comments,files:r.files,file_bytes:r.file_bytes,images:r.images,image_bytes:r.image_bytes,objects:plan.all.length,archive_objects:plan.extras.length,archive_bytes:r.archive_bytes??0,archive_content_complete:r.archive_content_complete??false,bytes:r.file_bytes+r.image_bytes+(r.archive_bytes??0),database_sha256:r.database_sha256,source_complete:r.source_complete,public:false,remote_uploaded:false,ordinary_files_downloadable:false};
 if(!output)return {...summary,mode:'preview',output_written:false,local_r2_verified:false};
 const dest=resolve(output);check(isAbsolute(output)&&!/^[/\\]{2}/.test(output)&&!existsSync(dest)&&separated(root,dest)&&separated(dest,root),'bundle_new_output');
 const parent=safe(dirname(dest),true,true).p,free=statfsSync(parent);check(free.bavail*free.bsize>=summary.bytes+128*1024**2+(imageTree?.size??0),'bundle_insufficient_space');
 mkdirSync(dest,{mode:0o700});let success=false,mf=null;
 try{
  const persistence=join(dest,'r2');
  if(imageTree)check(JSON.stringify(persistenceTree(imageRoot,persistence))===JSON.stringify(imageTree),'bundle_input_changed');else mkdirSync(persistence,{mode:0o700});
  mf=localR2(persistence);let bucket=await mf.getR2Bucket('FILES');
  await verifyKeys(bucket,plan.images);
  for(const row of plan.images)await verifyObject(bucket,row);
  for(const row of plan.files)await putMirror(bucket,row,join(mirror,row.object_key.slice(7)+'.blob'));
  for(const row of plan.extras)await putMirror(bucket,row,join(archive,row.sha256+'.blob'));
  await mf.dispose();mf=null;
  mf=localR2(persistence);bucket=await mf.getR2Bucket('FILES');await verifyKeys(bucket,plan.all);
  for(const row of plan.all)await verifyObject(bucket,row);
  await mf.dispose();mf=null;
  check(!imageTree||JSON.stringify(persistenceTree(imageRoot))===JSON.stringify(imageTree),'bundle_input_changed');
  check(hash(bounded(database,MAX_DB))===r.database_sha256&&hash(bounded(receiptPath,16384))===bundleSha,'bundle_input_changed');
  copyFileSync(database,join(dest,'review.sqlite'),constants.COPYFILE_EXCL);if(process.platform!=='win32')chmodSync(join(dest,'review.sqlite'),0o600);
  check(hash(bounded(join(dest,'review.sqlite'),MAX_DB))===r.database_sha256,'bundle_database_hash');
  const receipt={format:'cloudboard-unified-local-r2-v1',input_bundle_sha256:bundleSha,target_batch_sha256:r.target_batch_sha256,...summary,mode:'staged-local-r2',output_written:true,local_r2_verified:true};
  marker(join(dest,'complete.json'),receipt);success=true;return receipt;
 }finally{try{if(mf)await mf.dispose()}finally{if(!success)rmSync(dest,{recursive:true,force:true})}}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--help')console.log('Offline only: --bundle=PRIVATE_BUNDLE --bundle-sha=RECEIPT_SHA256 [--output=NEW_PRIVATE_DIR --confirm=stage-local-r2]');
  else{
   const flags={},names=new Map([['bundle','bundle'],['bundle-sha','bundleSha'],['output','output'],['confirm','confirm']]);
   for(const a of args){const i=a.indexOf('='),k=names.get(a.slice(2,i));check(a.startsWith('--')&&i>2&&k&&a.slice(i+1)&&!Object.hasOwn(flags,k),'invalid_argument');flags[k]=a.slice(i+1)}
   check(flags.bundle&&flags.bundleSha,'missing_argument');console.log(JSON.stringify(await runBundleR2(flags)));
  }
 }catch(e){console.error('Unified local R2 refused: '+(/^[a-z_]{3,100}$/.test(String(e.message))?e.message:'validation_or_io_failure'));process.exitCode=1}
}
