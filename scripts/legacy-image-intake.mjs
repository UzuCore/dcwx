// Offline-only: stage an entirely new SQLite + isolated local R2 bundle.
// No credentials, remote bindings, existing persistence, or public release.
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve,dirname,join,isAbsolute} from 'node:path';
import {lstatSync,realpathSync,mkdirSync,rmSync,chmodSync,readFileSync,openSync,writeFileSync,fsyncSync,closeSync,existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {openReview} from './legacy-review-activate.mjs';
import {loadReviewedImages,reviewedInlineRich,reviewedImageBytes,imageObjectIdentity,imageRequirementDigest,renderImageRehearsal} from './legacy-review-images.mjs';
import {checkCurrentSchema} from './legacy-import.mjs';
import {verifyDatabase} from './backup-verify.mjs';
const check=(ok,code)=>{if(!ok)throw Error(code)};
const hash=b=>createHash('sha256').update(b).digest('hex');
const sha=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const admin=(db,id)=>Number.isSafeInteger(id)&&id>0&&!!db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin' AND withdrawn_at IS NULL").get(id);
function localDirectory(p){
 check(typeof p==='string'&&isAbsolute(p)&&!/^[/\\]{2}/.test(p),'local_directory_required');
 const path=resolve(p),s=lstatSync(path),actual=realpathSync.native(path);
 check(s.isDirectory()&&!s.isSymbolicLink()&&(process.platform==='win32'?actual.toLowerCase()===path.toLowerCase():actual===path),'local_directory_required');
 if(process.platform!=='win32')check(s.uid===process.getuid()&&(s.mode&0o777)===0o700,'private_directory_required');
 return path
}
export function planImageIntake(db,review,source,batchSha,actor,handle,unavailableImages=false){
 check(admin(db,actor),'active_admin_required');
 const batch=db.prepare('SELECT x.digest,s.* FROM legacy_import_batches x JOIN legacy_review_service_stages s ON s.source=x.source WHERE x.source=?').get(source);
 const original=review.prepare('SELECT digest FROM legacy_review_batches WHERE source=?').get(source);
 check(batch&&original&&sha(batchSha)&&batch.digest===batchSha&&batch.review_digest===original.digest,'image_intake_batch');
 check(batch.expected_images>0&&batch.expected_images<=2000&&batch.expected_image_bytes<=512*1024**2&&batch.image_manifest_sha256===handle.manifestSha,'image_intake_manifest');
 check(!db.prepare('SELECT 1 FROM legacy_service_image_bindings WHERE source=?').get(source),'image_intake_already_bound');
 const requirements=db.prepare('SELECT * FROM legacy_service_image_requirements WHERE source=? ORDER BY post_id,ordinal LIMIT 2001').all(source);
 check(requirements.length===batch.expected_images&&imageRequirementDigest(requirements)===batch.image_requirements_sha256&&requirements.reduce((n,r)=>n+r.bytes,0)===batch.expected_image_bytes,'image_intake_requirements');
 const groups=new Map(),keys=new Set();
 for(const r of requirements){
  const key=imageObjectIdentity(source,r);
  check(!keys.has(key.object_key)&&!db.prepare('SELECT 1 FROM attachments WHERE object_key=?').get(key.object_key),'image_intake_key_conflict');keys.add(key.object_key);
  if(!groups.has(r.post_id))groups.set(r.post_id,[]);
  groups.get(r.post_id).push({...r,...key})
 }
 check(groups.size===batch.image_posts,'image_intake_posts');
 const find=review.prepare('SELECT source_body,preview_json,secret FROM legacy_review_posts WHERE source=? AND external_id=?');
 const posts=[];
 for(const [postId,rows] of groups){
  const p=db.prepare('SELECT body,body_html FROM posts WHERE id=?').get(postId),r=find.get(source,rows[0].source_post);
  check(p&&r&&r.secret===0&&!db.prepare('SELECT 1 FROM attachments WHERE post_id=?').get(postId),'image_intake_post');
  const meta=JSON.parse(r.preview_json),opts={autoBreak:meta.source_format==='html2',presentation:true,unavailableImages};
  check(['html1','html2'].includes(meta.source_format),'image_intake_format');
  const rich=reviewedInlineRich(review,source,handle,rows[0].source_post,r.source_body,opts);
  check(rich&&rich.html===p.body_html&&rich.text===p.body&&imageRequirementDigest(rich.requirements)===imageRequirementDigest(rows),'image_intake_source_proof');
  posts.push({postId,rows,body:p.body,html:p.body_html,sourcePost:rows[0].source_post});
 }
 const q=db.prepare('SELECT used_bytes,max_bytes FROM storage_quota WHERE id=1').get();
 check(q&&q.used_bytes+batch.expected_image_bytes<=q.max_bytes,'attachment_storage_limit');
 return {source,posts,summary:{posts:groups.size,images:requirements.length,bytes:batch.expected_image_bytes,quota_before:q.used_bytes,quota_after:q.used_bytes+batch.expected_image_bytes,remote_uploaded:false,public:false}};
}
export function localR2(path){
 const require=createRequire(import.meta.url),wranglerRequire=createRequire(require.resolve('wrangler/package.json'));
 const {Miniflare}=wranglerRequire('miniflare');
 return new Miniflare({host:'127.0.0.1',port:0,resourcePersistencePath:path,logRequests:false,cf:false,enableDevRegistry:false,workers:[{config:{name:'legacy-image-local-only',compatibilityDate:'2025-01-01',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:"export default {fetch(){return new Response('Not found',{status:404})}}"}}},env:{FILES:{type:'r2',name:'cloudboard-files'}}},dev:{unsafeRegisterWorker:false}}]});
}
async function verifyObject(bucket,row){
 const obj=await bucket.get(row.object_key);
 check(obj&&obj.size===row.bytes&&obj.httpMetadata?.contentType===row.mime,'image_r2_metadata');
 const data=Buffer.from(await obj.arrayBuffer());
 check(data.length===row.bytes&&hash(data)===row.sha256,'image_r2_hash');
}
function saveMarker(path,value){
 const fd=openSync(path,'wx',0o600);
 try{writeFileSync(fd,JSON.stringify(value)+'\n');fsyncSync(fd)}finally{closeSync(fd)}
}
export async function runImageIntake({snapshot,snapshotSha,review,reviewSha,packagePath,manifestSha,source,batchSha,actor,output,confirm,unavailableImages}){
 check(unavailableImages===undefined||unavailableImages==='placeholder','reviewed_unavailable_image_option');
 check(!!output===!!confirm&&(!confirm||confirm==='stage-local-images'),'image_intake_confirmation');
 const origin=openReview(review,reviewSha);
 try{
  const base=openReview(snapshot,snapshotSha);
  try{
   const handle=loadReviewedImages(origin,source,packagePath,manifestSha);
   const plan=planImageIntake(base,origin,source,batchSha,actor,handle,unavailableImages==='placeholder');
   if(!output)return {...plan.summary,mode:'preview',output_written:false};
   check(isAbsolute(output)&&!/^[/\\]{2}/.test(output),'new_private_output_required');
   const dest=resolve(output);localDirectory(dirname(dest));check(!existsSync(dest),'new_private_output_required');
   mkdirSync(dest,{mode:0o700});let finished=false;
   try{
    const file=join(dest,'review.sqlite'),r2=join(dest,'r2');
    await backup(base,file);if(process.platform!=='win32')chmodSync(file,0o600);
    const db=new DatabaseSync(file);let mf;
    try{
     checkCurrentSchema(db);verifyDatabase(db);
     mf=localR2(r2);const bucket=await mf.getR2Bucket('FILES');
     db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
     try{
      const bind=db.prepare('INSERT INTO legacy_service_image_bindings(source,source_post,ordinal,post_id,actor_id,object_key,name) VALUES(?,?,?,?,?,?,?)');
      const reserve=db.prepare("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,image_mime,state) VALUES(?,?,?,?,?,?,'pending') RETURNING id");
      const link=db.prepare('UPDATE legacy_service_image_bindings SET attachment_id=? WHERE source=? AND source_post=? AND ordinal=? AND attachment_id IS NULL RETURNING attachment_id');
      const active=db.prepare("UPDATE attachments SET state='active',updated_at=unixepoch() WHERE id=? AND state='pending' RETURNING id");
      const rendering=db.prepare('INSERT INTO legacy_service_image_renderings(source,source_post,post_id,actor_id,template_body,template_html,rendered_body,rendered_html) VALUES(?,?,?,?,?,?,?,?)');
      const edit=db.prepare('UPDATE posts SET body=?,body_html=? WHERE id=? AND body=? AND body_html=? RETURNING id');
      for(const p of plan.posts){
       const ids=new Map();
       for(const r of p.rows){
        bind.run(source,p.sourcePost,r.ordinal,p.postId,actor,r.object_key,r.name);
        const id=reserve.get(p.postId,actor,r.object_key,r.name,r.bytes,r.mime).id;
        const data=reviewedImageBytes(origin,source,handle,r);
        check(!await bucket.head(r.object_key),'image_r2_key_conflict');
        const put=await bucket.put(r.object_key,data,{httpMetadata:{contentType:r.mime}});
        check(put&&put.size===r.bytes,'image_r2_write');
        await verifyObject(bucket,r);
        check(link.get(id,source,p.sourcePost,r.ordinal)?.attachment_id===id&&active.get(id)?.id===id,'image_intake_activation');
        ids.set(r.ordinal,id);
       }
       const rich=renderImageRehearsal(p.html,p.rows,p.postId,ids);
       rendering.run(source,p.sourcePost,p.postId,actor,p.body,p.html,rich.text,rich.html);
       check(edit.get(rich.text,rich.html,p.postId,p.body,p.html)?.id===p.postId,'image_intake_edit');
       db.prepare("INSERT INTO audit_log(actor_id,action,target) VALUES(?,'legacy.image.bind',?)").run(actor,String(p.postId));
      }
      verifyDatabase(db);
      check(db.prepare('SELECT used_bytes FROM storage_quota WHERE id=1').get().used_bytes===plan.summary.quota_after,'image_intake_quota');
      db.exec('COMMIT');
     }catch(e){db.exec('ROLLBACK');throw e}
     await mf.dispose();mf=null;
     // A fresh instance verifies persisted object bytes after the writer closes.
     mf=localR2(r2);const persisted=await mf.getR2Bucket('FILES');
     for(const p of plan.posts)for(const r of p.rows)await verifyObject(persisted,r);
     const objects=await persisted.list({limit:1000});
     check(!objects.truncated||plan.summary.images>1000,'image_r2_listing');
     let n=objects.objects.length,page=objects,pages=1;
     while(page.truncated){check(page.cursor&&pages++<3,'image_r2_listing');page=await persisted.list({cursor:page.cursor,limit:1000});n+=page.objects.length;check(n<=plan.summary.images,'image_r2_listing')}
     check(n===plan.summary.images,'image_r2_listing');
    }finally{try{if(mf)await mf.dispose()}finally{db.close()}}
    const checkDb=new DatabaseSync(file,{readOnly:true});
    try{checkCurrentSchema(checkDb);verifyDatabase(checkDb)}finally{checkDb.close()}
    check(hash(readFileSync(snapshot))===snapshotSha&&hash(readFileSync(review))===reviewSha,'image_intake_input_changed');
    const receipt={format:'cloudboard-local-image-intake-v1',source,batchSha,manifestSha,snapshotSha,reviewSha,database_sha256:hash(readFileSync(file)),...plan.summary,mode:'staged-local-r2',output_written:true,local_r2_verified:true};
    saveMarker(join(dest,'complete.json'),receipt);finished=true;return receipt;
   }finally{if(!finished)rmSync(dest,{recursive:true,force:true})}
  }finally{base.close()}
 }finally{origin.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--help')console.log('Offline local R2 only: --snapshot=PRIVATE_SERVICE.sqlite --snapshot-sha=SHA256 --review=SOURCE_REVIEW.sqlite --review-sha=SHA256 --package=EDITOR_PACKAGE_DIR --manifest-sha=SHA256 --source=SOURCE --batch-sha=TARGET_BATCH_SHA256 --actor=ADMIN_ID [--unavailable-images=placeholder] [--output=NEW_PRIVATE_DIR --confirm=stage-local-images]');
  else{
   const flags={},names=new Map([['snapshot','snapshot'],['snapshot-sha','snapshotSha'],['review','review'],['review-sha','reviewSha'],['package','packagePath'],['manifest-sha','manifestSha'],['source','source'],['batch-sha','batchSha'],['actor','actor'],['output','output'],['confirm','confirm'],['unavailable-images','unavailableImages']]);
   for(const a of args){const i=a.indexOf('='),k=names.get(a.slice(2,i));check(a.startsWith('--')&&i>2&&k&&a.slice(i+1)&&!Object.hasOwn(flags,k),'invalid_argument');flags[k]=a.slice(i+1)}
   check([...names.values()].slice(0,9).every(k=>Object.hasOwn(flags,k)),'missing_argument');flags.actor=Number(flags.actor);
   console.log(JSON.stringify(await runImageIntake(flags)));
  }
 }catch(e){console.error('Image intake refused: '+(/^[a-z_]{3,100}$/.test(String(e.message))?e.message:'validation_or_io_failure'));process.exitCode=1}
}
