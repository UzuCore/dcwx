// One offline migration rehearsal, using the existing reviewed converters.
// Only the final private DB and verified object stores survive a successful run.
import {DatabaseSync} from 'node:sqlite';
import {createReadStream,copyFileSync,constants,chmodSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,dirname,join,isAbsolute,relative,sep} from 'node:path';
import {lstatSync,realpathSync,readFileSync,mkdtempSync,mkdirSync,renameSync,rmSync,existsSync,openSync,writeFileSync,fsyncSync,closeSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {openReview,upgradeReview,runReconcile,runMaterialize} from './legacy-review-activate.mjs';
import {runImageIntake} from './legacy-image-intake.mjs';
import {runIntake} from './legacy-attachment-intake.mjs';
import {verifyDatabase} from './backup-verify.mjs';
import {checkCurrentSchema} from './legacy-import.mjs';
const check=(ok,code)=>{if(!ok)throw Error(code)};
const sha=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const hash=b=>createHash('sha256').update(b).digest('hex');
const canonical=p=>process.platform==='win32'?p.toLowerCase():p;
function local(p,dir=false){
 check(typeof p==='string'&&isAbsolute(p)&&!/^[/\\]{2}/.test(p),'local_absolute_path_required');
 const path=resolve(p),s=lstatSync(path);
 check(!s.isSymbolicLink()&&canonical(realpathSync.native(path))===canonical(path)&&(dir?s.isDirectory():s.isFile()&&s.nlink===1),'private_local_path');
 if(process.platform!=='win32')check(s.uid===process.getuid()&&(s.mode&0o777)===(dir?0o700:0o600),'private_local_mode');
 return path;
}
function digest(path,limit=64*1024**2){
 const p=local(path),s=lstatSync(p);check(s.size>0&&s.size<=limit,'private_input_size');
 const b=readFileSync(p);check(b.length===s.size,'private_input_changed');return hash(b)
}
const outside=(parent,child)=>{const r=relative(canonical(parent),canonical(child));return isAbsolute(r)||r==='..'||r.startsWith('..'+sep)};
function writeReceipt(path,receipt){
 const fd=openSync(path,'wx',0o600);try{writeFileSync(fd,JSON.stringify(receipt)+'\n');fsyncSync(fd)}finally{closeSync(fd)}
}
export async function runMigrationBundle(args){
 const {review,reviewSha,source,batchSha,offset,actor,mapping,mappingSha,snapshot,snapshotSha,filePackage,fileManifestSha,imagePackage,imageManifestSha,output,confirm,presentationSha,archiveMembers,unavailableImages,memberBoards,completeArchive}=args;
 check(sha(reviewSha)&&sha(batchSha)&&Number.isInteger(offset)&&Number.isSafeInteger(actor)&&actor>0,'migration_input');
 for(const [p,s] of [[mapping,mappingSha],[snapshot,snapshotSha],[filePackage,fileManifestSha],[imagePackage,imageManifestSha]])check(!!p===!!s&&(!p||sha(s)),'migration_hash_pair');
 check(!!output===!!confirm&&(!output||snapshot&&['stage-private-complete','stage-private-subset'].includes(confirm)),'migration_confirmation');
 check(!presentationSha||output&&sha(presentationSha),'migration_presentation_approval');
 check(archiveMembers===undefined||archiveMembers==='inactive'&&!mapping,'migration_archive_member_option');
 const src=local(review),parent=local(output?dirname(resolve(output)):dirname(src),true);
 check(digest(src)===reviewSha,'migration_review_hash');
 const packages=[filePackage,imagePackage].filter(Boolean).map(p=>local(p,true));
 const dest=output?resolve(output):null;
 if(dest){check(isAbsolute(output)&&!/^[/\\]{2}/.test(output)&&!existsSync(dest)&&packages.every(p=>outside(p,dest)),'new_private_output_required')}
 check(packages.every(p=>outside(p,parent)),'migration_scratch_scope');
 const scratch=mkdtempSync(join(parent,'.cb-migration-'));let created=false,finished=false;
 try{
  let working=src,workingSha=reviewSha;
  // Earlier verified review files are upgraded inside scratch, not persisted
  // as another permanent intermediate review database.
  try{const db=openReview(working,workingSha);db.close()}
  catch(e){
   if(!['snapshot_schema_mismatch','unexpected_snapshot_schema'].includes(e.message))throw e;
   const next=join(scratch,'upgraded.sqlite');
   await upgradeReview({review:working,reviewSha:workingSha,output:next,confirm:'stage-private'});
   working=next;workingSha=digest(next)
  }
  if(mapping){
   const linked=join(scratch,'linked.sqlite');
   await runReconcile({review:working,reviewSha:workingSha,mapping,mappingSha,actor,output:linked,confirm:'stage-private'});
   working=linked;workingSha=digest(linked)
  }
  const settings={review:working,reviewSha:workingSha,source,batchSha,offset,actor,media:'reviewed-attachments',presentation:'reviewed-normalization',deepComments:'preserve',imagePackage,imageManifestSha,archiveMembers,filePackage,fileManifestSha,unavailableImages,memberBoards,completeArchive};
  const preview=await runMaterialize(settings);
  if(!dest)return {...preview,mode:'integrated_preview',permanent_intermediates:0,remote_changed:false};
  check(preview.ready_posts>0&&(confirm==='stage-private-subset'||preview.complete),'migration_incomplete');
  check((presentationSha??null)===preview.presentation_approval_sha256,'presentation_approval_required');
  check(!preview.required_files||filePackage,'migration_file_package_required');
  check(digest(snapshot)===snapshotSha,'migration_target_hash');
  const service=join(scratch,'service.sqlite');
  const applied=await runMaterialize({...settings,snapshot,output:service,confirm,presentationSha});
  let final=service,imageResult=null,fileResult=null,targetBatch;
  const base=new DatabaseSync(service,{readOnly:true});
  try{targetBatch=base.prepare('SELECT digest FROM legacy_import_batches WHERE source=?').get(source)?.digest;check(sha(targetBatch),'migration_target_batch')}finally{base.close()}
  if(applied.required_images){
   const img=join(scratch,'images');
   imageResult=await runImageIntake({snapshot:final,snapshotSha:digest(final),review:working,reviewSha:workingSha,packagePath:imagePackage,manifestSha:imageManifestSha,source,batchSha:targetBatch,actor,output:img,confirm:'stage-local-images',unavailableImages});
   final=join(img,'review.sqlite')
  }
  if(applied.required_files){
   const files=join(scratch,'files');
   fileResult=await runIntake({snapshot:final,packagePath:filePackage,manifestSha:fileManifestSha,source,batchSha:targetBatch,actor,output:files,confirm:'stage-reviewed-files'});
   final=join(files,'review.sqlite')
  }
  const db=new DatabaseSync(final,{readOnly:true});
  let archiveObjects=0,archiveBytes=0,archiveDir=null;
  try{
   checkCurrentSchema(db);verifyDatabase(db);
   const n=(table,where='')=>db.prepare('SELECT COUNT(*) AS n FROM '+table+' WHERE source=?'+where).get(source).n;
   check(n('legacy_service_image_bindings')===applied.required_images&&n('legacy_attachment_intake'," AND state='verified'")===applied.required_files,'migration_final_dependencies');
   if(completeArchive){
    const rows=db.prepare('SELECT * FROM legacy_complete_objects WHERE source=? ORDER BY sha256').all(source);
    archiveObjects=rows.length;archiveBytes=rows.reduce((n,r)=>n+r.bytes,0);
    if(rows.length){archiveDir=join(scratch,'archive-objects');mkdirSync(archiveDir,{mode:0o700})}
    for(const row of rows){
     const kind=db.prepare('SELECT kind FROM legacy_complete_media WHERE source=? AND object_key=? LIMIT 1').get(source,row.object_key)?.kind;
     const packageRoot=kind==='file'?filePackage:imagePackage;check(packageRoot,'archive_package_required');
     const srcBlob=local(join(packageRoot,'objects',row.sha256+'.blob')),destBlob=join(archiveDir,row.sha256+'.blob'),before=lstatSync(srcBlob);
     check(before.size===row.bytes,'archive_blob_size');copyFileSync(srcBlob,destBlob,constants.COPYFILE_EXCL);if(process.platform!=='win32')chmodSync(destBlob,0o600);
     const h=createHash('sha256');let bytes=0;for await(const chunk of createReadStream(destBlob)){bytes+=chunk.length;h.update(chunk)}
     const after=lstatSync(srcBlob);check(bytes===row.bytes&&h.digest('hex')===row.sha256&&before.size===after.size&&before.ino===after.ino&&before.mtimeMs===after.mtimeMs,'archive_blob_hash');
    }
   }
  }finally{db.close()}
  check(digest(src)===reviewSha&&digest(snapshot)===snapshotSha,'migration_input_changed');
  const dbSha=digest(final);
  mkdirSync(dest,{mode:0o700});created=true;
  renameSync(final,join(dest,'review.sqlite'));
  if(imageResult)renameSync(join(scratch,'images','r2'),join(dest,'image-r2'));
  if(fileResult)renameSync(join(scratch,'files','objects'),join(dest,'attachment-objects'));
  if(archiveDir)renameSync(archiveDir,join(dest,'archive-objects'));
  const receipt={format:'cloudboard-private-migration-bundle-v1',source,source_review_sha256:reviewSha,source_batch_sha256:batchSha,target_snapshot_sha256:snapshotSha,target_batch_sha256:targetBatch,database_sha256:dbSha,posts:applied.applied_posts,comments:applied.applied_comments,archived_members:applied.applied_archived_members,attribution_mode:applied.attribution_mode,images:applied.required_images,image_bytes:applied.required_image_bytes,files:applied.required_files,file_bytes:applied.required_file_bytes,unavailable_images:applied.unavailable_images,unavailable_image_posts:applied.unavailable_image_posts,member_only_posts:applied.member_only_posts,member_only_comments:applied.member_only_comments,board_policy_sha256:applied.board_policy_sha256,archive_content_complete:applied.archive_content_complete??false,archive_objects:archiveObjects,archive_bytes:archiveBytes,safe_text_posts:applied.safe_text_posts??0,source_files:applied.source_files??applied.required_files,source_images:applied.source_images??applied.required_images,source_complete:preview.complete,public:false,remote_uploaded:false,permanent_intermediates:0,mode:'private_migration_bundle',output_written:true};
  writeReceipt(join(dest,'complete.json'),receipt);finished=true;return receipt;
 }finally{try{rmSync(scratch,{recursive:true,force:true})}finally{if(created&&!finished)rmSync(dest,{recursive:true,force:true})}}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--help')console.log('Offline bundle: --review=REVIEW.sqlite --review-sha=SHA256 --source=SOURCE --batch-sha=SHA256 --offset=540 --actor=ADMIN [--mapping=APPROVED.json --mapping-sha=SHA256 | --archive-members=inactive] [--file-package=DIR --file-manifest-sha=SHA256] [--image-package=DIR --image-manifest-sha=SHA256] [--unavailable-images=placeholder] [--member-boards=preserve] [--complete-archive=preserve] [--snapshot=TARGET.sql --snapshot-sha=SHA256 --output=NEW_PRIVATE_DIR --confirm=stage-private-complete|stage-private-subset --presentation-sha=APPROVED_SHA256]');
  else{
   const keys=['review','reviewSha','source','batchSha','offset','actor','mapping','mappingSha','filePackage','fileManifestSha','imagePackage','imageManifestSha','snapshot','snapshotSha','output','confirm','presentationSha','archiveMembers','unavailableImages','memberBoards','completeArchive'];
   const names=new Map(keys.map(k=>['--'+k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase()),k])),flags={};
   for(const arg of args){const i=arg.indexOf('='),k=names.get(arg.slice(0,i));check(i>2&&k&&arg.slice(i+1)&&!Object.hasOwn(flags,k),'invalid_argument');flags[k]=arg.slice(i+1)}
   check(keys.slice(0,6).every(k=>Object.hasOwn(flags,k)),'missing_argument');flags.offset=Number(flags.offset);flags.actor=Number(flags.actor);
   console.log(JSON.stringify(await runMigrationBundle(flags)))
  }
 }catch(e){console.error('Migration bundle refused: '+(/^[a-z_]{3,100}$/.test(String(e.message))?e.message:'validation_or_io_failure'));process.exitCode=1}
}
