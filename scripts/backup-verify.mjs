// Validate only trusted Wrangler exports, in a new in-memory SQLite database.
import {DatabaseSync,constants} from 'node:sqlite';
import {readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileRequirementDigest} from './legacy-review-files.mjs';
import {imageRequirementDigest,renderImageRehearsal,imageObjectIdentity} from './legacy-review-images.mjs';
import {legacyRich} from './legacy-rich.mjs';
import {archiveMemberIdentity,archiveMemberDigest} from './legacy-archived-members.mjs';
import {boardPolicyDigest,validateBoardPolicyRow} from './legacy-board-policy.mjs';
import {verifyCompleteArchive} from './legacy-complete-archive.mjs';
export const MAX_DUMP_BYTES=64*1024*1024;
export function restoreTrustedDump(file){
 const bytes=statSync(file).size;
 if(bytes<=0||bytes>MAX_DUMP_BYTES)throw Error('SQL backup is empty or exceeds the 64 MiB verifier limit');
 const db=new DatabaseSync(':memory:',{enableForeignKeyConstraints:false,allowExtension:false});
 try{
  db.setAuthorizer((action,a,b)=>{
   if(action===constants.SQLITE_ATTACH||action===constants.SQLITE_DETACH||action===constants.SQLITE_FUNCTION&&String(b).toLowerCase()==='load_extension'||action===constants.SQLITE_PRAGMA&&String(a).toLowerCase()==='writable_schema')return constants.SQLITE_DENY;
   return constants.SQLITE_OK;
  });
  try{db.exec(readFileSync(file,'utf8'));}catch{throw Error('SQL dump could not be restored in isolated SQLite');}
  const counts=verifyDatabase(db);
  return {db,bytes,counts};
 }catch(err){db.close();throw err;}
}
export function verifyDump(file){
 const {db,bytes,counts}=restoreTrustedDump(file);
 try{return {bytes,counts};}finally{db.close();}
}
export function verifyDatabase(db){
  const integrity=db.prepare('PRAGMA quick_check').all();
  if(integrity.length!==1||Object.values(integrity[0])[0]!=='ok')throw Error('SQLite integrity validation failed');
  if(db.prepare('PRAGMA foreign_key_check').get())throw Error('Foreign key validation failed');
  const counts={};
  for(const table of ['users','boards','posts','comments','attachments','settings','visit_buckets','operation_status']){
   try{counts[table]=Number(db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n);}catch{throw Error('Required backup table unavailable: '+table);}
  }
  if(counts.operation_status!==1)throw Error('Operational status row missing');
  if(db.prepare("SELECT 1 FROM pragma_table_info('boards') WHERE name='guest_write'").get()){
   if(db.prepare("SELECT 1 FROM users WHERE id=-1 AND (username<>'!guest-writer' OR email<>'guest-writer@invalid.invalid' OR password_hash<>'!guest-locked' OR active<>0 OR role<>'member' OR level<>1 OR point_balance<>0) LIMIT 1").get())throw Error('Guest sentinel invariant');
   for(const t of ['posts','comments'])if(db.prepare("SELECT 1 FROM "+t+" WHERE (author_id=-1 AND (guest_name='' OR length(guest_password_hash)<>118 OR secret<>0)) OR (author_id<>-1 AND (guest_name<>'' OR guest_password_hash<>'')) LIMIT 1").get())throw Error('Guest content identity invariant');
   if(db.prepare('SELECT 1 FROM sessions WHERE user_id=-1 LIMIT 1').get())throw Error('Guest session invariant');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='post_link_quota'").get()){
   if(db.prepare('SELECT COUNT(*) n FROM post_link_quota WHERE id=1').get().n!==1)throw Error('Link quota row missing');
   if(db.prepare('SELECT 1 FROM visit_buckets WHERE browser_edge+browser_firefox+browser_chrome+browser_safari+browser_samsung+browser_opera+browser_other>guests+members OR os_android+os_ios+os_windows+os_mac+os_linux+os_other>guests+members LIMIT 1').get())throw Error('Visit dimension counts exceed total');
  }
  if(db.prepare('SELECT 1 FROM posts p WHERE p.comment_count<>(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id AND c.deleted=0) LIMIT 1').get())throw Error('Materialized comment count mismatch');
  const hasLegacyAttachments=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_attachment_intake'").get();
  const hasComplete=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_complete_objects'").get();
  const hasLiveRelease=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_live_releases'").get();
  const unreleased=(source)=>hasLiveRelease?"NOT EXISTS(SELECT 1 FROM legacy_live_releases lr WHERE lr.source="+source+")":"1";
  const hasServiceFiles=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_file_edits'").get();
  const hasMoves=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_live_post_moves'").get();
  const hasReturns=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_live_post_returns'").get();
  const hasPrivacy=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_post_privacy'").get();
  if(hasPrivacy&&db.prepare("SELECT 1 FROM legacy_service_post_privacy v JOIN posts p ON p.id=v.post_id WHERE v.secret<>p.secret OR NOT EXISTS(SELECT 1 FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.kind='post' AND r.target_id=p.id AND r.post_id=p.id) LIMIT 1").get())throw Error('Released legacy privacy receipt mismatch');
  const hasBulkMoves=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_bulk_post_moves'").get();
  if(hasBulkMoves&&db.prepare("SELECT 1 FROM legacy_bulk_post_moves h JOIN posts p ON p.id=h.post_id JOIN legacy_import_batches x ON x.source=h.source JOIN boards b ON b.id=h.origin_board_id WHERE x.group_id<>b.group_id OR x.complete_archive<>1 OR NOT EXISTS(SELECT 1 FROM legacy_complete_records r WHERE r.kind='post' AND r.target_id=p.id AND r.post_id=p.id AND r.source=h.source) OR NOT EXISTS(SELECT 1 FROM legacy_service_board_policies bp WHERE bp.source=h.source AND bp.board_id=b.id) OR (NOT EXISTS(SELECT 1 FROM legacy_bulk_post_moves n WHERE n.post_id=h.post_id AND n.previous_revision>h.previous_revision) AND (p.board_id<>h.to_board_id OR p.bulk_revision<=h.previous_revision)) LIMIT 1").get())throw Error('Bulk legacy relocation receipt mismatch');
  if(hasReturns&&db.prepare("SELECT 1 FROM legacy_live_post_returns r JOIN legacy_live_post_moves m ON m.post_id=r.post_id JOIN posts p ON p.id=r.post_id WHERE (p.board_id<>m.source_board_id AND "+(hasBulkMoves?"NOT EXISTS(SELECT 1 FROM legacy_bulk_post_moves h WHERE h.post_id=p.id AND h.previous_revision>r.previous_revision)":"1")+") OR p.bulk_revision<=r.previous_revision LIMIT 1").get())throw Error('Released legacy return receipt mismatch');
  const originBoard=(alias)=>hasMoves?"COALESCE((SELECT m.source_board_id FROM legacy_live_post_moves m WHERE m.post_id="+alias+".id),"+(hasBulkMoves?"(SELECT h.origin_board_id FROM legacy_bulk_post_moves h WHERE h.post_id="+alias+".id ORDER BY h.previous_revision DESC LIMIT 1),":"")+alias+".board_id)":alias+".board_id";
  if(hasMoves&&db.prepare("SELECT 1 FROM legacy_live_post_moves m JOIN posts p ON p.id=m.post_id JOIN legacy_import_batches x ON x.source=m.source JOIN boards b ON b.id=m.source_board_id WHERE x.group_id<>b.group_id OR x.complete_archive<>1 OR NOT EXISTS(SELECT 1 FROM legacy_complete_records r WHERE r.source=m.source AND r.kind='post' AND r.target_id=p.id AND r.post_id=p.id) OR NOT EXISTS(SELECT 1 FROM legacy_service_board_policies bp WHERE bp.source=m.source AND bp.board_id=b.id) LIMIT 1").get())throw Error('Released legacy relocation receipt mismatch');
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='post_drafts'").get()){
   const drafts=db.prepare("SELECT used_bytes,(SELECT COALESCE(SUM(length(CAST(payload AS BLOB))+512),0) FROM post_drafts) AS expected FROM draft_storage WHERE id=1").get();
   if(!drafts||drafts.used_bytes!==drafts.expected)throw Error('Draft reservation mismatch');
  }
  const hasClaims=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_content_claims'").get();
  const immutableService=(source)=>hasClaims?unreleased(source):'1';
  const hasCompose=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='compose_uploads'").get();
  if(hasCompose&&(db.prepare("SELECT 1 FROM compose_uploads WHERE state='moving' LIMIT 1").get()||db.prepare("SELECT 1 FROM posts WHERE compose_files IS NOT NULL LIMIT 1").get()))throw Error('Incomplete compose transfer');
  const q=db.prepare('SELECT used_bytes,(SELECT COALESCE(SUM(bytes),0) FROM attachments)'+(hasLegacyAttachments?' +(SELECT COALESCE(SUM(bytes),0) FROM legacy_attachment_intake)':'')+(hasComplete?' +(SELECT COALESCE(SUM(bytes),0) FROM legacy_complete_objects)':'')+(hasCompose?' +(SELECT COALESCE(SUM(bytes),0) FROM compose_uploads)':'')+' AS expected FROM storage_quota WHERE id=1').get();
  if(!q||q.used_bytes!==q.expected)throw Error('Attachment reservation mismatch');
  if(hasLegacyAttachments){
   const invalid=db.prepare("SELECT 1 FROM legacy_attachment_intake a LEFT JOIN legacy_import_batches x ON x.source=a.source LEFT JOIN legacy_import_items pi ON pi.source=a.source AND pi.kind='post' AND pi.external_id=a.source_post LEFT JOIN posts p ON p.id=a.post_id LEFT JOIN boards b ON b.id="+originBoard('p')+" LEFT JOIN board_groups g ON g.id=b.group_id LEFT JOIN legacy_import_items bi ON bi.source=a.source AND bi.kind='board' AND bi.external_id=a.source_board WHERE pi.target_id IS NOT a.post_id OR bi.target_id IS NOT b.id OR x.group_id IS NOT g.id OR ("+immutableService('a.source')+" AND p.deleted<>0) OR (p.secret<>0 AND ("+unreleased('a.source')+")) OR ("+unreleased('a.source')+" AND (b.enabled<>0 OR b.list_level<>10 OR b.read_level<>10 OR b.download_level<>10 OR b.upload_count<>0 OR g.members_only<>1 OR EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id))) LIMIT 1").get();
   const boundImages=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_image_bindings'").get();
   if(invalid||db.prepare("SELECT 1 FROM legacy_attachment_intake a WHERE "+(hasServiceFiles?unreleased('a.source')+" AND ":"")+"EXISTS(SELECT 1 FROM attachments f WHERE f.post_id=a.post_id"+(boundImages?" AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l JOIN legacy_service_image_renderings r ON r.post_id=l.post_id WHERE l.attachment_id=f.id AND l.source=a.source AND f.state='active')":"")+") LIMIT 1").get()||db.prepare("SELECT 1 FROM legacy_attachment_intake GROUP BY post_id HAVING COUNT(*)>10 LIMIT 1").get()||db.prepare("SELECT 1 FROM legacy_attachment_intake GROUP BY source HAVING COUNT(*)>20000 OR COUNT(DISTINCT manifest_sha256)>1 LIMIT 1").get())throw Error('Private legacy attachment invariant failed');
  }
  const ledger=db.prepare('SELECT 1 FROM users u WHERE u.point_balance<>COALESCE((SELECT SUM(delta) FROM point_ledger l WHERE l.user_id=u.id),0) LIMIT 1').get();
  if(ledger)throw Error('Point ledger balance mismatch');
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='content_reports'").get()){
   const report=db.prepare("SELECT open_count,total_count,(SELECT COUNT(*) FROM content_reports WHERE state='open') AS expected_open,(SELECT COUNT(*) FROM content_reports) AS expected_total FROM report_quota WHERE id=1").get();
   if(!report||report.open_count!==report.expected_open||report.total_count!==report.expected_total)throw Error('Report quota mismatch');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='post_bulk_jobs'").get()){
   const bulk=db.prepare('SELECT job_count,(SELECT COUNT(*) FROM post_bulk_jobs) AS expected FROM post_bulk_quota WHERE id=1').get();
   if(!bulk||bulk.job_count!==bulk.expected)throw Error('Bulk job quota mismatch');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='inquiry_quota'").get()){
   const r=db.prepare('SELECT total_count,(SELECT COUNT(*) FROM inquiries) AS expected FROM inquiry_quota WHERE id=1').get();
   if(!r||r.total_count!==r.expected)throw Error('Inquiry quota mismatch');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='group_members'").get()){
   if(db.prepare("SELECT 1 FROM group_members m JOIN users u ON u.id=m.user_id WHERE u.active<>1 OR u.role<>'member' LIMIT 1").get()||db.prepare('SELECT 1 FROM group_members GROUP BY group_id HAVING COUNT(*)>500 LIMIT 1').get()||db.prepare('SELECT COUNT(*) AS n FROM group_members').get().n>10000)throw Error('Group member grant invariant failed');
   if(db.prepare("SELECT 1 FROM staff_menu_grants m JOIN users u ON u.id=m.user_id WHERE u.active<>1 OR u.role<>'member' LIMIT 1").get()||db.prepare('SELECT COUNT(*) AS n FROM staff_menu_grants').get().n>500)throw Error('Staff menu grant invariant failed');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='staff_item_grants'").get()){
   if(db.prepare("SELECT 1 FROM staff_item_grants g JOIN users u ON u.id=g.user_id WHERE u.active<>1 OR u.role<>'member' OR (g.kind='faq' AND NOT EXISTS(SELECT 1 FROM site_content f WHERE f.id=g.item_id AND f.kind='faq')) OR (g.kind='poll' AND NOT EXISTS(SELECT 1 FROM polls p WHERE p.id=g.item_id)) LIMIT 1").get()||db.prepare('SELECT COUNT(*) AS n FROM staff_item_grants').get().n>500)throw Error('Staff item grant invariant failed');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='thumbnail_quota'").get()){
   const r=db.prepare('SELECT thumbnail_count,(SELECT COUNT(*) FROM attachment_thumbnails) AS expected FROM thumbnail_quota WHERE id=1').get();
   if(!r||r.thumbnail_count!==r.expected)throw Error('Thumbnail quota mismatch');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='point_expiry_lots'").get()){
   if(db.prepare('SELECT 1 FROM point_expiry_lots l JOIN users u ON u.id=l.user_id GROUP BY l.user_id HAVING SUM(l.remaining)>u.point_balance OR COUNT(*)>400 OR MIN(l.remaining)<=0 LIMIT 1').get())throw Error('Point expiry lot balance mismatch');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='profile_photo_quota'").get()){
   const r=db.prepare('SELECT photo_count,(SELECT COUNT(*) FROM profile_photos) AS expected FROM profile_photo_quota WHERE id=1').get();
   if(!r||r.photo_count!==r.expected)throw Error('Profile photo quota mismatch');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='polls'").get()){
   if(db.prepare("SELECT 1 FROM polls p WHERE p.vote_count<>(SELECT COUNT(*) FROM poll_votes v WHERE v.poll_id=p.id) OR EXISTS(SELECT 1 FROM json_each(p.choice_counts) c WHERE c.type<>'integer' OR c.value<>(SELECT COUNT(*) FROM poll_votes v WHERE v.poll_id=p.id AND v.choice=c.key)) LIMIT 1").get())throw Error('Poll vote totals mismatch');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mail_usage'").get()){
   if(!db.prepare('SELECT 1 FROM mail_usage WHERE id=1 AND day_attempts<=month_attempts AND day_attempts BETWEEN 0 AND 100 AND month_attempts BETWEEN 0 AND 1000').get())throw Error('Mail budget mismatch');
   if(db.prepare("SELECT 1 FROM mail_subscriptions s JOIN users u ON u.id=s.user_id WHERE u.role<>'member' OR u.active<>1 OR u.withdrawn_at IS NOT NULL OR u.email_verified_at IS NULL LIMIT 1").get()||db.prepare('SELECT COUNT(*) AS n FROM mail_subscriptions').get().n>5000)throw Error('Mail subscription invariant failed');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='staff_board_presentation_grants'").get()){
   if(db.prepare('SELECT COUNT(*) AS n FROM staff_board_presentation_grants').get().n>500||db.prepare("SELECT 1 FROM staff_board_presentation_grants s JOIN users u ON u.id=s.user_id JOIN boards b ON b.id=s.board_id JOIN board_groups g ON g.id=b.group_id WHERE u.active<>1 OR u.role<>'member' OR u.withdrawn_at IS NOT NULL OR b.enabled<>1 OR b.list_level<>0 OR b.read_level<>0 OR b.read_cost<>0 OR b.download_cost<>0 OR b.secret_mode=2 OR g.members_only<>0 LIMIT 1").get())throw Error('Board display grant invariant failed');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mail_announcement_plans'").get()){
   if(db.prepare('SELECT COUNT(*) AS n FROM mail_announcement_plans').get().n>100||db.prepare("WITH actions AS MATERIALIZED(SELECT action,target,actor_id FROM audit_log WHERE action IN('mail.plan.create','mail.plan.edit','mail.plan.review','mail.plan.reopen','mail.plan.cancel')) SELECT 1 FROM mail_announcement_plans p WHERE (p.status='reviewed' AND p.reviewed_at IS NULL) OR NOT EXISTS(SELECT 1 FROM actions a WHERE a.action='mail.plan.create' AND a.target=CAST(p.id AS TEXT)||':0' AND a.actor_id=p.created_by) OR NOT EXISTS(SELECT 1 FROM actions a WHERE a.target=CAST(p.id AS TEXT)||':'||CAST(p.revision AS TEXT) AND a.actor_id=p.last_actor_id) LIMIT 1").get())throw Error('Mail announcement plan invariant failed');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='mail_announcement_deliveries'").get()){
   if(db.prepare("SELECT 1 FROM mail_subscriptions s LEFT JOIN mail_consent_generations g ON g.user_id=s.user_id WHERE g.user_id IS NULL LIMIT 1").get())throw Error('Mail consent generation missing');
   if(db.prepare("SELECT 1 FROM mail_announcement_deliveries d JOIN mail_announcement_plans p ON p.id=d.plan_id WHERE p.status='draft' OR d.plan_revision>p.revision OR (p.status='reviewed' AND d.plan_revision<>p.revision) OR d.finished_at IS NULL AND d.state<>'reserved' OR d.finished_at IS NOT NULL AND d.state='reserved' LIMIT 1").get()||db.prepare("SELECT plan_id FROM mail_announcement_deliveries GROUP BY plan_id HAVING COUNT(*)>5000 LIMIT 1").get())throw Error('Mail announcement delivery invariant failed');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='social_accounts'").get()){
   const adminGoogle=!!db.prepare("SELECT 1 FROM pragma_table_info('social_accounts') WHERE name='admin_email_hash'").get();
   const roleGate=adminGoogle?"((a.admin_email_hash IS NULL AND (u.role<>'member' OR u.email_verified_at IS NULL)) OR (a.admin_email_hash IS NOT NULL AND u.role<>'admin'))":"(u.role<>'member' OR u.email_verified_at IS NULL)";
   if(db.prepare("SELECT 1 FROM social_accounts a JOIN users u ON u.id=a.user_id WHERE u.active<>1 OR u.withdrawn_at IS NOT NULL OR "+roleGate+" LIMIT 1").get()||db.prepare('SELECT COUNT(*) AS n FROM social_accounts').get().n>5000||db.prepare('SELECT COUNT(*) AS n FROM social_pending').get().n>1000)throw Error('Social account invariant failed');
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_import_batches'").get()){
   if(db.prepare("SELECT 1 FROM legacy_import_batches b WHERE b.board_count<>(SELECT COUNT(*) FROM legacy_import_items i WHERE i.source=b.source AND i.kind='board') OR b.post_count<>(SELECT COUNT(*) FROM legacy_import_items i WHERE i.source=b.source AND i.kind='post') OR b.comment_count<>(SELECT COUNT(*) FROM legacy_import_items i WHERE i.source=b.source AND i.kind='comment') LIMIT 1").get())throw Error('Legacy import provenance mismatch');
   if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_archived_members'").get()){
    for(const batch of db.prepare('SELECT x.source,x.group_id,x.archived_members,s.identity_digest FROM legacy_import_batches x LEFT JOIN legacy_review_service_stages s ON s.source=x.source').all()){
     const roster=db.prepare('SELECT m.*,u.username,u.email,u.display_name,u.password_hash,u.role,u.level,u.active,u.created_at,u.withdrawn_at,u.email_verified_at,u.point_balance,u.profile_public,u.receive_messages,u.receive_notifications,u.recovery_blocked FROM legacy_archived_members m JOIN users u ON u.id=m.user_id WHERE m.source=? ORDER BY m.source_no LIMIT 5001').all(batch.source);
     if(roster.length!==batch.archived_members)throw Error('Archived member count mismatch');
     if(!roster.length)continue;
     if(archiveMemberDigest(batch.source,roster)!==batch.identity_digest)throw Error('Archived member provenance mismatch');
     for(const row of roster){
      const expected=archiveMemberIdentity(batch.source,row);
      if(row.username!==expected.username||row.email!==expected.email||row.display_name!==expected.display_name||row.created_at!==expected.created_at||row.password_hash!=='!legacy-archive-locked'||row.role!=='member'||row.level!==1||row.active!==0||row.withdrawn_at!==null||row.email_verified_at!==null||row.point_balance!==0||row.profile_public!==0||row.receive_messages!==0||row.receive_notifications!==0||row.recovery_blocked!==0)throw Error('Archived account lock mismatch');
     }
     if(db.prepare("SELECT 1 FROM sessions s JOIN legacy_archived_members m ON m.user_id=s.user_id WHERE m.source=? LIMIT 1").get(batch.source))throw Error('Archived account session exists');
     if((!hasClaims||!db.prepare('SELECT 1 FROM legacy_live_releases WHERE source=?').get(batch.source))&&db.prepare("SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id WHERE b.group_id=? AND ("+unreleased("(SELECT source FROM legacy_import_batches WHERE group_id=b.group_id)")+" OR EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.kind='post' AND i.target_id=p.id AND i.source=(SELECT source FROM legacy_import_batches WHERE group_id=b.group_id))) AND NOT EXISTS(SELECT 1 FROM legacy_archived_members m WHERE m.source=? AND m.user_id=p.author_id) UNION ALL SELECT 1 FROM comments c JOIN posts p ON p.id=c.post_id JOIN boards b ON b.id=p.board_id WHERE b.group_id=? AND ("+unreleased("(SELECT source FROM legacy_import_batches WHERE group_id=b.group_id)")+" OR EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.kind='comment' AND i.target_id=c.id AND i.source=(SELECT source FROM legacy_import_batches WHERE group_id=b.group_id))) AND NOT EXISTS(SELECT 1 FROM legacy_archived_members m WHERE m.source=? AND m.user_id=c.author_id) LIMIT 1").get(batch.group_id,batch.source,batch.group_id,batch.source))throw Error('Archived author provenance mismatch');
     if(db.prepare("SELECT 1 FROM posts p JOIN boards b ON b.id="+originBoard('p')+" JOIN legacy_archived_members m ON m.user_id=p.author_id WHERE m.source=? AND b.group_id<>? UNION ALL SELECT 1 FROM comments c JOIN posts p ON p.id=c.post_id JOIN boards b ON b.id="+originBoard('p')+" JOIN legacy_archived_members m ON m.user_id=c.author_id WHERE m.source=? AND b.group_id<>? LIMIT 1").get(batch.source,batch.group_id,batch.source,batch.group_id))throw Error('Archived author outside archive');
    }
   }
   if(db.prepare("SELECT 1 FROM pragma_table_info('legacy_import_batches') WHERE name='reviewed_deep_comments'").get()){
    const deepBatches=db.prepare('SELECT source FROM legacy_import_batches WHERE reviewed_deep_comments=1').all();
    for(const {source} of deepBatches){
     if(!db.prepare('SELECT 1 FROM legacy_review_service_stages WHERE source=?').get(source))throw Error('Unsealed legacy deep comment batch');
     const rows=db.prepare("SELECT c.id,c.post_id,c.parent_id,c.created_at FROM legacy_import_items i JOIN comments c ON c.id=i.target_id WHERE i.source=? AND i.kind='comment' LIMIT 15001").all(source);
     const byId=new Map(rows.map(r=>[r.id,r]));
     const n=db.prepare('SELECT comment_count FROM legacy_import_batches WHERE source=?').get(source).comment_count;
     if(rows.length!==n||rows.length>15000)throw Error('Legacy deep comment count mismatch');
     let hasDeep=false;
     for(const row of rows){
      let node=row,depth=0;const visited=new Set([node.id]);
      while(node.parent_id!==null){
       const parent=byId.get(node.parent_id);
       if(!parent||visited.has(parent.id)||parent.post_id!==row.post_id||parent.created_at>node.created_at||++depth>10)throw Error('Legacy deep comment relation mismatch');
       visited.add(parent.id);node=parent;
      }
      if(depth>1)hasDeep=true;
     }
     if(!hasDeep)throw Error('Legacy deep comment flag mismatch');
    }
   }
  }
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_review_batches'").get()){
   const badCounts=db.prepare("SELECT 1 FROM legacy_review_batches x WHERE x.board_count<>(SELECT COUNT(*) FROM legacy_review_boards WHERE source=x.source) OR x.member_count<>(SELECT COUNT(*) FROM legacy_review_members WHERE source=x.source) OR x.post_count<>(SELECT COUNT(*) FROM legacy_review_posts WHERE source=x.source) OR x.comment_count<>(SELECT COUNT(*) FROM legacy_review_comments WHERE source=x.source) OR x.attachment_count<>(SELECT COUNT(*) FROM legacy_review_files WHERE source=x.source) OR x.image_count<>(SELECT COUNT(*) FROM legacy_review_images WHERE source=x.source) LIMIT 1").get();
   const badHold=db.prepare("SELECT 1 FROM legacy_review_boards r JOIN legacy_review_batches x ON x.source=r.source JOIN boards b ON b.id=r.board_id JOIN board_groups g ON g.id=b.group_id WHERE g.id<>x.group_id OR g.members_only<>1 OR b.enabled<>0 OR b.list_level<>10 OR b.read_level<>10 OR b.write_level<>10 OR b.comment_level<>10 OR b.download_level<>10 OR b.upload_count<>0 OR b.search_enabled<>0 OR EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id) OR EXISTS(SELECT 1 FROM posts WHERE board_id=b.id) LIMIT 1").get();
   const badParent=db.prepare("SELECT 1 FROM legacy_review_comments c LEFT JOIN legacy_review_comments p ON p.id=c.parent_id WHERE (c.depth=0 AND c.parent_id IS NOT NULL) OR (c.depth>0 AND (p.id IS NULL OR p.source<>c.source OR p.post_id<>c.post_id OR p.depth<>c.depth-1)) LIMIT 1").get();
   const badFile=db.prepare("SELECT 1 FROM legacy_review_files f WHERE NOT EXISTS(SELECT 1 FROM legacy_review_posts p WHERE p.source=f.source AND p.id=f.post_id AND p.external_id=f.source_write) AND NOT EXISTS(SELECT 1 FROM legacy_review_comments c WHERE c.source=f.source AND c.post_id=f.post_id AND c.external_id=f.source_write) LIMIT 1").get();
   if(badCounts||badHold||badParent||badFile||db.prepare('SELECT 1 FROM legacy_review_batches r JOIN legacy_import_batches x ON x.source=r.source LIMIT 1').get()||db.prepare('SELECT COUNT(*) AS n FROM legacy_review_batches').get().n>5)throw Error('Private legacy content invariant failed');
   for(const table of ['legacy_review_posts','legacy_review_comments'])for(const r of db.prepare('SELECT source_body,source_body_sha256 FROM '+table).iterate())if(createHash('sha256').update(r.source_body).digest('hex')!==r.source_body_sha256)throw Error('Private legacy body hash mismatch');
   if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_review_admin_links'").get()){
    const badMember=db.prepare("SELECT 1 FROM legacy_review_identity_links l JOIN users u ON u.id=l.user_id JOIN legacy_review_members m ON m.source=l.source AND m.source_id=l.source_id WHERE u.active<>1 OR u.role<>'member' OR u.withdrawn_at IS NOT NULL OR u.email_verified_at IS NULL OR m.state<>'identity_verification_required' LIMIT 1").get();
    const badAdmin=db.prepare("SELECT 1 FROM legacy_review_admin_links l JOIN users u ON u.id=l.user_id JOIN legacy_review_members m ON m.source=l.source AND m.source_id=l.source_id WHERE u.active<>1 OR u.role<>'admin' OR u.withdrawn_at IS NOT NULL OR m.state<>'manual_review' OR json_extract(m.profile_json,'$.source_level') IS NOT 10 OR json_array_length(m.profile_json,'$.reasons') IS NOT 1 OR json_extract(m.profile_json,'$.reasons[0]') IS NOT 'source_privileged' LIMIT 1").get();
    const collision=db.prepare("SELECT 1 FROM legacy_review_identity_links m JOIN legacy_review_admin_links a ON a.source=m.source AND (a.source_id=m.source_id OR a.user_id=m.user_id) LIMIT 1").get();
    if(badMember||badAdmin||collision)throw Error('Private legacy identity invariant failed');
    const badService=db.prepare("SELECT 1 FROM legacy_review_service_stages s JOIN legacy_import_batches x ON x.source=s.source LEFT JOIN board_groups g ON g.id=x.group_id WHERE g.id IS NULL OR x.board_count>s.source_boards OR x.post_count>s.source_posts OR x.comment_count>s.source_comments OR ("+unreleased('s.source')+" AND (g.members_only<>1 OR x.board_count<>(SELECT COUNT(*) FROM boards WHERE group_id=g.id) OR EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id) OR EXISTS(SELECT 1 FROM boards b WHERE b.group_id=g.id AND (b.enabled<>0 OR b.list_level<>10 OR b.read_level<>10 OR b.write_level<>10 OR b.comment_level<>10 OR b.download_level<>10 OR b.upload_count<>0 OR b.search_enabled<>0)))) LIMIT 1").get();
    if(badService)throw Error('Reviewed service stage invariant failed');
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_board_policies'").get()){
     for(const s of db.prepare('SELECT s.source,s.board_policy_sha256,x.board_count FROM legacy_review_service_stages s JOIN legacy_import_batches x ON x.source=s.source').iterate()){
      const rows=db.prepare('SELECT p.*,b.slug,b.name FROM legacy_service_board_policies p JOIN boards b ON b.id=p.board_id WHERE p.source=? ORDER BY p.source_board LIMIT 21').all(s.source);
      if(s.board_policy_sha256===null?rows.length!==0:rows.length!==s.board_count||boardPolicyDigest(rows)!==s.board_policy_sha256)throw Error('Reviewed service board policy receipt mismatch');
      for(const row of rows){
       validateBoardPolicyRow(row);
       if(!db.prepare("SELECT 1 FROM legacy_import_items WHERE source=? AND kind='board' AND external_id=? AND target_id=?").get(s.source,row.source_board,row.board_id))throw Error('Reviewed service board policy target mismatch');
       if(row.visibility==='member-only'&&db.prepare('SELECT 1 FROM legacy_service_file_requirements f JOIN posts p ON p.id=f.post_id WHERE p.board_id=? LIMIT 1').get(row.board_id))throw Error('Restricted board ordinary file requires separate review');
      }
     }
    }
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_file_requirements'").get()){
     for(const s of db.prepare('SELECT s.source,s.expected_files,s.expected_bytes,s.file_manifest_sha256,s.file_requirements_sha256,s.normalized_posts,s.presentation_approval_sha256,x.post_count FROM legacy_review_service_stages s JOIN legacy_import_batches x ON x.source=s.source').iterate()){
      if(s.normalized_posts>s.post_count||(s.normalized_posts===0)!==(s.presentation_approval_sha256===null))throw Error('Reviewed service presentation receipt mismatch');
      const files=db.prepare('SELECT * FROM legacy_service_file_requirements WHERE source=? ORDER BY source_post,source_slot LIMIT 101').all(s.source);
      if(files.length!==s.expected_files||files.reduce((n,r)=>n+r.bytes,0)!==s.expected_bytes||files.some(f=>f.manifest_sha256!==s.file_manifest_sha256)||(files.length?fileRequirementDigest(files)!==s.file_requirements_sha256:s.file_manifest_sha256!==null||s.file_requirements_sha256!==null))throw Error('Reviewed service file requirement mismatch');
     }
     const badRequirement=db.prepare("SELECT 1 FROM legacy_service_file_requirements f JOIN posts p ON p.id=f.post_id JOIN boards b ON b.id="+originBoard('p')+" JOIN legacy_import_batches x ON x.source=f.source WHERE x.group_id IS NOT b.group_id OR ("+immutableService('f.source')+" AND p.deleted<>0) OR (p.secret<>0 AND ("+unreleased('f.source')+")) OR NOT EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=f.source AND i.kind='post' AND i.external_id=f.source_post AND i.target_id=f.post_id) OR NOT EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=f.source AND i.kind='board' AND i.external_id=f.source_board AND i.target_id=b.id) LIMIT 1").get();
     const badIntake=db.prepare("SELECT 1 FROM legacy_attachment_intake a JOIN legacy_review_service_stages s ON s.source=a.source WHERE NOT EXISTS(SELECT 1 FROM legacy_service_file_requirements f WHERE f.source=a.source AND f.source_board=a.source_board AND f.source_post=a.source_post AND f.source_slot=a.source_slot AND f.post_id=a.post_id AND f.manifest_sha256=a.manifest_sha256 AND f.sha256=a.sha256 AND f.object_key=a.object_key AND f.name=a.name AND f.bytes=a.bytes) LIMIT 1").get();
     if(badRequirement||badIntake||db.prepare('SELECT 1 FROM legacy_service_file_requirements GROUP BY post_id HAVING COUNT(*)>10 LIMIT 1').get())throw Error('Reviewed service attachment invariant failed');
    }
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_image_requirements'").get()){
     const hasBindings=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_image_bindings'").get();
     for(const s of db.prepare('SELECT s.source,s.image_posts,s.expected_images,s.expected_image_bytes,s.image_manifest_sha256,s.image_requirements_sha256,x.post_count FROM legacy_review_service_stages s JOIN legacy_import_batches x ON x.source=s.source').iterate()){
      const images=db.prepare('SELECT * FROM legacy_service_image_requirements WHERE source=? ORDER BY source_post,ordinal LIMIT 2001').all(s.source);
      if(images.length!==s.expected_images||new Set(images.map(r=>r.source_post)).size!==s.image_posts||s.image_posts>s.post_count||images.reduce((n,r)=>n+r.bytes,0)!==s.expected_image_bytes||images.some(r=>r.manifest_sha256!==s.image_manifest_sha256)||(images.length?imageRequirementDigest(images)!==s.image_requirements_sha256:s.image_manifest_sha256!==null||s.image_requirements_sha256!==null))throw Error('Reviewed service image requirement mismatch');
      const groups=new Map();
      for(const r of images){if(!groups.has(r.post_id))groups.set(r.post_id,[]);groups.get(r.post_id).push(r)}
      if(hasBindings){
       const bound=db.prepare('SELECT COUNT(*) AS n FROM legacy_service_image_bindings WHERE source=?').get(s.source).n;
       const rendered=db.prepare('SELECT COUNT(*) AS n FROM legacy_service_image_renderings WHERE source=?').get(s.source).n;
       if(bound!==0&&bound!==s.expected_images||rendered!==(bound?groups.size:0))throw Error('Incomplete reviewed image batch');
      }
      for(const [postId,rows] of groups){
       const p=db.prepare("SELECT p.body,p.body_html FROM posts p JOIN legacy_import_items i ON i.target_id=p.id AND i.kind='post' AND i.source=? AND i.external_id=? JOIN legacy_import_batches x ON x.source=i.source JOIN boards b ON b.id="+originBoard('p')+" WHERE p.id=? AND (p.secret=0 OR NOT ("+unreleased('x.source')+")) AND (p.deleted=0 OR NOT ("+immutableService('x.source')+")) AND b.group_id=x.group_id").get(s.source,rows[0].source_post,postId);
       if(!p||rows.some(r=>r.source_post!==rows[0].source_post))throw Error('Reviewed service image target mismatch');
       const rendering=hasBindings?db.prepare('SELECT * FROM legacy_service_image_renderings WHERE post_id=?').get(postId):null;
       const edited=hasClaims&&db.prepare('SELECT body_changed FROM legacy_service_post_edits WHERE post_id=?').get(postId)?.body_changed===1;
       if(rendering){
        const template=legacyRich(rendering.template_html);
        if(rendering.source!==s.source||rendering.source_post!==rows[0].source_post||(!edited&&(p.body!==rendering.rendered_body||p.body_html!==rendering.rendered_html))||!template||template.html!==rendering.template_html||template.text!==rendering.template_body)throw Error('Reviewed image rendering mismatch');
        const linked=db.prepare('SELECT l.*,a.state,a.bytes,a.image_mime,a.name AS actual_name,a.object_key AS actual_key,a.post_id AS actual_post,a.uploader_id FROM legacy_service_image_bindings l LEFT JOIN attachments a ON a.id=l.attachment_id WHERE l.post_id=? ORDER BY l.ordinal').all(postId);
        if(linked.length!==rows.length||linked.some((l,i)=>{const r=rows[i],key=imageObjectIdentity(s.source,r);return l.source!==s.source||l.source_post!==r.source_post||l.ordinal!==r.ordinal||l.actor_id!==rendering.actor_id||l.state!=='active'||l.bytes!==r.bytes||l.image_mime!==r.mime||l.actual_post!==postId||l.uploader_id!==l.actor_id||l.object_key!==key.object_key||l.name!==key.name||l.actual_key!==key.object_key||l.actual_name!==key.name}))throw Error('Reviewed image attachment mismatch');
        const result=renderImageRehearsal(rendering.template_html,rows,postId,new Map(linked.map(l=>[l.ordinal,l.attachment_id])));
        if(result.html!==rendering.rendered_html||result.text!==rendering.rendered_body)throw Error('Reviewed image body mismatch');
       }else{
        if(hasBindings&&db.prepare('SELECT 1 FROM legacy_service_image_bindings WHERE post_id=?').get(postId))throw Error('Incomplete reviewed image binding');
        renderImageRehearsal(p.body_html,rows,postId,new Map(rows.map(r=>[r.ordinal,r.ordinal])));
       }
      }
     }
     if(hasBindings&&db.prepare("SELECT 1 FROM attachments a JOIN posts p ON p.id=a.post_id JOIN boards b ON b.id=p.board_id JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE ("+unreleased('x.source')+(hasServiceFiles?"":" OR EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='post' AND i.target_id=p.id)")+") AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l WHERE l.attachment_id=a.id AND l.source=x.source AND l.post_id=p.id) LIMIT 1").get())throw Error('Unexpected private service attachment');
     if(hasBindings&&db.prepare('SELECT 1 FROM legacy_service_image_renderings r WHERE NOT EXISTS(SELECT 1 FROM legacy_service_image_requirements i WHERE i.post_id=r.post_id AND i.source=r.source AND i.source_post=r.source_post) LIMIT 1').get())throw Error('Unexpected private image rendering');
    }
   }
  }
  verifyCompleteArchive(db);
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_archive_publications'").get()&&db.prepare("SELECT 1 FROM legacy_archive_publications p JOIN legacy_complete_receipts r ON r.source=p.source JOIN legacy_review_service_stages s ON s.source=p.source WHERE p.content_sha256<>r.content_sha256 OR p.media_sha256<>r.media_sha256 OR p.board_policy_sha256 IS NOT s.board_policy_sha256 LIMIT 1").get())throw Error('Archive publication receipt mismatch');
  return counts;
}
