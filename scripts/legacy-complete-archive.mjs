// Complete private migration: preserve exact originals, use a bounded safe
// text presentation only where the strict rich conversion could not succeed.
// Secret comments remain original records and their whole thread is locked.
import {createHash} from 'node:crypto';
import {parseFragment} from 'parse5';
import {archivedRoster} from './legacy-archived-members.mjs';
import {sourceBoardVisibility} from './legacy-board-policy.mjs';
import {imageObjectIdentity} from './legacy-review-images.mjs';
import {safeFileName} from '../src/storage.ts';
const check=(ok,code)=>{if(!ok)throw Error(code)};
const hash=v=>createHash('sha256').update(v).digest('hex');
const stable=rows=>hash(JSON.stringify(rows));
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const clean=s=>String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'\ufffd').toWellFormed();
function bounded(s,max,fallback){
 s=clean(s).trim()?clean(s):fallback;
 return s.length<=max?s:s.slice(0,max-40).toWellFormed()+'\n[Original preserved in private archive]';
}
export function completeText(raw,format,max=20000){
 if(format==='text')return bounded(raw,max,'[Empty original preserved]');
 const tree=parseFragment(raw,{scriptingEnabled:true});
 const pieces=[],stack=[tree];let seen=0;
 while(stack.length){
  const n=stack.pop();check(++seen<=250000,'complete_html_nodes');
  if(n.nodeName==='#text'){pieces.push(n.value);continue}
  if(['script','style','iframe','object','embed','template','noscript','svg','math'].includes(n.tagName))continue;
  if(n.tagName==='img'){pieces.push('[Image]');continue}
  if(n.tagName==='br'||['p','div','li','tr','h1','h2','h3','h4','blockquote','pre'].includes(n.tagName))pieces.push('\n');
  for(let i=(n.childNodes?.length??0)-1;i>=0;i--)stack.push(n.childNodes[i]);
 }
 return bounded(pieces.join('').trim(),max,'[Original markup preserved; see private archive]');
}
export function expandCompleteArchive(db,subset,normalize,now=Math.floor(Date.now()/1000)){
 const source=subset.source,batch=db.prepare('SELECT * FROM legacy_review_batches WHERE source=?').get(source);
 check(batch,'complete_source_batch');
 const boards=db.prepare('SELECT r.source_id AS id,b.slug,b.name,r.policy_json FROM legacy_review_boards r JOIN boards b ON b.id=r.board_id WHERE r.source=? ORDER BY r.source_id').all(source).map(r=>{
  const visibility=sourceBoardVisibility(JSON.parse(r.policy_json),true);check(visibility,'complete_board_policy');
  return {id:r.id,slug:r.slug,name:r.name,visibility}
 });
 const byBoard=new Map(boards.map(b=>[b.id,b])),known=new Map(subset.posts.map(p=>[p.id,p])),knownComments=new Map(subset.comments.map(c=>[c.id,c]));
 const rawPosts=db.prepare('SELECT p.*,b.source_id AS source_board FROM legacy_review_posts p JOIN legacy_review_boards b ON b.source=p.source AND b.board_id=p.board_id WHERE p.source=? ORDER BY p.external_id').all(source);
 const rawComments=db.prepare('SELECT c.*,p.external_id AS source_post,parent.external_id AS parent_external_id FROM legacy_review_comments c JOIN legacy_review_posts p ON p.id=c.post_id LEFT JOIN legacy_review_comments parent ON parent.id=c.parent_id WHERE c.source=? ORDER BY c.external_id').all(source);
 const secretThreads=new Set(rawPosts.filter(p=>p.secret).map(p=>p.external_id));
 for(const c of rawComments)if(c.secret)secretThreads.add(c.source_post);
 const posts=rawPosts.map(r=>{
  const m=JSON.parse(r.preview_json),visibility=byBoard.get(r.source_board)?.visibility;
  check(visibility&&hash(r.source_body)===r.source_body_sha256,'complete_source_post');
  if(known.has(r.external_id)){check(!secretThreads.has(r.external_id),'complete_subset_secret');return known.get(r.external_id)}
  return {id:r.external_id,board_id:r.source_board,author:r.source_author,title:bounded(m.title,150,'[Original title preserved]'),body:completeText(r.source_body,m.source_format),created_at:m.created_at,updated_at:m.updated_at,visibility,format:'text',attachment_count:0,pinned:!!m.pinned&&!secretThreads.has(r.external_id)};
 });
 const byPost=new Map(posts.map(p=>[p.id,p]));
 const comments=rawComments.map(r=>{
  const m=JSON.parse(r.review_json),p=byPost.get(r.source_post);
  check(p&&hash(r.source_body)===r.source_body_sha256,'complete_source_comment');
  return knownComments.get(r.external_id)??{id:r.external_id,post_id:r.source_post,author:r.source_author,body:completeText(r.source_body,'text',4000),created_at:m.created_at,parent_id:r.parent_external_id??null,visibility:p.visibility,format:'text'}
 });
 const roster=archivedRoster(db,source),needed=new Set([...posts,...comments].map(r=>r.author));
 const mapping={format:'cloudboard-author-map-v1',source,authors:roster.filter(r=>needed.has(r.source_id)).map(r=>({source_id:r.source_id,user_id:r.source_no}))};
 check(boards.length===batch.board_count&&posts.length===batch.post_count&&comments.length===batch.comment_count&&roster.length===batch.member_count,'complete_source_counts');
 const plan=normalize({format:'cloudboard-private-reviewed-v1',source,boards,posts,comments},mapping,now,{memberBoards:true,deepComments:true});
 return {plan,batch,secretThreads,rawPosts,rawComments,known,knownComments,roster};
}
const recordFields=['kind','external_id','target_id','post_id','source_author','parent_external_id','original_secret','source_body','source_body_sha256','metadata_json','render_mode'];
const mediaFields=['post_id','source_post','source_write','kind','ordinal','status','sha256','bytes','object_key','name','reference_json'];
const digestRecords=rows=>stable(rows.map(r=>recordFields.map(k=>r[k])));
const digestMedia=rows=>stable(rows.map(r=>mediaFields.map(k=>r[k])));
export function sealCompleteArchive(db,review,full,postIds,commentIds,files,images){
 const {source}=full.plan,records=[];
 for(const r of full.rawPosts)records.push({kind:'post',external_id:r.external_id,target_id:postIds.get(r.external_id),post_id:postIds.get(r.external_id),source_author:r.source_author,parent_external_id:null,original_secret:r.secret,source_body:r.source_body,source_body_sha256:r.source_body_sha256,metadata_json:r.preview_json,render_mode:full.known.has(r.external_id)?'reviewed':'safe-text'});
 for(const r of full.rawComments)records.push({kind:'comment',external_id:r.external_id,target_id:commentIds.get(r.external_id),post_id:postIds.get(r.source_post),source_author:r.source_author,parent_external_id:r.parent_external_id??null,original_secret:r.secret,source_body:r.source_body,source_body_sha256:r.source_body_sha256,metadata_json:r.review_json,render_mode:full.knownComments.has(r.external_id)?'reviewed':'safe-text'});
 records.sort((a,b)=>a.kind<b.kind?-1:a.kind>b.kind?1:a.external_id<b.external_id?-1:a.external_id>b.external_id?1:0);
 const fileKeys=new Map(files.map(r=>[r.source_post+':'+r.source_slot,r])),imageKeys=new Map(images.map(r=>[r.source_post+':'+r.ordinal,r]));
 const media=[],extra=new Map();
 function add(r,kind){
  const ref=JSON.parse(r.reference_json),isFile=kind==='file',ordinal=isFile?r.slot:r.ordinal,sourceWrite=isFile?r.source_write:r.source_post,status=isFile?'verified_local':r.status;
  const prior=isFile?fileKeys.get(sourceWrite+':'+ordinal):imageKeys.get(r.source_post+':'+ordinal);
  let object_key=null;
  if(r.sha256!==null){
   check(hex(r.sha256)&&Number.isSafeInteger(r.bytes)&&r.bytes>0,'complete_media_identity');
   if(prior){check(prior.sha256===r.sha256&&prior.bytes===r.bytes,'complete_media_requirement');object_key=isFile?prior.object_key:imageObjectIdentity(source,prior).object_key}
   else{object_key='legacy-complete/'+r.sha256;const old=extra.get(r.sha256);check(!old||old.bytes===r.bytes,'complete_media_collision');extra.set(r.sha256,{sha256:r.sha256,bytes:r.bytes,object_key})}
  }
  const name=safeFileName(isFile?ref.original_name:'legacy-image-'+ordinal);
  media.push({post_id:postIds.get(r.source_post),source_post:r.source_post,source_write:sourceWrite,kind,ordinal,status,sha256:r.sha256,bytes:r.bytes,object_key,name,reference_json:r.reference_json});
 }
 for(const r of review.prepare('SELECT f.*,p.external_id AS source_post FROM legacy_review_files f JOIN legacy_review_posts p ON p.id=f.post_id WHERE f.source=?').all(source))add(r,'file');
 for(const r of review.prepare('SELECT i.*,p.external_id AS source_post FROM legacy_review_images i JOIN legacy_review_posts p ON p.id=i.post_id WHERE i.source=?').all(source))add(r,'image');
 media.sort((a,b)=>a.kind<b.kind?-1:a.kind>b.kind?1:a.source_write<b.source_write?-1:a.source_write>b.source_write?1:a.ordinal-b.ordinal);
 check(media.filter(r=>r.kind==='file').length===full.batch.attachment_count&&media.filter(r=>r.kind==='image').length===full.batch.image_count,'complete_media_counts');
 const extraBytes=[...extra.values()].reduce((n,r)=>n+r.bytes,0);
 db.prepare('INSERT INTO legacy_complete_receipts VALUES(?,?,?,?,?,?)').run(source,digestRecords(records),digestMedia(media),full.batch.attachment_count,full.batch.image_count,extraBytes);
 const put=db.prepare('INSERT INTO legacy_complete_records(source,'+recordFields.join(',')+') VALUES('+Array(recordFields.length+1).fill('?').join(',')+')');
 for(const r of records)put.run(source,...recordFields.map(k=>r[k]));
 const putObject=db.prepare('INSERT INTO legacy_complete_objects(source,object_key,sha256,bytes) VALUES(?,?,?,?)');
 for(const r of extra.values())putObject.run(source,r.object_key,r.sha256,r.bytes);
 const putMedia=db.prepare('INSERT INTO legacy_complete_media(source,'+mediaFields.join(',')+') VALUES('+Array(mediaFields.length+1).fill('?').join(',')+')');
 for(const r of media)putMedia.run(source,...mediaFields.map(k=>r[k]));
}
export function verifyCompleteArchive(db){
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_complete_receipts'").get())return;
 const hasClaims=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_content_claims'").get();
 const hasPrivacy=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_post_privacy'").get();
 const batches=db.prepare('SELECT * FROM legacy_import_batches WHERE complete_archive=1').all();
 check(batches.length===db.prepare('SELECT count(*) n FROM legacy_complete_receipts').get().n,'complete_receipt_count');
 for(const b of batches){
  const s=db.prepare('SELECT * FROM legacy_complete_receipts WHERE source=?').get(b.source);
  const rows=db.prepare('SELECT * FROM legacy_complete_records WHERE source=? ORDER BY kind,external_id').all(b.source);
  const media=db.prepare('SELECT * FROM legacy_complete_media WHERE source=? ORDER BY kind,source_write,ordinal').all(b.source);
  const objects=db.prepare('SELECT * FROM legacy_complete_objects WHERE source=?').all(b.source);
  check(s&&rows.filter(r=>r.kind==='post').length===b.post_count&&rows.filter(r=>r.kind==='comment').length===b.comment_count&&digestRecords(rows)===s.content_sha256&&digestMedia(media)===s.media_sha256,'complete_record_digest');
  check(media.filter(r=>r.kind==='file').length===s.source_files&&media.filter(r=>r.kind==='image').length===s.source_images&&objects.reduce((n,r)=>n+r.bytes,0)===s.extra_bytes,'complete_media_digest');
  const secret=new Set(rows.filter(r=>r.original_secret).map(r=>r.post_id));
  const byId=new Map(rows.map(r=>[r.external_id,r]));
  const authors=new Map(db.prepare('SELECT source_id,user_id FROM legacy_archived_members WHERE source=?').all(b.source).map(r=>[r.source_id,r.user_id]));
  const released=hasClaims&&!!db.prepare('SELECT 1 FROM legacy_live_releases WHERE source=?').get(b.source);
  if(released)for(const r of db.prepare('SELECT source_id,user_id FROM legacy_content_claims WHERE source=?').all(b.source))authors.set(r.source_id,r.user_id);
  const mapping=db.prepare('SELECT target_id FROM legacy_import_items WHERE source=? AND kind=? AND external_id=?');
  const p=db.prepare('SELECT id,author_id,board_id,secret,deleted,body,created_at,updated_at,title FROM posts WHERE id=?');
  const c=db.prepare('SELECT id,author_id,post_id,parent_id,deleted,body,created_at FROM comments WHERE id=?');
  for(const r of rows){
   check(hash(r.source_body)===r.source_body_sha256&&mapping.get(b.source,r.kind,r.external_id)?.target_id===r.target_id,'complete_record_identity');
   const x=r.kind==='post'?p.get(r.target_id):c.get(r.target_id),meta=JSON.parse(r.metadata_json);
   check(x&&(released||x.deleted===0)&&x.author_id===authors.get(r.source_author)&&x.created_at===meta.created_at&&Number(!!meta.secret)===r.original_secret,'complete_record_target');
   if(r.kind==='post'){
    const editedPrivacy=released&&hasPrivacy?db.prepare('SELECT secret FROM legacy_service_post_privacy WHERE post_id=?').get(x.id):null;
    check(r.post_id===x.id&&x.secret===(editedPrivacy?.secret??Number(secret.has(x.id)))&&(released||x.updated_at===meta.updated_at),'complete_post_target');
    const edited=released&&db.prepare('SELECT body_changed FROM legacy_service_post_edits WHERE post_id=?').get(x.id);
    if(r.render_mode==='safe-text')check((edited?.body_changed===1||x.body===completeText(r.source_body,meta.source_format))&&(edited||x.title===bounded(meta.title,150,'[Original title preserved]')),'complete_post_body');
   }else{
    check(x.post_id===r.post_id&&x.parent_id===(r.parent_external_id===null?null:byId.get(r.parent_external_id)?.target_id),'complete_comment_parent');
    check((released&&db.prepare('SELECT 1 FROM legacy_service_comment_edits WHERE comment_id=?').get(x.id))||x.body===(r.render_mode==='reviewed'?r.source_body:completeText(r.source_body,'text',4000)),'complete_comment_body');
   }
  }
  const keys=new Map(objects.map(r=>[r.object_key,r]));
  for(const r of db.prepare('SELECT object_key,sha256,bytes FROM legacy_service_file_requirements WHERE source=?').all(b.source))keys.set(r.object_key,r);
  for(const r of db.prepare('SELECT * FROM legacy_service_image_requirements WHERE source=?').all(b.source))keys.set(imageObjectIdentity(b.source,r).object_key,r);
  const used=new Set();
  for(const r of media){
   check(byId.get(r.source_post)?.post_id===r.post_id&&byId.get(r.source_write)?.post_id===r.post_id,'complete_media_target');
   if(r.object_key){const k=keys.get(r.object_key);check(k&&k.sha256===r.sha256&&k.bytes===r.bytes,'complete_media_key');used.add(r.object_key)}
   else check(r.kind==='image'&&r.status!=='copied_hash_verified'&&r.sha256===null&&r.bytes===null,'complete_missing_image');
  }
  check(objects.every(r=>used.has(r.object_key)),'complete_extra_object');
 }
}
