// Explicit identity reconciliation and service-table rehearsal on trusted local
// SQLite snapshots. No live login, credential export, network or public release.
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {lstatSync,realpathSync,readFileSync,existsSync,mkdtempSync,rmSync,linkSync,chmodSync} from 'node:fs';
import {dirname,resolve,join,extname,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkCurrentSchema,normalizeImport,applyImport,reviewedContentProof} from './legacy-import.mjs';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {convertGnuboard5,boardCols,groupCols,sourceTime} from './gnuboard5-convert.mjs';
import {reviewFileGroups,requiredReviewFiles,loadEmptySlotProof} from './legacy-review-files.mjs';
import {loadReviewedImages,reviewedInlineRich} from './legacy-review-images.mjs';
import {archivedRoster} from './legacy-archived-members.mjs';
import {expandCompleteArchive} from './legacy-complete-archive.mjs';
const check=(ok,code)=>{if(!ok)throw Error(code)};
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const key=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const int=v=>Number.isSafeInteger(v)&&v>0;
const hash=b=>createHash('sha256').update(b).digest('hex');
const parse=s=>JSON.parse(s);
const admin=(db,actor)=>int(actor)&&!!db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin' AND withdrawn_at IS NULL").get(actor);
const batch=(db,source,digest)=>{
 const b=db.prepare('SELECT * FROM legacy_review_batches WHERE source=?').get(source);
 check(b&&hex(digest)&&b.digest===digest,'review_batch_mismatch');return b;
};
const tableFor=kind=>kind==='admin'?'legacy_review_admin_links':'legacy_review_identity_links';
const links=(db,source)=>db.prepare("SELECT source_id,user_id,evidence_sha256,'member' AS kind FROM legacy_review_identity_links WHERE source=? UNION ALL SELECT source_id,user_id,evidence_sha256,'admin' AS kind FROM legacy_review_admin_links WHERE source=?").all(source,source);
function reportLinks(db,source){
 const rows=links(db,source),m=db.prepare('SELECT COUNT(*) AS n FROM legacy_review_members WHERE source=?').get(source).n;
 const authors=db.prepare("SELECT source_author FROM legacy_review_posts WHERE source=? UNION SELECT source_author FROM legacy_review_comments WHERE source=?").all(source,source);
 const mapped=new Set(rows.map(r=>r.source_id));
 return {members:m,linked_members:rows.length,linked_admins:rows.filter(r=>r.kind==='admin').length,unlinked_members:m-rows.length,authors:authors.length,linked_authors:authors.filter(r=>mapped.has(r.source_author)).length,active_accounts_created:0};
}
export function reconcileIdentities(db,raw,actor){
 checkCurrentSchema(db);verifyDatabase(db);
 check(admin(db,actor),'active_admin_required');
 check(exact(raw,['format','source','review_digest','operations'])&&raw.format==='cloudboard-reviewed-identities-v1'&&Array.isArray(raw.operations)&&raw.operations.length<=5000,'identity_input');
 batch(db,raw.source,raw.review_digest);
 const seen=new Set(),targets=new Set();
 for(const op of raw.operations){
  check(exact(op,['action','source_id','user_id','kind','evidence_sha256'])&&['link','revoke'].includes(op.action)&&key(op.source_id)&&int(op.user_id)&&['member','admin'].includes(op.kind)&&hex(op.evidence_sha256),'identity_operation');
  check(!seen.has(op.source_id)&&!targets.has(op.user_id),'identity_operation_duplicate');seen.add(op.source_id);targets.add(op.user_id);
 }
 const initial=JSON.stringify(db.prepare('SELECT * FROM users ORDER BY id').all());
 let added=0,removed=0,unchanged=0;
 db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
 try{
  for(const op of raw.operations){
   const table=tableFor(op.kind);
   const prior=db.prepare('SELECT user_id,evidence_sha256 FROM '+table+' WHERE source=? AND source_id=?').get(raw.source,op.source_id);
   if(op.action==='link'){
    if(prior){
     check(prior.user_id===op.user_id&&prior.evidence_sha256===op.evidence_sha256,'identity_link_conflict');unchanged++;continue;
    }
    db.prepare('INSERT INTO '+table+'(source,source_id,user_id,actor_id,evidence_sha256) VALUES(?,?,?,?,?)').run(raw.source,op.source_id,op.user_id,actor,op.evidence_sha256);
    db.prepare("INSERT INTO audit_log(actor_id,action,target) VALUES(?,'legacy.review.identity.link',?)").run(actor,raw.source+':'+op.source_id);added++;
   }else{
    check(prior&&prior.user_id===op.user_id&&prior.evidence_sha256===op.evidence_sha256,'identity_revoke_mismatch');
    db.prepare('DELETE FROM '+table+' WHERE source=? AND source_id=?').run(raw.source,op.source_id);
    db.prepare("INSERT INTO audit_log(actor_id,action,target) VALUES(?,'legacy.review.identity.revoke',?)").run(actor,raw.source+':'+op.source_id);removed++;
   }
  }
  check(JSON.stringify(db.prepare('SELECT * FROM users ORDER BY id').all())===initial,'account_changed');
  verifyDatabase(db);db.exec('COMMIT');
  return {...reportLinks(db,raw.source),added,removed,unchanged};
 }catch(e){db.exec('ROLLBACK');throw e}
}
const extra=Array.from({length:20},(_,i)=>'wr_'+(i+1));
const writeCols=['wr_id','wr_num','wr_reply','wr_parent','wr_is_comment','wr_comment','wr_comment_reply','wr_option','wr_subject','wr_content','mb_id','wr_datetime','wr_file','wr_link1','wr_link2',...extra.slice(0,10)];
function mysqlTable(name,cols,rows){
 check(/^[A-Za-z0-9_]+$/.test(name)&&cols.every(c=>/^[A-Za-z0-9_]+$/.test(c)),'review_table_name');
 const tick=String.fromCharCode(96),ident=s=>tick+s+tick;
 const q=v=>{check(typeof v==='string'||Number.isSafeInteger(v),'review_source_field');return "'"+String(v).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/\0/g,'\\0').replace(/\n/g,'\\n').replace(/\r/g,'\\r').replace(/\t/g,'\\t')+"'"};
 return 'CREATE TABLE '+ident(name)+' ('+cols.map(c=>ident(c)+' text').join(',')+');\n'+(rows.length?'INSERT INTO '+ident(name)+' ('+cols.map(ident).join(',')+') VALUES '+rows.map(r=>'('+cols.map(c=>q(r[c])).join(',')+')').join(',')+';':'');
}
// Reuse the strict converter rather than treating permissive preview HTML as
// final content. No source SQL is executed. Secret/unsupported threads stay held.
export function buildMaterialization(reviewDb,source,digest,offset,now=Math.floor(Date.now()/1000),options={}){
 checkCurrentSchema(reviewDb);verifyDatabase(reviewDb);
 const b=batch(reviewDb,source,digest);
 check(Number.isInteger(offset)&&Math.abs(offset)<=840,'review_timezone');
 const boards=reviewDb.prepare('SELECT r.*,b.slug,b.name FROM legacy_review_boards r JOIN boards b ON b.id=r.board_id WHERE r.source=? ORDER BY r.source_id').all(source);
 const boardRows=[],groups=[],selected=[],dumps=[],fileRows=[];
 const unsupportedExtra=new Set();
 for(const board of boards){
  const policy=parse(board.policy_json),notices=parse(board.notice_json);
  const posts=reviewDb.prepare('SELECT id,external_id,source_body,preview_json FROM legacy_review_posts WHERE source=? AND board_id=? ORDER BY id').all(source,board.board_id);
  const comments=reviewDb.prepare('SELECT c.external_id,c.source_body,c.review_json,p.external_id AS post_external_id FROM legacy_review_comments c JOIN legacy_review_posts p ON p.id=c.post_id WHERE c.source=? AND p.board_id=? ORDER BY c.id').all(source,board.board_id);
  const files=reviewDb.prepare('SELECT source_write FROM legacy_review_files f JOIN legacy_review_posts p ON p.id=f.post_id WHERE f.source=? AND p.board_id=?').all(source,board.board_id);
  check(/^[A-Za-z0-9_]{1,20}$/.test(board.source_id),'review_board_key');
  const prefix=board.source_id+'-';
  const asId=s=>{check(typeof s==='string'&&s.startsWith(prefix)&&/^[1-9]\d{0,9}$/.test(s.slice(prefix.length)),'review_external_id');return Number(s.slice(prefix.length))};
  check(Array.isArray(notices),'review_notices');
  boardRows.push({...policy,bo_table:board.source_id,bo_subject:board.name,gr_id:board.source_id,bo_notice:notices.map(asId).join(','),bo_count_write:posts.length,bo_count_comment:comments.length});
  groups.push({gr_id:board.source_id,gr_device:policy.gr_device,gr_use_access:policy.gr_use_access});
  selected.push({table:board.source_id,slug:board.slug,name:board.name});
  const rows=[];
  const add=(r,meta,parent,isComment)=>{
   const fields=meta.source_fields;
   check(fields&&fields.wr_id===asId(r.external_id)&&fields.wr_parent===asId(parent)&&fields.wr_is_comment===Number(isComment)&&sourceTime(fields.wr_datetime,offset,now)===meta.created_at,'review_source_correspondence');
   const row={...fields,wr_content:r.source_body};
   // Older G5 may have 20 custom fields; the strict converter accepts only
   // empty extras. Preserve the actual record and hold any unsupported extras.
   if(extra.slice(10).some(k=>row[k]!==undefined&&row[k]!==''))unsupportedExtra.add(parent);
   for(const k of extra.slice(0,10))if(row[k]===undefined)row[k]='';
   rows.push(row);
  };
  for(const p of posts)add(p,parse(p.preview_json),p.external_id,false);
  for(const c of comments)add(c,parse(c.review_json),c.post_external_id,true);
  for(const f of files)fileRows.push({bo_table:board.source_id,wr_id:asId(f.source_write)});
  dumps.push(mysqlTable('g5_write_'+board.source_id,writeCols,rows));
 }
 const dump=[mysqlTable('g5_board',boardCols,boardRows),mysqlTable('g5_group',groupCols,groups),mysqlTable('g5_board_file',['bo_table','wr_id'],fileRows),...dumps].join('\n');
 check(Buffer.byteLength(dump)<=64*1024**2,'review_dump_size');
 const fileGroups=reviewFileGroups(reviewDb,source,options.emptySlotProof??null);
 const attachmentPosts=new Set(options.attachments?[...fileGroups].filter(([,g])=>g.eligible).map(([id])=>id):[]);
 const {legacy,report}=convertGnuboard5(dump,{format:'cloudboard-gnuboard5-v1',source,prefix:'g5_',timezone_offset_minutes:offset,boards:selected,html_mode:'safe',notice_mode:'preserve'},now,{attachmentPosts,presentation:options.presentation===true,deepComments:options.deepComments===true,memberBoards:options.memberBoards===true,inlineRich:options.imagePackage?(id,raw,settings)=>reviewedInlineRich(reviewDb,source,options.imagePackage,id,raw,{...settings,unavailableImages:options.unavailableImages===true}):undefined});
 const grouped=new Map();for(const c of legacy.comments){if(!grouped.has(c.post_id))grouped.set(c.post_id,[]);grouped.get(c.post_id).push(c)}
 const archived=options.archiveMembers===true?archivedRoster(reviewDb,source):[];
 const mapped=new Map(archived.length?archived.map(r=>[r.source_id,{user_id:r.source_no}]):links(reviewDb,source).map(r=>[r.source_id,r]));
 const ready=[],comments=[],needed=new Set();let contentPosts=0,contentComments=0,identityHeldPosts=0,identityHeldComments=0,compatibleAttachmentPosts=0,compatibleFiles=0,compatibleBytes=0,normalizedPosts=0,inlinePosts=0,inlineImages=0,inlineBytes=0;
 const normalized=new Set(report.presentation_normalizations.map(x=>x.post_id));
 const inline=new Map(report.reviewed_inline_posts.map(x=>[x.post_id,x]));
 for(const p of legacy.posts){
  const children=grouped.get(p.id)||[];
  if(unsupportedExtra.has(p.id))continue;
  contentPosts++;contentComments+=children.length;
  const fileGroup=fileGroups.get(p.id);
  if(fileGroup){check(attachmentPosts.has(p.id),'reviewed_file_dependency');compatibleAttachmentPosts++;compatibleFiles+=fileGroup.files.length;compatibleBytes+=fileGroup.files.reduce((n,f)=>n+f.bytes,0)}
  if(normalized.has(p.id))normalizedPosts++;
  const image=inline.get(p.id);if(image){inlinePosts++;inlineImages+=image.count;inlineBytes+=image.bytes}
  const authors=new Set([p.author,...children.map(c=>c.author)]);
  if([...authors].some(a=>!mapped.has(a))){identityHeldPosts++;identityHeldComments+=children.length;continue}
  ready.push(p);comments.push(...children);for(const a of authors)needed.add(a);
 }
 const boardIds=new Set(ready.map(p=>p.board_id));
 const eligible={...legacy,boards:legacy.boards.filter(b=>boardIds.has(b.id)),posts:ready,comments};
 const mapping={format:'cloudboard-author-map-v1',source,authors:[...needed].sort().map(source_id=>({source_id,user_id:mapped.get(source_id).user_id}))};
 const plan=ready.length?normalizeImport(eligible,mapping,now,{deepComments:options.deepComments===true,memberBoards:options.memberBoards===true}):null;
 const dependencies=requiredReviewFiles(reviewDb,source,ready,options.attachments===true,options.emptySlotProof??null);
 const proof=plan?reviewedContentProof(reviewDb,plan,options.presentation===true,options.imagePackage??null,options.deepComments===true,options.unavailableImages===true,options.memberBoards===true):{changed:[],images:[],unavailable:[],boardPolicies:[],receipt:{normalized_posts:0,presentation_approval_sha256:null,image_posts:0,expected_images:0,expected_image_bytes:0,image_manifest_sha256:null,image_requirements_sha256:null,board_policy_sha256:null}};
 const memberBoardSummary={member_only_posts:ready.filter(p=>p.visibility==='member-only').length,member_only_comments:comments.filter(c=>c.visibility==='member-only').length,board_policy_sha256:proof.receipt.board_policy_sha256};
 return {plan,dependencies,proof,summary:{...memberBoardSummary,source,posts:b.post_count,comments:b.comment_count,boards:b.board_count,...reportLinks(reviewDb,source),archived_members:archived.length,attribution_mode:archived.length?'inactive-archive':'verified-identities',content_compatible_posts:contentPosts,content_compatible_comments:contentComments,content_held_posts:b.post_count-contentPosts,content_held_comments:b.comment_count-contentComments,compatible_attachment_posts:compatibleAttachmentPosts,compatible_files:compatibleFiles,compatible_file_bytes:compatibleBytes,presentation_normalized_posts:normalizedPosts,compatible_inline_posts:inlinePosts,compatible_inline_images:inlineImages,compatible_inline_bytes:inlineBytes,ready_normalized_posts:proof.receipt.normalized_posts,presentation_approval_sha256:proof.receipt.presentation_approval_sha256,identity_held_posts:identityHeldPosts,identity_held_comments:identityHeldComments,ready_posts:ready.length,ready_comments:comments.length,ready_boards:eligible.boards.length,required_files:dependencies.receipt.expected_files,required_file_bytes:dependencies.receipt.expected_bytes,required_images:proof.receipt.expected_images,required_image_bytes:proof.receipt.expected_image_bytes,unavailable_images:proof.unavailable.length,unavailable_image_posts:new Set(proof.unavailable.map(r=>r.post_id)).size,complete:proof.unavailable.length===0&&ready.length===b.post_count&&comments.length===b.comment_count&&eligible.boards.length===b.board_count},converter_reasons:report.reasons,presentation_normalizations:report.presentation_normalizations};
}
function privateFile(path,limit,expected){
 check(isAbsolute(path)&&!/^[/\\]{2}/.test(path),'local_absolute_path_required');
 const p=resolve(path),st=lstatSync(p);check(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size>0&&st.size<=limit,'private_input_file');
 check(process.platform==='win32'?realpathSync.native(p).toLowerCase()===p.toLowerCase():realpathSync.native(p)===p,'private_input_path');
 if(process.platform!=='win32')check(st.uid===process.getuid()&&(st.mode&0o777)===0o600,'private_input_mode');
 const bytes=readFileSync(p);check(bytes.length===st.size&&hex(expected)&&hash(bytes)===expected,'reviewed_input_hash_mismatch');
 return {path:p,bytes};
}
export function openReview(path,expected){
 const p=privateFile(path,64*1024**2,expected).path;
 check(!['-wal','-shm','-journal'].some(s=>existsSync(p+s)),'review_not_static');
 const db=new DatabaseSync(p,{readOnly:true,allowExtension:false});try{checkCurrentSchema(db);verifyDatabase(db);return db}catch(e){db.close();throw e}
}
async function save(db,output){
 check(isAbsolute(output)&&!/^[/\\]{2}/.test(output)&&extname(output).toLowerCase()==='.sqlite'&&!existsSync(output),'new_private_output_required');
 const dest=resolve(output),dir=mkdtempSync(join(dirname(dest),'.cb-review-')),p=join(dir,'out.sqlite');
 try{
  await backup(db,p);if(process.platform!=='win32')chmodSync(p,0o600);
  const copy=new DatabaseSync(p,{readOnly:true});try{checkCurrentSchema(copy);verifyDatabase(copy)}finally{copy.close()}
  linkSync(p,dest);
 }finally{rmSync(dir,{recursive:true,force:true})}
}
export async function upgradeReview({review,reviewSha,output,confirm}){
 check(confirm==='stage-private'&&output,'upgrade_confirmation');
 const p=privateFile(review,64*1024**2,reviewSha).path;
 check(!['-wal','-shm','-journal'].some(s=>existsSync(p+s)),'review_not_static');
 const db=new DatabaseSync(p,{readOnly:true,allowExtension:false});
 const dir=mkdtempSync(join(dirname(p),'.cb-upgrade-')),copy=join(dir,'copy.sqlite');
 try{
  const oldSchema=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='board_post_totals'").get()?'0065_board_counts_nickname.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='online_presence'").get()?'0064_online_presence.sql':db.prepare("SELECT 1 FROM pragma_index_info('posts_board_chrono_idx') WHERE name='category'").get()?'0063_chronological_covering_index.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='post_bulk_jobs' AND instr(sql,'BETWEEN 1 AND 50')>0").get()?'0062_bulk_full_page.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_bulk_post_moves'").get()?'0061_bulk_post_move.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_post_privacy'").get()?'0060_post_privacy_edit.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_live_post_returns'").get()?'0059_legacy_live_post_returns.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_live_post_moves'").get()?'0058_legacy_live_post_moves.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='gallery_thumbnail_guard'").get()?'0057_gallery_thumbnails.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_profile_photos'").get()?'0056_profile_photo_recovery.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='compose_upload_expiry'").get()?'0055_compose_upload_expiry.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='compose_uploads'").get()?'0054_compose_uploads.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='signup_email_challenges'").get()?'0053_signup_email.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mail_announcement_deliveries'").get()?'0052_mail_announcement_delivery.sql':db.prepare("SELECT 1 FROM pragma_table_info('boards') WHERE name='guest_write'").get()?'0051_guest_writing.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='post_link_quota'").get()?'0050_visit_details_post_links.sql':db.prepare("SELECT 1 FROM pragma_table_info('comments') WHERE name='secret'").get()?'0049_thread_privacy.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_file_edits'").get()?'0048_legacy_service_files.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='post_drafts'").get()?'0047_community_drafts.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND name='posts_board_chrono_idx'").get()?'0046_board_chronological_index.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_member_recovery_keys'").get()?'0045_legacy_member_auto_recovery.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_content_claims'").get()?'0044_legacy_content_ownership.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_live_releases'").get()?'0043_legacy_live_boards.sql':db.prepare("SELECT 1 FROM pragma_table_info('social_accounts') WHERE name='admin_email_hash'").get()?'0042_admin_google_link.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_archive_publications'").get()?'0041_legacy_archive_publication.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_complete_receipts'").get()?'0040_legacy_complete_archive.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_board_policies'").get()?'0039_legacy_board_policies.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_archived_members'").get()?'0038_legacy_archived_members.sql':db.prepare("SELECT 1 FROM pragma_table_info('legacy_import_batches') WHERE name='reviewed_deep_comments'").get()?'0037_legacy_deep_comments.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_image_bindings'").get()?'0036_legacy_image_bindings.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_image_requirements'").get()?'0035_legacy_service_images.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_file_requirements'").get()?'0034_legacy_service_file_requirements.sql':db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_review_admin_links'").get()?'0033_legacy_review_identity.sql':'0032_legacy_private_review.sql';
  checkCurrentSchema(db,oldSchema);verifyDatabase(db);
  await backup(db,copy);
  const next=new DatabaseSync(copy);try{
   next.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
   try{
    if(oldSchema==='0032_legacy_private_review.sql')next.exec(readFileSync(new URL('../migrations/0033_legacy_review_identity.sql',import.meta.url),'utf8'));
    if(oldSchema<'0034_legacy_service_file_requirements.sql')next.exec(readFileSync(new URL('../migrations/0034_legacy_service_file_requirements.sql',import.meta.url),'utf8'));
    if(oldSchema<'0035_legacy_service_images.sql')next.exec(readFileSync(new URL('../migrations/0035_legacy_service_images.sql',import.meta.url),'utf8'));
    if(oldSchema<'0036_legacy_image_bindings.sql')next.exec(readFileSync(new URL('../migrations/0036_legacy_image_bindings.sql',import.meta.url),'utf8'));
    if(oldSchema<'0037_legacy_deep_comments.sql')next.exec(readFileSync(new URL('../migrations/0037_legacy_deep_comments.sql',import.meta.url),'utf8'));
    if(oldSchema<'0038_legacy_archived_members.sql')next.exec(readFileSync(new URL('../migrations/0038_legacy_archived_members.sql',import.meta.url),'utf8'));
    if(oldSchema<'0039_legacy_board_policies.sql')next.exec(readFileSync(new URL('../migrations/0039_legacy_board_policies.sql',import.meta.url),'utf8'));
    if(oldSchema<'0040_legacy_complete_archive.sql')next.exec(readFileSync(new URL('../migrations/0040_legacy_complete_archive.sql',import.meta.url),'utf8'));
    if(oldSchema<'0041_legacy_archive_publication.sql')next.exec(readFileSync(new URL('../migrations/0041_legacy_archive_publication.sql',import.meta.url),'utf8'));
    if(oldSchema<'0042_admin_google_link.sql')next.exec(readFileSync(new URL('../migrations/0042_admin_google_link.sql',import.meta.url),'utf8'));
    if(oldSchema<'0043_legacy_live_boards.sql')next.exec(readFileSync(new URL('../migrations/0043_legacy_live_boards.sql',import.meta.url),'utf8'));
    if(oldSchema<'0044_legacy_content_ownership.sql')next.exec(readFileSync(new URL('../migrations/0044_legacy_content_ownership.sql',import.meta.url),'utf8'));
    if(oldSchema<'0045_legacy_member_auto_recovery.sql')next.exec(readFileSync(new URL('../migrations/0045_legacy_member_auto_recovery.sql',import.meta.url),'utf8'));
    if(oldSchema<'0046_board_chronological_index.sql')next.exec(readFileSync(new URL('../migrations/0046_board_chronological_index.sql',import.meta.url),'utf8'));
    if(oldSchema<'0047_community_drafts.sql')next.exec(readFileSync(new URL('../migrations/0047_community_drafts.sql',import.meta.url),'utf8'));
    if(oldSchema<'0048_legacy_service_files.sql')next.exec(readFileSync(new URL('../migrations/0048_legacy_service_files.sql',import.meta.url),'utf8'));
    if(oldSchema<'0049_thread_privacy.sql')next.exec(readFileSync(new URL('../migrations/0049_thread_privacy.sql',import.meta.url),'utf8'));
    if(oldSchema<'0050_visit_details_post_links.sql')next.exec(readFileSync(new URL('../migrations/0050_visit_details_post_links.sql',import.meta.url),'utf8'));
    if(oldSchema<'0051_guest_writing.sql')next.exec(readFileSync(new URL('../migrations/0051_guest_writing.sql',import.meta.url),'utf8'));
    if(oldSchema<'0052_mail_announcement_delivery.sql')next.exec(readFileSync(new URL('../migrations/0052_mail_announcement_delivery.sql',import.meta.url),'utf8'));
    if(oldSchema<'0053_signup_email.sql')next.exec(readFileSync(new URL('../migrations/0053_signup_email.sql',import.meta.url),'utf8'));
    if(oldSchema<'0054_compose_uploads.sql')next.exec(readFileSync(new URL('../migrations/0054_compose_uploads.sql',import.meta.url),'utf8'));
    if(oldSchema<'0055_compose_upload_expiry.sql')next.exec(readFileSync(new URL('../migrations/0055_compose_upload_expiry.sql',import.meta.url),'utf8'));
    if(oldSchema<'0056_profile_photo_recovery.sql')next.exec(readFileSync(new URL('../migrations/0056_profile_photo_recovery.sql',import.meta.url),'utf8'));
    if(oldSchema<'0057_gallery_thumbnails.sql')next.exec(readFileSync(new URL('../migrations/0057_gallery_thumbnails.sql',import.meta.url),'utf8'));
    if(oldSchema<'0058_legacy_live_post_moves.sql')next.exec(readFileSync(new URL('../migrations/0058_legacy_live_post_moves.sql',import.meta.url),'utf8'));
    if(oldSchema<'0059_legacy_live_post_returns.sql')next.exec(readFileSync(new URL('../migrations/0059_legacy_live_post_returns.sql',import.meta.url),'utf8'));
    if(oldSchema<'0060_post_privacy_edit.sql')next.exec(readFileSync(new URL('../migrations/0060_post_privacy_edit.sql',import.meta.url),'utf8'));
    if(oldSchema<'0061_bulk_post_move.sql')next.exec(readFileSync(new URL('../migrations/0061_bulk_post_move.sql',import.meta.url),'utf8'));
    if(oldSchema<'0062_bulk_full_page.sql')next.exec(readFileSync(new URL('../migrations/0062_bulk_full_page.sql',import.meta.url),'utf8'));
    if(oldSchema<'0063_chronological_covering_index.sql')next.exec(readFileSync(new URL('../migrations/0063_chronological_covering_index.sql',import.meta.url),'utf8'));
    if(oldSchema<'0064_online_presence.sql')next.exec(readFileSync(new URL('../migrations/0064_online_presence.sql',import.meta.url),'utf8'));
    if(oldSchema<'0065_board_counts_nickname.sql')next.exec(readFileSync(new URL('../migrations/0065_board_counts_nickname.sql',import.meta.url),'utf8'));
    checkCurrentSchema(next);verifyDatabase(next);next.exec('COMMIT');
   }catch(e){next.exec('ROLLBACK');throw e}
   await save(next,output);
   return {mode:'private_schema_upgrade',output_written:true,remote_changed:false};
  }finally{next.close()}
 }finally{db.close();rmSync(dir,{recursive:true,force:true})}
}
export async function runReconcile({review,reviewSha,mapping,mappingSha,actor,output,confirm}){
 const original=openReview(review,reviewSha),dir=mkdtempSync(join(dirname(review),'.cb-reconcile-')),copy=join(dir,'copy.sqlite');
 try{
  await backup(original,copy);if(process.platform!=='win32')chmodSync(copy,0o600);
  const db=new DatabaseSync(copy);try{
   const raw=parse(new TextDecoder('utf-8',{fatal:true}).decode(privateFile(mapping,8*1024**2,mappingSha).bytes));
   const result=reconcileIdentities(db,raw,actor);
   if(output){check(confirm==='stage-private','reconcile_confirmation');await save(db,output)}else check(!confirm,'preview_confirmation');
   return {...result,mode:output?'private_identity_stage':'preview',output_written:!!output}
  }finally{db.close()}
 }finally{original.close();rmSync(dir,{recursive:true,force:true})}
}
export async function runMaterialize({review,reviewSha,source,batchSha,offset,actor,snapshot,output,confirm,media,presentation,presentationSha,imagePackage,imageManifestSha,deepComments,archiveMembers,filePackage,fileManifestSha,unavailableImages,memberBoards,completeArchive}){
 const db=openReview(review,reviewSha);
 try{
  check(admin(db,actor),'active_admin_required');
  check(media===undefined||media==='reviewed-attachments','reviewed_media_option');
  check(presentation===undefined||presentation==='reviewed-normalization','reviewed_presentation_option');
  check(!!imagePackage===!!imageManifestSha,'reviewed_image_package_option');
  const verifiedImages=imagePackage?loadReviewedImages(db,source,imagePackage,imageManifestSha):null;
  check(deepComments===undefined||deepComments==='preserve','reviewed_comment_option');
  check(archiveMembers===undefined||archiveMembers==='inactive','reviewed_archive_member_option');
  check(!!filePackage===!!fileManifestSha&&(!filePackage||media==='reviewed-attachments'),'reviewed_file_package_option');
  const emptySlotProof=filePackage?loadEmptySlotProof(db,source,filePackage,fileManifestSha):null;
  check(unavailableImages===undefined||unavailableImages==='placeholder'&&verifiedImages&&presentation==='reviewed-normalization','reviewed_unavailable_image_option');
  check(memberBoards===undefined||memberBoards==='preserve','reviewed_member_boards_option');
  const options={attachments:media==='reviewed-attachments',presentation:presentation==='reviewed-normalization',imagePackage:verifiedImages,deepComments:deepComments==='preserve',archiveMembers:archiveMembers==='inactive',emptySlotProof,unavailableImages:unavailableImages==='placeholder',memberBoards:memberBoards==='preserve'};
  const result=buildMaterialization(db,source,batchSha,offset,Math.floor(Date.now()/1000),options);
  check(completeArchive===undefined||completeArchive==='preserve'&&options.archiveMembers&&options.memberBoards&&options.deepComments,'complete_archive_option');
  if(completeArchive){
   check(result.plan,'complete_archive_subset_required');
   const full=expandCompleteArchive(db,result.plan,normalizeImport);
   Object.assign(result.summary,{archive_content_complete:true,ready_posts:full.plan.posts.length,ready_comments:full.plan.comments.length,ready_boards:full.plan.boards.length,safe_text_posts:full.plan.posts.length-result.plan.posts.length,secret_threads:full.secretThreads.size,source_files:full.batch.attachment_count,source_images:full.batch.image_count});
  }
  if(!output&&!snapshot){check(!confirm&&!presentationSha,'preview_confirmation');return {...result.summary,image_package:verifiedImages?.summary??null,reasons:result.converter_reasons,presentation_normalizations:result.proof.changed,mode:'preview',output_written:false}}
  check(snapshot&&(!output?!confirm:confirm==='stage-private-complete'||confirm==='stage-private-subset'),'materialization_confirmation');
  check(result.plan&&(!output||confirm==='stage-private-subset'||result.summary.complete),'materialization_incomplete');
  const target=restoreTrustedDump(snapshot).db;
  try{
   checkCurrentSchema(target);verifyDatabase(target);
   check(!target.prepare('SELECT 1 FROM legacy_review_batches WHERE source=?').get(source),'use_original_target_backup');
   const staged=applyImport(target,result.plan,actor,db,{reviewedAttachments:options.attachments,reviewedPresentation:options.presentation,presentationApproval:presentationSha,imagePackage:verifiedImages,deepComments:options.deepComments,archiveMembers:options.archiveMembers,emptySlotProof,unavailableImages:options.unavailableImages,memberBoards:options.memberBoards,completeArchive:completeArchive==='preserve'});
   verifyDatabase(target);
   if(output)await save(target,output);
   return {...result.summary,applied_posts:staged.posts,applied_comments:staged.comments,applied_archived_members:staged.archived_members,files_uploaded:0,images_uploaded:0,mode:output?'private_service_stage':'service_preview',public:false,output_written:!!output}
  }finally{target.close()}
 }finally{db.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const [command,...args]=process.argv.slice(2);
  if(command==='--help')console.log('Offline: upgrade --review=0032_TO_0039_REVIEW.sqlite --review-sha=SHA256 --output=NEW.sqlite --confirm=stage-private\nidentity --review=REVIEW.sqlite --review-sha=SHA256 --mapping=APPROVED.json --mapping-sha=SHA256 --actor=ADMIN [--output=NEW.sqlite --confirm=stage-private]\nmaterialize --review=REVIEW.sqlite --review-sha=SHA256 --source=SOURCE --batch-sha=SHA256 --offset=540 --actor=ADMIN [--media=reviewed-attachments] [--presentation=reviewed-normalization] [--deep-comments=preserve] [--archive-members=inactive] [--member-boards=preserve] [--complete-archive=preserve] [--image-package=PRIVATE_DIR --image-manifest-sha=SHA256] [--file-package=DIR --file-manifest-sha=SHA256] [--unavailable-images=placeholder] [--snapshot=TRUSTED_TARGET.sql [--output=NEW.sqlite --confirm=stage-private-complete|stage-private-subset] [--presentation-sha=APPROVED_SHA256]]');
  else{
   check(['upgrade','identity','materialize'].includes(command),'invalid_command');
   const keys=command==='upgrade'?['review','reviewSha','output','confirm']:command==='identity'?['review','reviewSha','mapping','mappingSha','actor','output','confirm']:['review','reviewSha','source','batchSha','offset','actor','snapshot','output','confirm','media','presentation','presentationSha','imagePackage','imageManifestSha','deepComments','archiveMembers','filePackage','fileManifestSha','unavailableImages','memberBoards','completeArchive'];
   const names=new Map(keys.map(k=>['--'+k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase()),k])),flags={};
   for(const arg of args){const i=arg.indexOf('='),k=names.get(arg.slice(0,i)),v=arg.slice(i+1);check(i>2&&k&&v&&!Object.hasOwn(flags,k),'invalid_argument');flags[k]=v}
   check(keys.slice(0,command==='upgrade'?4:command==='identity'?5:6).every(k=>Object.hasOwn(flags,k))&&!!flags.output===!!flags.confirm,'missing_argument');
   if(command!=='upgrade')flags.actor=Number(flags.actor);if(command==='materialize')flags.offset=Number(flags.offset);
   console.log(JSON.stringify(await (command==='upgrade'?upgradeReview(flags):command==='identity'?runReconcile(flags):runMaterialize(flags))));
  }
 }catch(e){console.error('Legacy review refused: '+(/^[a-z_]{3,100}$/.test(String(e.message))?e.message:'validation_or_io_failure'));process.exitCode=1}
}
