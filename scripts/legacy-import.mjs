// Offline, trusted backup and explicitly mapped public-text export only.
// No Cloudflare credentials, HTTP, arbitrary source SQL, or live database writes.
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {existsSync,statSync,readFileSync,readdirSync,mkdtempSync,rmSync,linkSync,chmodSync} from 'node:fs';
import {dirname,join,resolve,extname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {legacyRich,legacyRichPresentation} from './legacy-rich.mjs';
import {requiredReviewFiles} from './legacy-review-files.mjs';
import {reviewedInlineRich,imageRequirementDigest} from './legacy-review-images.mjs';
import {archivedRoster,archiveMemberDigest,createArchivedMembers} from './legacy-archived-members.mjs';
import {reviewedBoardPolicies,boardPolicyDigest,sourceBoardVisibility} from './legacy-board-policy.mjs';
import {expandCompleteArchive,sealCompleteArchive} from './legacy-complete-archive.mjs';

const MAX_INPUT=16*1024*1024,MAX_SNAPSHOT=64*1024*1024;
const limits={boards:20,posts:5000,comments:15000,authors:5000};
const own=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const fail=code=>{throw Error(code);};
const check=(ok,code)=>{if(!ok)fail(code);};
const key=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const slug=v=>typeof v==='string'&&/^[a-z][a-z0-9-]{1,39}$/.test(v);
const id=v=>Number.isSafeInteger(v)&&v>0;
const str=(v,max)=>typeof v==='string'&&v.length<=max&&v.trim().length>0&&!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v)&&!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v);
const timestamp=(v,now)=>Number.isSafeInteger(v)&&v>=0&&v<=now;
const arr=(v,min,max)=>Array.isArray(v)&&v.length>=min&&v.length<=max;
const unique=(rows,field,code)=>{const m=new Map();for(const row of rows){check(!m.has(row[field]),code);m.set(row[field],row);}return m;};
const order=(a,b)=>a.created_at-b.created_at||(a.id<b.id?-1:a.id>b.id?1:0);
function readJSON(path,limit){
 const s=statSync(path);check(s.isFile()&&s.size>0&&s.size<=limit,'input_size');
 try{return JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));}catch{fail('invalid_json');}
}
export function commentDepths(comments,allowDeep=false){
 const byId=unique(comments,'id','duplicate_comment'),depths=new Map();
 for(const c of comments){
  let node=c,depth=0;
  const seen=new Set([c.id]);
  while(node.parent_id!==null){
   const parent=byId.get(node.parent_id);
   check(parent&&!seen.has(parent.id)&&parent.post_id===c.post_id&&parent.created_at<=node.created_at&&++depth<=(allowDeep?10:1),'unsupported_comment_tree');
   seen.add(parent.id);node=parent;
  }
  depths.set(c.id,depth);
 }
 return depths;
}
export function normalizeImport(raw,mapping,now=Math.floor(Date.now()/1000),options={}){
 const privateMode=options.memberBoards===true&&raw?.format==='cloudboard-private-reviewed-v1';
 check(own(raw,['format','source','boards','posts','comments'])&&(privateMode||['cloudboard-public-text-v1','cloudboard-public-rich-v1','cloudboard-public-notices-v1'].includes(raw.format))&&typeof raw.source==='string'&&/^[a-z][a-z0-9-]{1,29}$/.test(raw.source),'format_or_source');
 check(arr(raw.boards,1,limits.boards)&&arr(raw.posts,1,limits.posts)&&arr(raw.comments,0,limits.comments),'record_limit');
 check(own(mapping,['format','source','authors'])&&mapping.format==='cloudboard-author-map-v1'&&mapping.source===raw.source&&arr(mapping.authors,1,limits.authors),'mapping_format');
 for(const b of raw.boards)check(own(b,['id','slug','name','visibility'])&&key(b.id)&&slug(b.slug)&&str(b.name,80)&&(b.visibility==='public'||privateMode&&b.visibility==='member-only'),'board_format');
 const boards=unique(raw.boards,'id','duplicate_board');unique(raw.boards,'slug','duplicate_slug');
 for(const p of raw.posts){
  const rich=p?.format==='html',fields=['id','board_id','author','title','body','created_at','updated_at','visibility','format','attachment_count','pinned'];
  check(own(p,rich?[...fields,'body_html']:fields)&&key(p.id)&&boards.has(p.board_id)&&key(p.author)&&str(p.title,150)&&str(p.body,20000)&&timestamp(p.created_at,now)&&timestamp(p.updated_at,now)&&p.updated_at>=p.created_at&&p.visibility===boards.get(p.board_id).visibility&&(p.format==='text'||rich&&(privateMode||['cloudboard-public-rich-v1','cloudboard-public-notices-v1'].includes(raw.format)))&&p.attachment_count===0&&(p.pinned===false||p.pinned===true&&(privateMode||raw.format==='cloudboard-public-notices-v1')),'post_format_or_unsupported');
  if(rich){const safe=legacyRich(p.body_html);check(safe&&safe.html===p.body_html&&safe.text===p.body,'rich_body_not_canonical');}
 }
 const posts=unique(raw.posts,'id','duplicate_post');
 for(const c of raw.comments)check(own(c,['id','post_id','author','body','created_at','parent_id','visibility','format'])&&key(c.id)&&posts.has(c.post_id)&&key(c.author)&&str(c.body,4000)&&timestamp(c.created_at,now)&&c.created_at>=posts.get(c.post_id).created_at&&(c.parent_id===null||key(c.parent_id))&&c.visibility===posts.get(c.post_id).visibility&&c.format==='text','comment_format_or_unsupported');
 commentDepths(raw.comments,options.deepComments===true);
 for(const a of mapping.authors)check(own(a,['source_id','user_id'])&&key(a.source_id)&&id(a.user_id),'author_mapping');
 const authors=unique(mapping.authors,'source_id','duplicate_author_mapping');
 unique(mapping.authors,'user_id','author_target_collision');
 const required=new Set([...raw.posts,...raw.comments].map(r=>r.author));
 check(required.size===authors.size&&[...required].every(a=>authors.has(a)),'missing_or_unused_author_mapping');
 // Canonicalize property order and record order so harmless JSON ordering changes do not cause duplicate import.
 const boardRows=raw.boards.map(({id,slug,name,visibility})=>({id,slug,name,visibility})).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 const postRows=raw.posts.map(({id,board_id,author,title,body,created_at,updated_at,visibility,format,attachment_count,pinned,body_html})=>({id,board_id,author,title,body,created_at,updated_at,visibility,format,attachment_count,pinned,...(format==='html'?{body_html}:{})})).sort(order);
 const commentRows=raw.comments.map(({id,post_id,author,body,created_at,parent_id,visibility,format})=>({id,post_id,author,body,created_at,parent_id,visibility,format})).sort(order);
 const authorRows=mapping.authors.map(({source_id,user_id})=>({source_id,user_id})).sort((a,b)=>a.source_id<b.source_id?-1:a.source_id>b.source_id?1:0);
 const normalized={source:raw.source,boards:boardRows,posts:postRows,comments:commentRows,authors:authorRows};
 return {...normalized,digest:createHash('sha256').update(JSON.stringify(normalized)).digest('hex')};
}
export function checkCurrentSchema(db,through=null){
 const ref=new DatabaseSync(':memory:');
 try{
  const migrations=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort();
  check(through===null||migrations.includes(through),'unknown_schema_version');
  for(const f of migrations.filter(f=>through===null||f<=through))ref.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  const sql="SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY type,name";
  const expected=ref.prepare(sql).all(),actual=db.prepare(sql).all();
  const normalize=s=>s.trim().replace(/\r\n/g,'\n').replace(/;$/,'');
  const byName=new Map(actual.map(r=>[r.type+':'+r.name,r.sql]));
  for(const r of expected)check(byName.has(r.type+':'+r.name)&&normalize(byName.get(r.type+':'+r.name))===normalize(r.sql),'snapshot_schema_mismatch');
  const known=new Set(expected.map(r=>r.type+':'+r.name));
  for(const r of actual)check(known.has(r.type+':'+r.name)||r.type==='table'&&['d1_migrations','_cf_KV'].includes(r.name),'unexpected_snapshot_schema');
 }finally{ref.close();}
}
const counts=(db,table)=>Number(db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n);
const scalar=(db,sql,...args)=>Object.values(db.prepare(sql).get(...args)||{})[0];
const countNames=['users','boards','board_groups','posts','comments','point_ledger','notifications','attachments','sessions','audit_log'];
const stateCounts=db=>Object.fromEntries(countNames.map(t=>[t,counts(db,t)]));
// Only the offline reviewed-stage path may supply a source review DB. Every
// author (including a historical administrator) must have an exact, current
// identity link. Neither a matching username nor a caller-supplied role suffices.
export function reviewedAuthorRoles(db,reviewDb,plan,actor,archiveMembers=false){
 checkCurrentSchema(db);checkCurrentSchema(reviewDb);verifyDatabase(reviewDb);
 const batch=reviewDb.prepare('SELECT digest,board_count,post_count,comment_count FROM legacy_review_batches WHERE source=?').get(plan.source);
 check(!!batch,'review_batch_required');
 const account="SELECT id,username,email,password_hash,role,active,withdrawn_at,email_verified_at,created_at FROM users WHERE id=?";
 const a=db.prepare(account),b=reviewDb.prepare(account);
 const sameAccount=(id)=>{const left=a.get(id),right=b.get(id);return left&&right&&JSON.stringify(left)===JSON.stringify(right)&&left.active===1&&left.withdrawn_at===null?left:null};
 check(sameAccount(actor)?.role==='admin','review_actor_changed');
 if(archiveMembers){
  const roster=archivedRoster(reviewDb,plan.source),byId=new Map(roster.map(r=>[r.source_id,r]));
  for(const author of plan.authors)check(byId.get(author.source_id)?.source_no===author.user_id,'archived_author_mismatch');
  return {roles:null,roster,receipt:{review_digest:batch.digest,identity_digest:archiveMemberDigest(plan.source,roster),source_boards:batch.board_count,source_posts:batch.post_count,source_comments:batch.comment_count}};
 }
 const links=reviewDb.prepare("SELECT source_id,user_id,evidence_sha256,'member' AS role FROM legacy_review_identity_links WHERE source=? UNION ALL SELECT source_id,user_id,evidence_sha256,'admin' AS role FROM legacy_review_admin_links WHERE source=?").all(plan.source,plan.source);
 const bySource=new Map(links.map(r=>[r.source_id,r])),roles=new Map();
 for(const author of plan.authors){
  const link=bySource.get(author.source_id),target=sameAccount(author.user_id);
  check(link&&link.user_id===author.user_id&&target?.role===link.role&&(link.role==='admin'||target.email_verified_at!==null),'reviewed_author_changed');
  roles.set(author.source_id,link.role);
 }
 const approved=plan.authors.map(a=>bySource.get(a.source_id)).sort((a,b)=>a.source_id.localeCompare(b.source_id,'en'));
 return {roles,receipt:{review_digest:batch.digest,identity_digest:createHash('sha256').update(JSON.stringify(approved)).digest('hex'),source_boards:batch.board_count,source_posts:batch.post_count,source_comments:batch.comment_count}};
}
// Independent proof of source identity and body conversion, before writing any
// service rows. Formatting changes require approval of the exact ready set.
export function reviewedContentProof(db,plan,allowPresentation=false,imagePackage=null,deepComments=false,unavailableImages=false,memberBoards=false){
 const batch=db.prepare('SELECT digest FROM legacy_review_batches WHERE source=?').get(plan.source);
 check(batch,'review_batch_required');
 const find=db.prepare('SELECT p.*,b.source_id AS source_board,b.policy_json FROM legacy_review_posts p JOIN legacy_review_boards b ON b.source=p.source AND b.board_id=p.board_id WHERE p.source=? AND p.external_id=?');
 const findComments=db.prepare('SELECT c.*,parent.external_id AS parent_external_id FROM legacy_review_comments c LEFT JOIN legacy_review_comments parent ON parent.source=c.source AND parent.id=c.parent_id WHERE c.source=? AND c.post_id=? ORDER BY c.id');
 const policies=reviewedBoardPolicies(db,plan,memberBoards),byBoard=new Map(policies.map(b=>[b.source_board,b]));
 const children=new Map(),changed=[],images=[],unavailable=[];
 for(const c of plan.comments){if(!children.has(c.post_id))children.set(c.post_id,new Map());children.get(c.post_id).set(c.id,c)}
 for(const p of plan.posts){
  const r=find.get(plan.source,p.id);check(r&&r.source_author===p.author&&r.source_board===p.board_id&&r.secret===0,'reviewed_content_identity');
  const meta=JSON.parse(r.preview_json),policy=JSON.parse(r.policy_json);
  check(byBoard.get(p.board_id)?.visibility===p.visibility&&sourceBoardVisibility(policy,memberBoards)===p.visibility,'reviewed_content_policy');
  check(meta.title===p.title&&meta.created_at===p.created_at&&meta.updated_at===p.updated_at&&meta.pinned===p.pinned,'reviewed_content_metadata');
  if(meta.source_format==='text')check(p.format==='text'&&p.body===r.source_body,'reviewed_content_body');
  else{
   check(['html1','html2'].includes(meta.source_format)&&p.format==='html','reviewed_content_format');
   const autoBreak=meta.source_format==='html2';
   let rich=legacyRich(r.source_body,{autoBreak});
   if(!rich&&imagePackage)rich=reviewedInlineRich(db,plan.source,imagePackage,p.id,r.source_body,{autoBreak,presentation:allowPresentation,unavailableImages});
   if(!rich&&allowPresentation)rich=legacyRichPresentation(r.source_body,{autoBreak});
   check(rich&&rich.html===p.body_html&&rich.text===p.body,'reviewed_content_body');
   if(rich.changes?.length)changed.push({post_id:p.id,source_sha256:r.source_body_sha256,converted_sha256:createHash('sha256').update(JSON.stringify([rich.html,rich.text])).digest('hex'),changes:rich.changes});
   if(rich.requirements)images.push(...rich.requirements);
   if(rich.unavailable?.length)unavailable.push(...rich.unavailable.map(r=>({...r,post_id:p.id})));
  }
  const expected=findComments.all(plan.source,r.id),actual=children.get(p.id)||new Map();
  check(expected.length===actual.size,'reviewed_comment_count');
  for(const c of expected){
   const a=actual.get(c.external_id),m=JSON.parse(c.review_json);
   check(a&&a.visibility===p.visibility&&c.secret===0&&c.depth<=(deepComments?10:1)&&a.author===c.source_author&&a.body===c.source_body&&a.created_at===m.created_at&&a.parent_id===c.parent_external_id&&a.format==='text','reviewed_comment_identity');
  }
 }
 changed.sort((a,b)=>a.post_id.localeCompare(b.post_id,'en'));
 const imageBytes=images.reduce((n,r)=>n+r.bytes,0),imageDigest=images.length?imageRequirementDigest(images):null;
 check(images.length<=2000&&imageBytes<=512*1024**2,'review_image_limit');
 const approval=changed.length?createHash('sha256').update(JSON.stringify(imageDigest?[plan.source,batch.digest,changed,imageDigest]:[plan.source,batch.digest,changed])).digest('hex'):null;
 const boardPolicies=memberBoards?policies:[];
 return {changed,images,unavailable,boardPolicies,receipt:{normalized_posts:changed.length,presentation_approval_sha256:approval,image_posts:new Set(images.map(r=>r.source_post)).size,expected_images:images.length,expected_image_bytes:imageBytes,image_manifest_sha256:images.length?images[0].manifest_sha256:null,image_requirements_sha256:imageDigest,board_policy_sha256:boardPolicies.length?boardPolicyDigest(boardPolicies):null}};
}
export function applyImport(db,plan,actor,reviewDb=null,options={}){
 check(id(actor)&&!!db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin' AND withdrawn_at IS NULL").get(actor),'active_admin_required');
 check(!options.completeArchive||reviewDb&&options.archiveMembers===true&&options.memberBoards===true&&options.deepComments===true,'complete_archive_context');
 const subset=plan;
 const full=options.completeArchive?expandCompleteArchive(reviewDb,subset,normalizeImport):null;
 if(full)plan=full.plan;
 check((!options.reviewedAttachments&&!options.reviewedPresentation&&!options.imagePackage&&!options.deepComments&&!options.archiveMembers&&!options.emptySlotProof&&!options.unavailableImages&&!options.memberBoards)||reviewDb,'reviewed_attachment_context');
 check(!!reviewDb&&options.memberBoards===true||[...plan.boards,...plan.posts,...plan.comments].every(r=>r.visibility==='public'),'reviewed_member_board_context');
 const depths=commentDepths(plan.comments,!!reviewDb&&options.deepComments===true);
 const deep=[...depths.values()].some(n=>n>1);
 const reviewed=reviewDb?reviewedAuthorRoles(db,reviewDb,plan,actor,options.archiveMembers===true):null,roles=reviewed?.roles;
 const archived=reviewed?.roster??[];
 const dependencies=reviewed?requiredReviewFiles(reviewDb,plan.source,subset.posts,options.reviewedAttachments===true,options.emptySlotProof??null):null;
 const presentation=reviewed?reviewedContentProof(reviewDb,subset,options.reviewedPresentation===true,options.imagePackage??null,options.deepComments===true,options.unavailableImages===true,options.memberBoards===true):null;
 if(full){presentation.boardPolicies=reviewedBoardPolicies(reviewDb,plan,true);presentation.receipt.board_policy_sha256=boardPolicyDigest(presentation.boardPolicies)}
 if(reviewed){
  check((options.presentationApproval??null)===presentation.receipt.presentation_approval_sha256,'presentation_approval_required');
  Object.assign(reviewed.receipt,dependencies.receipt,presentation.receipt);
 }
 const old=db.prepare('SELECT digest,group_id,board_count,post_count,comment_count,archived_members,complete_archive FROM legacy_import_batches WHERE source=?').get(plan.source);
 if(old){
  check(old.digest===plan.digest&&old.archived_members===archived.length&&old.complete_archive===Number(!!full),'source_already_imported_different_input');
  if(reviewed){
   const saved=db.prepare('SELECT review_digest,identity_digest,source_boards,source_posts,source_comments,expected_files,expected_bytes,file_manifest_sha256,file_requirements_sha256,normalized_posts,presentation_approval_sha256,image_posts,expected_images,expected_image_bytes,image_manifest_sha256,image_requirements_sha256,board_policy_sha256 FROM legacy_review_service_stages WHERE source=?').get(plan.source);
   check(saved&&JSON.stringify(saved)===JSON.stringify(reviewed.receipt),'reviewed_service_receipt_conflict');
  }else if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_review_service_stages'").get())check(!db.prepare('SELECT 1 FROM legacy_review_service_stages WHERE source=?').get(plan.source),'reviewed_service_receipt_required');
  return {status:'already_imported',source:plan.source,boards:old.board_count,posts:old.post_count,comments:old.comment_count,group_id:old.group_id,archived_members:old.archived_members};
 }
 const before=stateCounts(db),settingsBefore=db.prepare('SELECT key,value FROM settings ORDER BY key').all();
 const groupName='이관 검토 · '+plan.source;
 check(before.boards+plan.boards.length<=100&&before.board_groups<100&&counts(db,'legacy_import_batches')<20,'destination_limit');
 check(!db.prepare('SELECT 1 FROM board_groups WHERE name=?').get(groupName),'group_collision');
 const boardExists=db.prepare('SELECT 1 FROM boards WHERE slug=?');
 for(const b of plan.boards)check(!boardExists.get(b.slug),'board_slug_collision');
 const member=db.prepare("SELECT id FROM users WHERE id=? AND role=? AND active=1 AND withdrawn_at IS NULL");
 let authorIds=new Map();
 if(!archived.length)for(const a of plan.authors){check(!!member.get(a.user_id,roles?roles.get(a.source_id):'member'),'author_not_active_member');authorIds.set(a.source_id,a.user_id);}
 const boards=new Map(),posts=new Map(),comments=new Map();
 // All changes occur only in an offline DB transaction. Do not disable integrity,
 // moderation, group or post-write triggers. New boards earn zero points.
 db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
 try{
  const gid=Number(db.prepare('INSERT INTO board_groups(name,members_only,sort_order) VALUES(?,0,9999) RETURNING id').get(groupName).id);
  db.prepare('INSERT INTO legacy_import_batches(source,digest,group_id,actor_id,board_count,post_count,comment_count,reviewed_deep_comments,archived_members,complete_archive) VALUES(?,?,?,?,?,?,?,?,?,?)').run(plan.source,plan.digest,gid,actor,plan.boards.length,plan.posts.length,plan.comments.length,Number(deep),archived.length,Number(!!full));
  if(archived.length)authorIds=createArchivedMembers(db,plan.source,archived);
  const item=db.prepare('INSERT INTO legacy_import_items(source,kind,external_id,target_id) VALUES(?,?,?,?)');
  const putBoard=db.prepare("INSERT INTO boards(group_id,slug,name,description,enabled,list_level,read_level,write_level,comment_level,download_level,write_points,comment_points,upload_count,secret_mode,sort_order,reply_enabled) VALUES(?,?,?,'이관 검토용 게시판',1,0,0,1,1,10,0,0,0,0,9999,0) RETURNING id");
  for(const b of plan.boards){const bid=Number(putBoard.get(gid,b.slug,b.name).id);boards.set(b.id,bid);item.run(plan.source,'board',b.id,bid);}
  if(full)db.prepare('UPDATE boards SET secret_mode=1 WHERE group_id=?').run(gid);
  const putPost=db.prepare("INSERT INTO posts(board_id,author_id,title,body,body_html,created_at,updated_at,secret,pinned) VALUES(?,?,?,?,?,?,?,?,0) RETURNING id");
  // Ordinary authors cannot create pinned posts. Keep that trigger intact.
  // The explicitly authorized archive administrator restores the original pin
  // state separately, only for posts created in this import transaction.
  const pinPost=db.prepare("UPDATE posts SET pinned=1 WHERE id=? AND board_id=? AND pinned=0 AND secret=0 AND deleted=0 AND EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin') RETURNING id");
  for(const p of plan.posts){const bid=boards.get(p.board_id),target=Number(putPost.get(bid,authorIds.get(p.author),p.title,p.body,p.body_html??null,p.created_at,p.updated_at,Number(!!full?.secretThreads.has(p.id))).id);posts.set(p.id,target);item.run(plan.source,'post',p.id,target);if(p.pinned)check(pinPost.get(target,bid,actor)?.id===target,'archive_notice_failed');}
  // Suppress only retroactive notifications, locally within this transaction; restore the exact setting.
  const notify=scalar(db,"SELECT value FROM settings WHERE key='notifications_enabled'");
  check(typeof notify==='string','snapshot_notification_setting');
  db.prepare("UPDATE settings SET value='0' WHERE key='notifications_enabled'").run();
  const putComment=db.prepare("INSERT INTO comments(post_id,author_id,body,created_at,parent_id) VALUES(?,?,?,?,?) RETURNING id");
  const addComment=c=>{const target=Number(putComment.get(posts.get(c.post_id),authorIds.get(c.author),c.body,c.created_at,c.parent_id===null?null:comments.get(c.parent_id)).id);comments.set(c.id,target);item.run(plan.source,'comment',c.id,target);};
  for(const c of [...plan.comments].sort((a,b)=>depths.get(a.id)-depths.get(b.id)||order(a,b)))addComment(c);
  db.prepare("UPDATE settings SET value=? WHERE key='notifications_enabled'").run(notify);
  db.prepare('UPDATE boards SET enabled=0,list_level=10,read_level=10,write_level=10,comment_level=10,download_level=10,comments_enabled=0,good_enabled=0,bad_enabled=0,scrap_enabled=0,search_enabled=0 WHERE group_id=?').run(gid);
  db.prepare('UPDATE board_groups SET members_only=1 WHERE id=?').run(gid);
  if(reviewed){
   const r=reviewed.receipt;db.prepare('INSERT INTO legacy_review_service_stages(source,review_digest,identity_digest,source_boards,source_posts,source_comments,expected_files,expected_bytes,file_manifest_sha256,file_requirements_sha256,normalized_posts,presentation_approval_sha256,image_posts,expected_images,expected_image_bytes,image_manifest_sha256,image_requirements_sha256,board_policy_sha256) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(plan.source,r.review_digest,r.identity_digest,r.source_boards,r.source_posts,r.source_comments,r.expected_files,r.expected_bytes,r.file_manifest_sha256,r.file_requirements_sha256,r.normalized_posts,r.presentation_approval_sha256,r.image_posts,r.expected_images,r.expected_image_bytes,r.image_manifest_sha256,r.image_requirements_sha256,r.board_policy_sha256);
   const putPolicy=db.prepare('INSERT INTO legacy_service_board_policies(source,source_board,board_id,visibility,policy_json,notice_json) VALUES(?,?,?,?,?,?)');
   for(const b of presentation.boardPolicies)putPolicy.run(plan.source,b.source_board,boards.get(b.source_board),b.visibility,b.policy_json,b.notice_json);
   const put=db.prepare('INSERT INTO legacy_service_file_requirements(source,source_board,source_post,source_slot,post_id,manifest_sha256,sha256,object_key,name,bytes) VALUES(?,?,?,?,?,?,?,?,?,?)');
   for(const f of dependencies.rows)put.run(plan.source,f.source_board,f.source_post,f.source_slot,posts.get(f.source_post),f.manifest_sha256,f.sha256,f.object_key,f.name,f.bytes);
   const putImage=db.prepare('INSERT INTO legacy_service_image_requirements(source,source_post,post_id,ordinal,manifest_sha256,source_url_sha256,sha256,bytes,mime,width,height,alt,marker) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
   for(const f of presentation.images)putImage.run(plan.source,f.source_post,posts.get(f.source_post),f.ordinal,f.manifest_sha256,f.source_url_sha256,f.sha256,f.bytes,f.mime,f.width,f.height,f.alt,f.marker);
   if(full)sealCompleteArchive(db,reviewDb,full,posts,comments,dependencies.rows,presentation.images);
  }
  db.prepare("INSERT INTO audit_log(actor_id,action,target) VALUES(?,'legacy.import',?)").run(actor,plan.source);
  const after=stateCounts(db),expected={...before,users:before.users+archived.length,boards:before.boards+plan.boards.length,board_groups:before.board_groups+1,posts:before.posts+plan.posts.length,comments:before.comments+plan.comments.length,audit_log:before.audit_log+1};
  check(JSON.stringify(after)===JSON.stringify(expected),'unexpected_side_effect');
  check(JSON.stringify(db.prepare('SELECT key,value FROM settings ORDER BY key').all())===JSON.stringify(settingsBefore),'settings_changed');
  check(!db.prepare('SELECT 1 FROM boards WHERE group_id=? AND (enabled<>0 OR list_level<>10 OR read_level<>10 OR upload_count<>0 OR write_points<>0 OR comment_points<>0)').get(gid),'archive_visibility');
  verifyDatabase(db);
  db.exec('COMMIT');
  return {status:'staged',source:plan.source,boards:plan.boards.length,posts:plan.posts.length,comments:plan.comments.length,group_id:gid,archived_members:archived.length};
 }catch(err){db.exec('ROLLBACK');throw err;}
}
export async function runImport({snapshot,input,mapping,actor,output}){
 // Snapshot is an explicit trusted local Wrangler export. Never read a live D1 database.
 const plan=normalizeImport(readJSON(input,MAX_INPUT),readJSON(mapping,MAX_INPUT));
 const source=statSync(snapshot);check(source.isFile()&&source.size>0&&source.size<=MAX_SNAPSHOT,'snapshot_size');
 const {db}=restoreTrustedDump(snapshot);
 try{
  checkCurrentSchema(db);
  const summary=applyImport(db,plan,actor);
  if(!output)return {...summary,mode:'preview',output_written:false};
  const dest=resolve(output);check(extname(dest).toLowerCase()==='.sqlite'&&!existsSync(dest),'output_must_be_new_sqlite');
  const dir=mkdtempSync(join(dirname(dest),'.cb-import-')),file=join(dir,'stage.sqlite');
  try{
   await backup(db,file);if(process.platform!=='win32')chmodSync(file,0o600);
   const saved=new DatabaseSync(file,{readOnly:true});
   try{checkCurrentSchema(saved);verifyDatabase(saved);check(scalar(saved,'SELECT digest FROM legacy_import_batches WHERE source=?',plan.source)===plan.digest,'stage_verification');}finally{saved.close();}
   // Publish a complete file without ever overwriting an existing destination.
   linkSync(file,dest);
   return {...summary,mode:'stage',output_written:true};
  }finally{rmSync(dir,{recursive:true,force:true});}
 }finally{db.close();}
}
function cli(args){
 const flags=new Map();
 for(const arg of args){const pos=arg.indexOf('=');check(pos>2,'invalid_argument');const k=arg.slice(0,pos),v=arg.slice(pos+1);check(['--snapshot','--input','--mapping','--actor','--output','--confirm'].includes(k)&&v&&!flags.has(k),'invalid_argument');flags.set(k,v);}
 for(const name of ['--snapshot','--input','--mapping','--actor'])check(flags.has(name),'missing_argument');
 const actor=Number(flags.get('--actor'));check(id(actor),'active_admin_required');
 check(flags.has('--output')?flags.get('--confirm')==='stage-only':!flags.has('--confirm'),'stage_confirmation_required');
 return {snapshot:flags.get('--snapshot'),input:flags.get('--input'),mapping:flags.get('--mapping'),actor,output:flags.get('--output')};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.argv.length===3&&process.argv[2]==='--help')console.log('Offline preview: pnpm import:legacy --snapshot=trusted.sql --input=legacy.json --mapping=author-map.json --actor=1\nStage to a new private local file: add --output=review.sqlite --confirm=stage-only\nSee docs/legacy-import.md. No remote operations.');
  else console.log(JSON.stringify(await runImport(cli(process.argv.slice(2)))));
 }
 catch(err){const msg=String(err.message||'');console.error('Offline import refused: '+(/^[a-z_]{3,80}$/.test(msg)?msg:'validation_or_io_failure'));process.exitCode=1;}
}
