// Full private content staging. No live endpoint, credentials, user creation,
// public posts or file uploads. Source and manifest bytes must be reviewed.
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFileSync,statSync,mkdtempSync,rmSync,linkSync,chmodSync,existsSync} from 'node:fs';
import {dirname,join,resolve,extname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {reviewContent} from './gnuboard5-content-review.mjs';
import {reviewLegacyMembers} from './gnuboard5-member-review.mjs';
import {normalizePackage} from './legacy-attachment-intake.mjs';
import {checkCurrentSchema} from './legacy-import.mjs';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
const check=(ok,code)=>{if(!ok)throw Error(code)};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const num=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const json=v=>JSON.stringify(v);
const canonical=v=>json(v)+'\n';
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
function readJSON(bytes){
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
 catch{throw Error('invalid_json')}
}
function approved(bytes,sha){
 check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=32*1024**2&&hex(sha)&&hash(bytes)===sha,'reviewed_input_hash_mismatch');
 return readJSON(bytes)
}
const index=(rows,key)=>{const m=new Map();for(const r of rows){const k=key(r);check(!m.has(k),'duplicate_review_record');m.set(k,r)}return m};
const fileKey=(post,write,slot)=>json([post,write,slot]);
const scalar=(db,sql,...args)=>Object.values(db.prepare(sql).get(...args)||{})[0];
const admin=(db,actor)=>num(actor,1,Number.MAX_SAFE_INTEGER)&&!!db.prepare("SELECT 1 FROM users WHERE id=? AND role='admin' AND active=1 AND withdrawn_at IS NULL").get(actor);
const rowFields=['wr_id','wr_num','wr_reply','wr_parent','wr_is_comment','wr_comment','wr_comment_reply','ca_name','wr_option','wr_subject','wr_seo_title','wr_link1','wr_link2','wr_link1_hit','wr_link2_hit','wr_hit','wr_good','wr_nogood','mb_id','wr_name','wr_datetime','wr_file','wr_last',...Array.from({length:20},(_,i)=>'wr_'+(i+1))];
function sourceFields(row){
 const out={};
 for(const k of rowFields)if(Object.hasOwn(row,k)){
  const v=row[k];check(typeof v==='string'&&v.length<=250000||Number.isSafeInteger(v)||v===null,'source_field_type');out[k]=v;
 }
 return out
}
export function normalizePrivateStage({content,roster,attachmentManifest,attachmentComplete,imageManifest,imageComplete,reviewSha,rosterSha,attachmentSha,imageSha},now=Math.floor(Date.now()/1000)){
 // Recompute the reviewed preview from the exact trusted source extraction.
 const review=reviewContent(content,now);
 check(hex(reviewSha)&&hash(canonical(review))===reviewSha,'content_review_hash_mismatch');
 const rawRoster=approved(roster,rosterSha),members=reviewLegacyMembers(rawRoster,now);
 const source=review.source;
 check(members.source===source&&rawRoster.timezone_offset_minutes===content.timezone_offset_minutes&&members.missing_authors.length===0,'member_source_mismatch');
 const authors=index(members.members,m=>m.source_id);
 check(authors.size===content.member_ids.length&&content.member_ids.every(id=>authors.has(id)),'member_roster_mismatch');
 const authored=new Map();
 for(const r of [...review.posts,...review.comments]){
  check(authors.has(r.author),'missing_author');
  const n=authored.get(r.author)||{posts:0,comments:0};
  if(Object.hasOwn(r,'source_board'))n.posts++;else n.comments++;
  authored.set(r.author,n);
 }
 for(const m of members.members){const n=authored.get(m.source_id)||{posts:0,comments:0};check(n.posts===m.posts&&n.comments===m.comments,'author_count_mismatch')}
 const rawFiles=approved(attachmentManifest,attachmentSha);
 const filePlan=normalizePackage(rawFiles,readJSON(attachmentComplete),attachmentSha,source);
 check(filePlan.source_snapshot_sha256===review.snapshot_sha256,'attachment_snapshot_mismatch');
 const boardMap=index(review.boards,b=>b.source_id);
 check(Object.keys(rawFiles.scope).length===boardMap.size&&[...boardMap].every(([id,b])=>rawFiles.scope[id]===b.target_slug),'attachment_scope_mismatch');
 const files=index(rawFiles.files,f=>fileKey(f.source_board+'-'+f.source_post_id,f.source_board+'-'+f.source_id,f.slot));
 check(files.size===review.attachments.length,'attachment_reference_count');
 const fileRows=review.attachments.map(a=>{
  const f=files.get(fileKey(a.source_post_id,a.source_id,a.slot));
  check(f&&f.sha256===a.sha256&&f.bytes===a.bytes,'attachment_reference_mismatch');
  return {...a,source_kind:f.source_kind,original_name:f.original_name,blob:f.blob,source_path:f.source_path,publication:'held_private_review'};
 });
 const im=approved(imageManifest,imageSha),ic=readJSON(imageComplete);
 check(im.format==='cloudboard-private-editor-image-package-v1'&&im.snapshot_sha256===review.snapshot_sha256&&im.review_sha256===reviewSha&&im.public===false&&Array.isArray(im.files)&&im.files.length<=2000,'image_review_mismatch');
 check(exact(ic,['manifest_sha256','local_package_verified','all_local_sources_present'])&&ic.manifest_sha256===imageSha&&ic.local_package_verified===true&&typeof ic.all_local_sources_present==='boolean','image_completion_mismatch');
 const imap=index(im.files,r=>r.path),paths=new Map(),statuses={},objects=new Map();
 let localRefs=0,externalRefs=0,verifiedBytes=0;
 const imageRows=review.images.map(r=>{
  if(r.kind==='unresolved_image'){externalRefs++;return {...r,status:'unresolved_image',sha256:null,bytes:null,blob:null,signature:null}}
  localRefs++;paths.set(r.path,(paths.get(r.path)||0)+1);
  const f=imap.get(r.path);check(f,'image_reference_mismatch');
  if(f.status==='copied_hash_verified'){
   check(hex(f.sha256)&&num(f.bytes,1,20000000)&&f.blob==='objects/'+f.sha256+'.blob'&&['jpeg','png','gif','webp','bmp'].includes(f.signature),'image_object');
   return {...r,status:f.status,sha256:f.sha256,bytes:f.bytes,blob:f.blob,signature:f.signature}
  }
  check(['missing','unsafe_or_unreadable','size_limit','budget_limit','unsupported_signature'].includes(f.status)&&!Object.hasOwn(f,'sha256')&&!Object.hasOwn(f,'blob'),'image_status');
  return {...r,status:f.status,sha256:null,bytes:null,blob:null,signature:null};
 });
 check(paths.size===imap.size,'image_path_count');
 for(const [path,count] of paths){
  const f=imap.get(path);check(f.references===count,'image_reference_count');statuses[f.status]=(statuses[f.status]||0)+1;
  if(f.status==='copied_hash_verified'){verifiedBytes+=f.bytes;check(!objects.has(f.sha256)||objects.get(f.sha256)===f.bytes,'image_object_size');objects.set(f.sha256,f.bytes)}
 }
 const summary=im.summary,allPresent=(statuses.copied_hash_verified||0)===paths.size;
 check(summary&&summary.local_references===localRefs&&summary.unique_paths===paths.size&&summary.unresolved_external_or_other_references===externalRefs&&summary.verified_bytes===verifiedBytes&&summary.unique_objects===objects.size&&summary.unique_bytes===[...objects.values()].reduce((n,v)=>n+v,0)&&summary.all_local_sources_present===allPresent&&summary.remote_uploaded===false&&ic.all_local_sources_present===allPresent&&verifiedBytes<=512*1024**2&&json(Object.entries(summary.status_counts).sort())===json(Object.entries(statuses).sort()),'image_package_totals');
 const writes=index(content.writes,w=>w.source_board+'-'+w.row.wr_id);
 const posts=review.posts.map(r=>{
  const row=writes.get(r.source_id)?.row;
  check(row&&row.wr_is_comment===0&&hash(row.wr_content)===r.source_body_sha256,'source_body_mismatch');
  return {...r,source_body:row.wr_content,source_fields:sourceFields(row)};
 });
 const comments=review.comments.map(r=>{
  const row=writes.get(r.source_id)?.row;
  check(row&&row.wr_is_comment===1&&hash(row.wr_content)===r.source_body_sha256&&(r.depth===0?r.parent_id===null:r.parent_id!==null),'source_comment_relation');
  return {...r,source_body:row.wr_content,source_fields:sourceFields(row)};
 }).sort((a,b)=>a.depth-b.depth||a.source_id.localeCompare(b.source_id,'en'));
 const identity={source,snapshot_sha256:review.snapshot_sha256,review_sha256:reviewSha,roster_sha256:rosterSha,attachment_manifest_sha256:attachmentSha,image_manifest_sha256:imageSha};
 return {...identity,digest:hash(canonical(identity)),boards:review.boards,members:members.members,posts,comments,files:fileRows,images:imageRows,report:{...review.report,members:members.members.length,verified_image_references:imageRows.filter(i=>i.status==='copied_hash_verified').length,missing_image_references:imageRows.filter(i=>i.status==='missing').length}};
}
export function applyPrivateStage(db,plan,actor){
 check(admin(db,actor),'active_admin_required');
 checkCurrentSchema(db);verifyDatabase(db);
 const before={};for(const t of ['users','posts','comments','attachments','point_ledger','notifications','sessions','audit_log','boards','board_groups'])before[t]=scalar(db,'SELECT COUNT(*) AS n FROM '+t);
 const settings=json(db.prepare('SELECT key,value FROM settings ORDER BY key').all());
 const quota=json(db.prepare('SELECT * FROM storage_quota').all());
 db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
 try{
  const old=db.prepare('SELECT * FROM legacy_review_batches WHERE source=?').get(plan.source);
  if(old){
   check(old.digest===plan.digest,'review_batch_conflict');
   const boards=db.prepare('SELECT source_id,board_id FROM legacy_review_boards WHERE source=? ORDER BY source_id').all(plan.source);
   db.exec('COMMIT');return {status:'already_staged',source:plan.source,group_id:old.group_id,boards,posts:old.post_count,comments:old.comment_count,members:old.member_count,attachments:old.attachment_count,image_references:old.image_count,public_posts:0,active_accounts_created:0};
  }
  check(before.boards+plan.boards.length<=100&&before.board_groups<100,'destination_limit');
  for(const b of plan.boards)check(!db.prepare('SELECT 1 FROM boards WHERE slug=?').get(b.target_slug),'board_slug_collision');
  const gid=db.prepare("INSERT INTO board_groups(name,sort_order,members_only) VALUES(?,9999,1) RETURNING id").get('Legacy private review '+plan.source).id;
  db.prepare('INSERT INTO legacy_review_batches(source,snapshot_sha256,review_sha256,roster_sha256,attachment_manifest_sha256,image_manifest_sha256,digest,group_id,actor_id,board_count,member_count,post_count,comment_count,attachment_count,image_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(plan.source,plan.snapshot_sha256,plan.review_sha256,plan.roster_sha256,plan.attachment_manifest_sha256,plan.image_manifest_sha256,plan.digest,gid,actor,plan.boards.length,plan.members.length,plan.posts.length,plan.comments.length,plan.files.length,plan.images.length);
  const boardIDs=new Map(),postIDs=new Map(),commentIDs=new Map();
  const putBoard=db.prepare("INSERT INTO boards(group_id,slug,name,description,skin,enabled,list_level,read_level,write_level,comment_level,download_level,write_points,comment_points,upload_count,secret_mode,sort_order,reply_enabled,comments_enabled,good_enabled,bad_enabled,scrap_enabled,search_enabled) VALUES(?,?,?,'Private migration review',?,0,10,10,10,10,10,0,0,0,0,9999,0,0,0,0,0,0) RETURNING id");
  const recordBoard=db.prepare('INSERT INTO legacy_review_boards VALUES(?,?,?,?,?)');
  for(const b of plan.boards){const id=putBoard.get(gid,b.target_slug,b.target_name,b.target_slug==='photo'?'gallery':'list').id;boardIDs.set(b.source_id,id);recordBoard.run(plan.source,b.source_id,id,json(b.source_policy),json(b.notice_order))}
  const recordMember=db.prepare('INSERT INTO legacy_review_members(source,source_id,source_no,profile_json,state) VALUES(?,?,?,?,?)');
  for(const m of plan.members)recordMember.run(plan.source,m.source_id,m.source_no,json(m),m.state);
  const putPost=db.prepare('INSERT INTO legacy_review_posts(source,external_id,board_id,source_author,source_body_sha256,source_body,preview_json,secret) VALUES(?,?,?,?,?,?,?,?) RETURNING id');
  for(const p of plan.posts){const {source_body,...meta}=p;const id=putPost.get(plan.source,p.source_id,boardIDs.get(p.source_board),p.author,p.source_body_sha256,source_body,json(meta),Number(p.secret)).id;postIDs.set(p.source_id,id)}
  const putComment=db.prepare('INSERT INTO legacy_review_comments(source,external_id,post_id,parent_id,source_author,source_body_sha256,source_body,review_json,depth,secret) VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING id');
  for(const c of plan.comments){const {source_body,...meta}=c;const parent=c.parent_id===null?null:commentIDs.get(c.parent_id);check(parent!==undefined,'comment_parent_mapping');const id=putComment.get(plan.source,c.source_id,postIDs.get(c.source_post_id),parent,c.author,c.source_body_sha256,source_body,json(meta),c.depth,Number(c.secret)).id;commentIDs.set(c.source_id,id)}
  const putFile=db.prepare('INSERT INTO legacy_review_files(source,post_id,source_write,slot,sha256,bytes,reference_json) VALUES(?,?,?,?,?,?,?)');
  for(const f of plan.files)putFile.run(plan.source,postIDs.get(f.source_post_id),f.source_id,f.slot,f.sha256,f.bytes,json(f));
  const putImage=db.prepare('INSERT INTO legacy_review_images(source,post_id,ordinal,status,sha256,bytes,reference_json) VALUES(?,?,?,?,?,?,?)');
  for(const i of plan.images)putImage.run(plan.source,postIDs.get(i.source_post_id),i.ordinal,i.status,i.sha256,i.bytes,json(i));
  db.prepare("INSERT INTO audit_log(actor_id,action,target) VALUES(?,'legacy.review.stage',?)").run(actor,plan.source);
  for(const [t,count] of Object.entries(before))check(scalar(db,'SELECT COUNT(*) AS n FROM '+t)===count+(t==='boards'?plan.boards.length:t==='board_groups'||t==='audit_log'?1:0),'unexpected_side_effect');
  check(json(db.prepare('SELECT key,value FROM settings ORDER BY key').all())===settings&&json(db.prepare('SELECT * FROM storage_quota').all())===quota,'unexpected_settings_or_quota_change');
  verifyDatabase(db);
  db.exec('COMMIT');
  return {status:'staged_private',source:plan.source,group_id:gid,boards:[...boardIDs].map(([source_id,board_id])=>({source_id,board_id})),posts:plan.posts.length,comments:plan.comments.length,members:plan.members.length,attachments:plan.files.length,image_references:plan.images.length,public_posts:0,active_accounts_created:0};
 }catch(e){db.exec('ROLLBACK');throw e}
}
// A reviewed binding is only a historical correspondence. It creates no user,
// updates no privileges, and proves nothing about ownership by itself.
export function bindReviewedMember(db,{source,sourceId,userId,actor,evidenceSha,confirm}){
 check(confirm==='verified-identity-reviewed'&&hex(evidenceSha)&&admin(db,actor)&&num(userId,1,Number.MAX_SAFE_INTEGER),'identity_confirmation_required');
 db.exec('BEGIN IMMEDIATE');
 try{
  const row=db.prepare('SELECT user_id,evidence_sha256 FROM legacy_review_identity_links WHERE source=? AND source_id=?').get(source,sourceId);
  if(row){check(row.user_id===userId&&row.evidence_sha256===evidenceSha,'identity_link_conflict');db.exec('COMMIT');return false}
  db.prepare('INSERT INTO legacy_review_identity_links(source,source_id,user_id,actor_id,evidence_sha256) VALUES(?,?,?,?,?)').run(source,sourceId,userId,actor,evidenceSha);
  db.prepare("INSERT INTO audit_log(actor_id,action,target) VALUES(?,'legacy.review.identity.link',?)").run(actor,source+':'+sourceId);
  db.exec('COMMIT');return true
 }catch(e){db.exec('ROLLBACK');throw e}
}
export function revokeReviewedMember(db,{source,sourceId,actor,confirm}){
 check(confirm==='revoke-reviewed-identity'&&admin(db,actor),'identity_confirmation_required');
 db.exec('BEGIN IMMEDIATE');
 try{
  const r=db.prepare('DELETE FROM legacy_review_identity_links WHERE source=? AND source_id=? RETURNING user_id').get(source,sourceId);
  if(r)db.prepare("INSERT INTO audit_log(actor_id,action,target) VALUES(?,'legacy.review.identity.revoke',?)").run(actor,source+':'+sourceId);
  db.exec('COMMIT');return !!r;
 }catch(e){db.exec('ROLLBACK');throw e}
}
function bytes(path,limit=32*1024**2){const st=statSync(path);check(st.isFile()&&st.size>0&&st.size<=limit,'input_size');const b=readFileSync(path);check(b.length<=limit,'input_size');return b}
export async function runPrivateStage({snapshot,content,roster,attachmentManifest,attachmentComplete,imageManifest,imageComplete,reviewSha,rosterSha,attachmentSha,imageSha,actor,output,confirm}){
 const plan=normalizePrivateStage({content:readJSON(bytes(content)),roster:bytes(roster),attachmentManifest:bytes(attachmentManifest),attachmentComplete:bytes(attachmentComplete,4096),imageManifest:bytes(imageManifest),imageComplete:bytes(imageComplete,4096),reviewSha,rosterSha,attachmentSha,imageSha});
 const {db}=restoreTrustedDump(snapshot);
 try{
  const result=applyPrivateStage(db,plan,actor);
  if(!output){check(!confirm,'preview_confirmation');return {...result,mode:'preview',output_written:false}}
  check(confirm==='stage-private'&&extname(output).toLowerCase()==='.sqlite'&&!existsSync(output),'new_private_output_required');
  const dest=resolve(output),dir=mkdtempSync(join(dirname(dest),'.cb-private-review-')),file=join(dir,'stage.sqlite');
  try{
   await backup(db,file);if(process.platform!=='win32')chmodSync(file,0o600);
   const saved=new DatabaseSync(file,{readOnly:true});
   try{checkCurrentSchema(saved);verifyDatabase(saved);check(scalar(saved,'SELECT digest FROM legacy_review_batches WHERE source=?',plan.source)===plan.digest,'stage_verification')}finally{saved.close()}
   linkSync(file,dest);
   return {...result,mode:'private_local_stage',output_written:true};
  }finally{rmSync(dir,{recursive:true,force:true})}
 }finally{db.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const flags=new Map(),names=['snapshot','content','roster','attachmentManifest','attachmentComplete','imageManifest','imageComplete','reviewSha','rosterSha','attachmentSha','imageSha','actor','output','confirm'];
  const fields=new Map(names.map(n=>['--'+n.replace(/[A-Z]/g,c=>'-'+c.toLowerCase()),n]));
  if(process.argv.length===3&&process.argv[2]==='--help')console.log('Offline private stage: use --snapshot=TRUSTED_SQL --content=PRIVATE_INPUT_JSON --roster=PRIVATE_ROSTER --attachment-manifest=MANIFEST --attachment-complete=COMPLETE --image-manifest=MANIFEST --image-complete=COMPLETE --review-sha=SHA256 --roster-sha=SHA256 --attachment-sha=SHA256 --image-sha=SHA256 --actor=ADMIN_ID [--output=NEW_PRIVATE.sqlite --confirm=stage-private]. No live import or public content.');
  else{
   for(const arg of process.argv.slice(2)){const i=arg.indexOf('=');check(i>2,'invalid_argument');const field=fields.get(arg.slice(0,i)),v=arg.slice(i+1);check(field&&v&&!flags.has(field),'invalid_argument');flags.set(field,v)}
   check(names.slice(0,12).every(n=>flags.has(n))&&flags.has('output')===flags.has('confirm'),'missing_argument');
   flags.set('actor',Number(flags.get('actor')));console.log(json(await runPrivateStage(Object.fromEntries(flags))))
  }
 }catch(e){console.error('Private legacy stage refused: '+(/^[a-z_]{3,100}$/.test(String(e.message))?e.message:'validation_or_io_failure'));process.exitCode=1}
}
