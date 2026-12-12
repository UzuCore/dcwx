import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,mkdtempSync,writeFileSync,rmSync,existsSync,mkdirSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {reviewContent} from '../scripts/gnuboard5-content-review.mjs';
import {normalizePrivateStage,applyPrivateStage,bindReviewedMember,revokeReviewedMember,runPrivateStage} from '../scripts/legacy-private-stage.mjs';
import {verifyDatabase} from '../scripts/backup-verify.mjs';
import {applyImport} from '../scripts/legacy-import.mjs';
import {reconcileIdentities,buildMaterialization,runMaterialize,runReconcile,upgradeReview} from '../scripts/legacy-review-activate.mjs';
import {loadPackage,scopeIntakePlan,runIntake} from '../scripts/legacy-attachment-intake.mjs';
import {loadReviewedImages,imageReviewRows,convertInlineImages,renderImageRehearsal} from '../scripts/legacy-review-images.mjs';
import {runImageIntake} from '../scripts/legacy-image-intake.mjs';
import {runMigrationBundle} from '../scripts/legacy-migration-bundle.mjs';
import {loadEmptySlotProof} from '../scripts/legacy-review-files.mjs';

const hash=v=>createHash('sha256').update(v).digest('hex'),bytes=v=>Buffer.from(JSON.stringify(v)+'\n');
const schema=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort().map(f=>readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8')).join('\n');
const date='2024-01-02 09:00:00',source='g5-stage-test';
const seed="INSERT INTO users(id,username,email,display_name,password_hash,role,level,email_verified_at,created_at) VALUES(1,'admin','a@invalid.test','Admin','fixture','admin',10,1700000000,1700000000),(2,'writer','w@invalid.test','Writer','fixture','member',2,1700000000,1700000000),(3,'other','o@invalid.test','Other','fixture','member',2,NULL,1700000000); INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,2,'Keep','Existing text');";
function fixture(ready=false){
 const post=(wid,fields={})=>({wr_id:wid,wr_num:-1,wr_parent:wid,wr_is_comment:0,wr_comment:0,wr_comment_reply:'',wr_reply:'',wr_option:'html1',wr_subject:'Title',wr_content:'<p>Safe</p>',mb_id:'writer',wr_datetime:date,wr_file:0,wr_link1:'',wr_link2:'',...fields});
 const comment=(wid,parent,reply,fields={})=>post(wid,{wr_parent:parent,wr_is_comment:1,wr_comment:1,wr_comment_reply:reply,wr_option:'',wr_content:'Comment',...fields});
 const rows=[post(1,{wr_comment:3,wr_file:1,wr_option:'html1,secret',wr_content:'<p>Source <img src="/data/editor/a/one.png"><img src="/data/editor/a/missing.png"><img src="https://remote.invalid/image.png"></p>'}),comment(2,1,''),comment(3,1,'A'),comment(4,1,'AA',{wr_option:'secret',mb_id:'old_admin'})];
 if(ready)rows.push(post(5,{wr_num:-5,wr_comment:1,mb_id:'old_admin',wr_subject:'Historical notice',wr_content:'<p>Safe <b>notice</b></p>'}),comment(6,5,'',{wr_num:-5}));
 const policy={bo_list_level:1,bo_read_level:ready?1:2,bo_write_level:2,bo_comment_level:2,bo_download_level:2,bo_upload_level:2,bo_read_point:0,bo_download_point:0,bo_write_point:5,bo_comment_point:1,bo_device:'both',bo_use_cert:'',bo_use_secret:1,gr_id:'community',gr_use_access:0,gr_device:'both'};
 const sha='a'.repeat(64),fileSha='b'.repeat(64),imageHash='c'.repeat(64);
 const content={format:'cloudboard-gnuboard5-content-review-input-v1',source,snapshot_sha256:sha,timezone_offset_minutes:540,origins:['https://example.invalid'],boards:[{source_id:'free',target_slug:'patch',target_name:'Patch',row:{...policy,bo_table:'free',bo_count_write:ready?2:1,bo_count_comment:ready?4:3,bo_notice:ready?'1,5':'1'}}],groups:[{gr_id:'community',gr_use_access:0,gr_device:'both'}],writes:rows.map(row=>({source_board:'free',row})),attachments:[{source_board:'free',source_id:1,slot:0,status:'verified_local',sha256:fileSha,bytes:20000001}],member_ids:['writer','old_admin','withdrawn']};
 const review=reviewContent(content),reviewSha=hash(bytes(review));
 const member=(n,id,fields={})=>({mb_no:n,mb_id:id,mb_nick:'Name',mb_level:2,mb_point:5,mb_datetime:date,mb_leave_date:'',mb_intercept_date:'',mb_email_certify:date,...fields});
 const roster=bytes({format:'cloudboard-gnuboard5-roster-v1',source,timezone_offset_minutes:540,members:[member(1,'writer'),member(2,'old_admin',{mb_level:10}),member(3,'withdrawn',{mb_leave_date:'20250101'})],authorship:[{source_id:'writer',posts:1,comments:ready?3:2},{source_id:'old_admin',posts:ready?1:0,comments:1}]});
 const attachmentManifest=bytes({format:'cloudboard-private-attachment-package-v1',source_snapshot_sha256:sha,scope:{free:'patch'},boards:{free:{target_slug:'patch',target_name:'Patch',policy,posts:1,comments:3}},summary:{files:1,logical_bytes:20000001,unique_objects:1,unique_bytes:20000001,ordinary_upload_limit_bytes:20000000},files:[{source_board:'free',target_slug:'patch',source_id:1,source_post_id:1,source_kind:'post',slot:0,source_path:'free/file.bin',original_name:'File.bin',bytes:20000001,sha256:fileSha,blob:'objects/'+fileSha+'.blob',restricted_thread:true,above_ordinary_limit:true,target_post_id:null,target_attachment_id:null,publication:'held_private_admin_review'}],count_adjustments:[],policy:{public:false,local_only:true,remote_upload:false,d1_rows_created:false,ordinary_upload_limit_changed:false,requires_admin_review:true}});
 const attachmentSha=hash(attachmentManifest),attachmentComplete=bytes({format:'cloudboard-private-attachment-complete-v1',manifest_sha256:attachmentSha,files:1,unique_objects:1,unique_bytes:20000001,remote_uploaded:false});
 const imageManifest=bytes({format:'cloudboard-private-editor-image-package-v1',review_sha256:reviewSha,snapshot_sha256:sha,public:false,summary:{local_references:2,unique_paths:2,unresolved_external_or_other_references:1,status_counts:{copied_hash_verified:1,missing:1},verified_bytes:10,unique_objects:1,unique_bytes:10,all_local_sources_present:false,remote_uploaded:false},files:[{path:'a/one.png',references:1,status:'copied_hash_verified',bytes:10,sha256:imageHash,signature:'png',blob:'objects/'+imageHash+'.blob'},{path:'a/missing.png',references:1,status:'missing'}],note:'synthetic'});
 const imageSha=hash(imageManifest),imageComplete=bytes({manifest_sha256:imageSha,local_package_verified:true,all_local_sources_present:false});
 return {content,roster,attachmentManifest,attachmentComplete,imageManifest,imageComplete,reviewSha,rosterSha:hash(roster),attachmentSha,imageSha}
}
function dbFixture(){const db=new DatabaseSync(':memory:');db.exec(schema+'\n'+seed);return db}
test('full stage binds source content, roster and both package manifests by exact digest and references',()=>{
 const raw=fixture(),p=normalizePrivateStage(raw);
 assert.equal(p.posts.length,1);assert.equal(p.comments.length,3);assert.equal(p.members.length,3);assert.equal(p.files.length,1);assert.equal(p.images.length,3);
 assert.equal(p.posts[0].source_body,raw.content.writes[0].row.wr_content);assert.equal(p.files[0].bytes,20000001);assert.deepEqual(p.images.map(i=>i.status),['copied_hash_verified','missing','unresolved_image']);
 assert.throws(()=>normalizePrivateStage({...raw,reviewSha:'f'.repeat(64)}),/content_review_hash_mismatch/);
 assert.throws(()=>normalizePrivateStage({...raw,rosterSha:'f'.repeat(64)}),/reviewed_input_hash_mismatch/);
 const r=JSON.parse(raw.roster);r.authorship[0].comments=1;const b=bytes(r);
 assert.throws(()=>normalizePrivateStage({...raw,roster:b,rosterSha:hash(b)}),/author_count_mismatch/);
 assert.throws(()=>normalizePrivateStage({...raw,imageComplete:bytes({manifest_sha256:'f'.repeat(64),local_package_verified:true,all_local_sources_present:false})}),/image_completion_mismatch/);
 assert.throws(()=>normalizePrivateStage({...raw,attachmentSha:'f'.repeat(64)}),/reviewed_input_hash_mismatch/);
});
test('actual target schema holds boards, source bodies, deep replies, private files and image references without live posts/accounts',t=>{
 const p=normalizePrivateStage(fixture()),db=dbFixture();t.after(()=>db.close());
 const before=verifyDatabase(db),q=db.prepare('SELECT used_bytes FROM storage_quota').get().used_bytes;
 const result=applyPrivateStage(db,p,1);
 assert.equal(result.posts,1);assert.equal(result.comments,3);assert.equal(result.public_posts,0);assert.equal(result.active_accounts_created,0);
 const after=verifyDatabase(db);assert.equal(after.posts,before.posts);assert.equal(after.users,before.users);assert.equal(after.boards,before.boards+1);
 assert.equal(db.prepare('SELECT used_bytes FROM storage_quota').get().used_bytes,q);
 const b=db.prepare("SELECT b.* FROM boards b JOIN legacy_review_boards r ON r.board_id=b.id WHERE r.source=?").get(source);
 assert.equal(b.enabled,0);assert.equal(b.slug,'patch');assert.equal(b.read_level,10);assert.equal(b.upload_count,0);
 const rows=db.prepare('SELECT c.external_id,p.external_id AS parent,c.depth,c.secret FROM legacy_review_comments c LEFT JOIN legacy_review_comments p ON p.id=c.parent_id ORDER BY c.depth').all();
 assert.deepEqual(rows.map(r=>({...r})),[{external_id:'free-2',parent:null,depth:0,secret:0},{external_id:'free-3',parent:'free-2',depth:1,secret:0},{external_id:'free-4',parent:'free-3',depth:2,secret:1}]);
 assert.equal(db.prepare('SELECT source_body FROM legacy_review_posts').get().source_body,p.posts[0].source_body);
 assert.equal(db.prepare('SELECT source_author FROM legacy_review_comments WHERE depth=2').get().source_author,'old_admin');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legacy_review_identity_links').get().n,0);
 assert.equal(applyPrivateStage(db,p,1).status,'already_staged');
 assert.throws(()=>applyPrivateStage(db,{...p,digest:'f'.repeat(64)},1),/review_batch_conflict/);
 assert.throws(()=>db.prepare('UPDATE boards SET enabled=1 WHERE id=?').run(b.id),/legacy_review_private_hold/);
 assert.throws(()=>db.prepare('UPDATE board_groups SET members_only=0 WHERE id=?').run(b.group_id),/legacy_review_private_hold/);
 assert.throws(()=>db.prepare('INSERT INTO group_members VALUES(?,2)').run(b.group_id),/legacy_review_private_hold/);
 assert.throws(()=>db.prepare("INSERT INTO posts(board_id,author_id,title,body) VALUES(?,1,'New','No')").run(b.id),/legacy_review_private_hold/);
 assert.throws(()=>db.exec('DELETE FROM legacy_review_posts'),/legacy_review_private_hold/);
 assert.equal(db.prepare('SELECT body FROM posts WHERE id=1').get().body,'Existing text');
});
test('administrator identity evidence link is explicit, one-to-one, revocable and grants no accounts or privileges',t=>{
 const db=dbFixture();t.after(()=>db.close());applyPrivateStage(db,normalizePrivateStage(fixture()),1);
 const a={source,sourceId:'writer',userId:2,actor:1,evidenceSha:'a'.repeat(64),confirm:'verified-identity-reviewed'};
 assert.throws(()=>bindReviewedMember(db,{...a,actor:2}),/identity_confirmation_required/);
 assert.throws(()=>bindReviewedMember(db,{...a,userId:3}),/legacy_review_identity_denied/);
 assert.throws(()=>bindReviewedMember(db,{...a,sourceId:'old_admin'}),/legacy_review_identity_denied/);
 assert.throws(()=>bindReviewedMember(db,{...a,sourceId:'withdrawn'}),/legacy_review_identity_denied/);
 const before=db.prepare('SELECT * FROM users ORDER BY id').all();
 assert.equal(bindReviewedMember(db,a),true);assert.equal(bindReviewedMember(db,a),false);
 assert.throws(()=>bindReviewedMember(db,{...a,evidenceSha:'b'.repeat(64)}),/identity_link_conflict/);
 assert.deepEqual(db.prepare('SELECT * FROM users ORDER BY id').all(),before);
 assert.equal(revokeReviewedMember(db,{source,sourceId:'writer',actor:1,confirm:'revoke-reviewed-identity'}),true);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legacy_review_identity_links').get().n,0);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'legacy.review.identity.%'").get().n,2);
});
test('failed full stage rolls back all new rows and leaves existing data unchanged',t=>{
 const db=dbFixture();t.after(()=>db.close());const p=normalizePrivateStage(fixture()),before=verifyDatabase(db);
 assert.throws(()=>applyPrivateStage(db,p,2),/active_admin_required/);
 assert.throws(()=>applyPrivateStage(db,{...p,comments:p.comments.map(c=>c.depth===2?{...c,parent_id:'missing'}:c)},1),/comment_parent_mapping/);
 assert.deepEqual(verifyDatabase(db),before);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legacy_review_batches').get().n,0);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM boards WHERE slug='patch'").get().n,0);
});
test('explicit batch reconciliation, including historical admin, is atomic and invalidates stale identities',t=>{
 const db=dbFixture();t.after(()=>db.close());const p=normalizePrivateStage(fixture(true));applyPrivateStage(db,p,1);
 const op=(source_id,user_id,kind='member',action='link')=>({action,source_id,user_id,kind,evidence_sha256:'a'.repeat(64)});
 const input=operations=>({format:'cloudboard-reviewed-identities-v1',source,review_digest:p.digest,operations});
 assert.throws(()=>reconcileIdentities(db,input([op('writer',2),op('withdrawn',3)]),1));
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legacy_review_identity_links').get().n,0);
 assert.throws(()=>reconcileIdentities(db,input([op('old_admin',2,'admin')]),1),/legacy_review_admin_denied/);
 assert.throws(()=>reconcileIdentities(db,input([op('writer',2)]),2),/active_admin_required/);
 assert.throws(()=>reconcileIdentities(db,input([op('writer',2),op('writer',3)]),1),/identity_operation_duplicate/);
 const approved=input([op('writer',2),op('old_admin',1,'admin')]);
 assert.equal(reconcileIdentities(db,approved,1).added,2);
 assert.equal(reconcileIdentities(db,approved,1).unchanged,2);
 assert.equal(reconcileIdentities(db,input([op('writer',2,'member','revoke')]),1).removed,1);
 reconcileIdentities(db,input([op('writer',2)]),1);
 db.prepare("UPDATE users SET password_hash='changed-fixture' WHERE id=2").run();
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legacy_review_identity_links').get().n,0);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legacy_review_admin_links').get().n,1);
 db.prepare("UPDATE users SET password_hash='changed-admin-fixture' WHERE id=1").run();
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legacy_review_admin_links').get().n,0);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='legacy.review.identity.invalidate'").get().n,2);
 verifyDatabase(db);
});
test('reviewed compatible thread materializes into normal held service rows without changing original author ownership',t=>{
 const db=dbFixture(),target=dbFixture();t.after(()=>{db.close();target.close()});
 const p=normalizePrivateStage(fixture(true));applyPrivateStage(db,p,1);
 const preview=buildMaterialization(db,source,p.digest,540);
 assert.equal(preview.summary.content_compatible_posts,1);assert.equal(preview.summary.content_compatible_comments,1);assert.equal(preview.summary.ready_posts,0);assert.equal(preview.summary.identity_held_posts,1);
 reconcileIdentities(db,{format:'cloudboard-reviewed-identities-v1',source,review_digest:p.digest,operations:[{action:'link',source_id:'writer',user_id:2,kind:'member',evidence_sha256:'a'.repeat(64)},{action:'link',source_id:'old_admin',user_id:1,kind:'admin',evidence_sha256:'b'.repeat(64)}]},1);
 const ready=buildMaterialization(db,source,p.digest,540);
 assert.equal(ready.summary.ready_posts,1);assert.equal(ready.summary.ready_comments,1);assert.equal(ready.summary.complete,false);
 assert.throws(()=>buildMaterialization(db,source,p.digest,0),/review_source_correspondence/);
 assert.throws(()=>applyImport(target,ready.plan,1),/author_not_active_member/);
 const wrong=dbFixture();try{wrong.prepare("UPDATE users SET password_hash='different' WHERE id=2").run();assert.throws(()=>applyImport(wrong,ready.plan,1,db),/reviewed_author_changed/)}finally{wrong.close()}
 const result=applyImport(target,ready.plan,1,db);assert.equal(result.posts,1);assert.equal(result.comments,1);
 const row=target.prepare("SELECT p.author_id,p.pinned,p.body_html,b.enabled,b.read_level,g.members_only FROM posts p JOIN boards b ON b.id=p.board_id JOIN board_groups g ON g.id=b.group_id WHERE b.slug='patch'").get();
 assert.deepEqual({...row},{author_id:1,pinned:1,body_html:'<p>Safe <strong>notice</strong></p>',enabled:0,read_level:10,members_only:1});
 assert.equal(target.prepare("SELECT c.author_id FROM comments c JOIN posts p ON p.id=c.post_id WHERE p.title='Historical notice'").get().author_id,2);
 const board=target.prepare("SELECT id,group_id FROM boards WHERE slug='patch'").get();
 assert.throws(()=>target.prepare('UPDATE boards SET enabled=1 WHERE id=?').run(board.id),/legacy_review_private_hold/);
 assert.throws(()=>target.prepare("UPDATE posts SET body='changed' WHERE board_id=?").run(board.id),/legacy_review_private_hold/);
 assert.throws(()=>target.prepare('INSERT INTO group_members(group_id,user_id) VALUES(?,2)').run(board.group_id),/legacy_review_private_hold/);
 assert.equal(target.prepare('SELECT source_posts FROM legacy_review_service_stages WHERE source=?').get(source).source_posts,2);
 assert.equal(applyImport(target,ready.plan,1,db).status,'already_imported');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legacy_review_posts').get().n,2);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM posts').get().n,1);
 verifyDatabase(target);verifyDatabase(db);
});
test('offline identity and materialization commands require approved hashes and explicit subset confirmation',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'legacy-activate-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const p=normalizePrivateStage(fixture(true)),input=join(dir,'review.sqlite'),mapping=join(dir,'mapping.json'),linked=join(dir,'linked.sqlite'),snapshot=join(dir,'target.sql'),output=join(dir,'service.sqlite');
 const db=new DatabaseSync(input);db.exec(schema+'\n'+seed);applyPrivateStage(db,p,1);db.close();
 const m=bytes({format:'cloudboard-reviewed-identities-v1',source,review_digest:p.digest,operations:[{action:'link',source_id:'writer',user_id:2,kind:'member',evidence_sha256:'a'.repeat(64)},{action:'link',source_id:'old_admin',user_id:1,kind:'admin',evidence_sha256:'b'.repeat(64)}]});
 writeFileSync(mapping,m,{mode:0o600});writeFileSync(snapshot,schema+'\n'+seed,{mode:0o600});
 if(process.platform!=='win32'){const {chmodSync}=await import('node:fs');chmodSync(input,0o600)}
 const inputHash=hash(readFileSync(input)),args={review:input,reviewSha:inputHash,mapping,mappingSha:hash(m),actor:1};
 await assert.rejects(runReconcile({...args,mappingSha:'f'.repeat(64)}),/reviewed_input_hash_mismatch/);
 assert.equal((await runReconcile(args)).linked_members,2);assert.ok(!existsSync(linked));
 assert.equal((await runReconcile({...args,output:linked,confirm:'stage-private'})).output_written,true);
 const activate={review:linked,reviewSha:hash(readFileSync(linked)),source,batchSha:p.digest,offset:540,actor:1,snapshot};
 await assert.rejects(runMaterialize({...activate,output,confirm:'stage-private-complete'}),/materialization_incomplete/);assert.ok(!existsSync(output));
 assert.equal((await runMaterialize({...activate,output,confirm:'stage-private-subset'})).applied_posts,1);
 const saved=new DatabaseSync(output,{readOnly:true});try{verifyDatabase(saved);assert.equal(saved.prepare('SELECT COUNT(*) AS n FROM legacy_review_service_stages').get().n,1)}finally{saved.close()}
 assert.equal(hash(readFileSync(input)),inputHash);
 const previous=join(dir,'previous.sqlite'),upgraded=join(dir,'upgraded.sqlite');
 const old=new DatabaseSync(previous);for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')&&f<'0033_legacy_review_identity.sql').sort())old.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));old.close();
 if(process.platform!=='win32'){const {chmodSync}=await import('node:fs');chmodSync(previous,0o600)}
 const oldHash=hash(readFileSync(previous));assert.equal((await upgradeReview({review:previous,reviewSha:oldHash,output:upgraded,confirm:'stage-private'})).output_written,true);
 assert.equal(hash(readFileSync(previous)),oldHash);
});

test('explicit reviewed attachment and presentation conversion produces exact private file requirements and a scoped local mirror',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'legacy-service-files-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const raw=fixture(true),content=raw.content,secretPayload=Buffer.from('held private fixture'),payload=Buffer.alloc(20000001,37);
 const secretHash=hash(secretPayload),fileHash=hash(payload),sourceRow=structuredClone(content.writes.find(w=>w.row.wr_id===5).row);
 Object.assign(sourceRow,{wr_id:7,wr_num:-7,wr_parent:7,wr_comment:0,wr_file:1,mb_id:'writer',wr_subject:'Patch with attachment',wr_content:'<p dir="ltr"><span style="font-family:Arial;font-size:12px;color:#123456">Patch details</span> <a href="https://example.invalid/info" rel="noopener" target="_blank">Information</a></p>'});
 content.writes.push({source_board:'free',row:sourceRow});
 content.boards[0].row.bo_count_write++;content.boards[0].row.bo_download_level=1;
 content.attachments[0].bytes=secretPayload.length;content.attachments[0].sha256=secretHash;
 content.attachments.push({source_board:'free',source_id:7,slot:0,status:'verified_local',sha256:fileHash,bytes:payload.length});
 const roster=JSON.parse(raw.roster);roster.authorship.find(a=>a.source_id==='writer').posts++;raw.roster=bytes(roster);raw.rosterSha=hash(raw.roster);
 const manifest=JSON.parse(raw.attachmentManifest);
 manifest.boards.free.policy.bo_download_level=1;manifest.boards.free.posts=3;manifest.boards.free.comments=4;
 const first=manifest.files[0];
 Object.assign(first,{bytes:secretPayload.length,sha256:secretHash,blob:'objects/'+secretHash+'.blob',above_ordinary_limit:false});
 manifest.files.push({...first,source_id:7,source_post_id:7,source_path:'free/patch.bin',original_name:'Patch.bin',restricted_thread:false,bytes:payload.length,sha256:fileHash,blob:'objects/'+fileHash+'.blob',above_ordinary_limit:true});
 Object.assign(manifest.summary,{files:2,unique_objects:2,logical_bytes:secretPayload.length+payload.length,unique_bytes:secretPayload.length+payload.length});
 raw.attachmentManifest=bytes(manifest);raw.attachmentSha=hash(raw.attachmentManifest);
 raw.attachmentComplete=bytes({format:'cloudboard-private-attachment-complete-v1',manifest_sha256:raw.attachmentSha,files:2,unique_objects:2,unique_bytes:manifest.summary.unique_bytes,remote_uploaded:false});
 raw.reviewSha=hash(bytes(reviewContent(content)));
 const im=JSON.parse(raw.imageManifest);im.review_sha256=raw.reviewSha;raw.imageManifest=bytes(im);raw.imageSha=hash(raw.imageManifest);
 const ic=JSON.parse(raw.imageComplete);ic.manifest_sha256=raw.imageSha;raw.imageComplete=bytes(ic);
 const p=normalizePrivateStage(raw),input=join(dir,'review.sqlite'),mapping=join(dir,'mapping.json'),linked=join(dir,'linked.sqlite'),snapshot=join(dir,'target.sql'),output=join(dir,'service.sqlite'),pkg=join(dir,'package'),objects=join(pkg,'objects'),mirror=join(dir,'intake');
 const db=new DatabaseSync(input);db.exec(schema+'\n'+seed);applyPrivateStage(db,p,1);db.close();
 if(process.platform!=='win32')chmodSync(input,0o600);
 const m=bytes({format:'cloudboard-reviewed-identities-v1',source,review_digest:p.digest,operations:[{action:'link',source_id:'writer',user_id:2,kind:'member',evidence_sha256:'a'.repeat(64)},{action:'link',source_id:'old_admin',user_id:1,kind:'admin',evidence_sha256:'b'.repeat(64)}]});
 writeFileSync(mapping,m,{mode:0o600});writeFileSync(snapshot,schema+'\n'+seed,{mode:0o600});
 const originalHash=hash(readFileSync(input));
 await runReconcile({review:input,reviewSha:originalHash,mapping,mappingSha:hash(m),actor:1,output:linked,confirm:'stage-private'});
 const review=new DatabaseSync(linked,{readOnly:true});
 try{
  const base=buildMaterialization(review,source,p.digest,540),attached=buildMaterialization(review,source,p.digest,540,undefined,{attachments:true}),full=buildMaterialization(review,source,p.digest,540,undefined,{attachments:true,presentation:true});
  assert.equal(base.summary.ready_posts,1);assert.equal(attached.summary.ready_posts,1);
  assert.equal(full.summary.ready_posts,2);assert.equal(full.summary.ready_comments,1);assert.equal(full.summary.compatible_attachment_posts,1);assert.equal(full.summary.required_files,1);assert.equal(full.summary.required_file_bytes,payload.length);assert.equal(full.summary.presentation_normalized_posts,1);
  assert.equal(full.dependencies.rows[0].source_post,'free-7');assert.equal(full.dependencies.rows[0].sha256,fileHash);
  const denied=dbFixture();try{assert.throws(()=>applyImport(denied,full.plan,1,review),/reviewed_attachment_required/)}finally{denied.close()}
 }finally{review.close()}
 const activate={review:linked,reviewSha:hash(readFileSync(linked)),source,batchSha:p.digest,offset:540,actor:1,snapshot,media:'reviewed-attachments',presentation:'reviewed-normalization'};
 const previewApproval=await runMaterialize({...activate,snapshot:undefined});
 assert.equal(previewApproval.presentation_normalizations.length,1);
 await assert.rejects(runMaterialize({...activate,output,confirm:'stage-private-subset'}),/presentation_approval_required/);
 assert.ok(!existsSync(output));
 const result=await runMaterialize({...activate,presentationSha:previewApproval.presentation_approval_sha256,output,confirm:'stage-private-subset'});
 assert.equal(result.applied_posts,2);assert.equal(result.required_files,1);assert.equal(result.files_uploaded,0);
 const service=new DatabaseSync(output,{readOnly:true});
 let batchSha,requirement;
 try{
  verifyDatabase(service);
  batchSha=service.prepare('SELECT digest FROM legacy_import_batches WHERE source=?').get(source).digest;
  requirement=service.prepare('SELECT * FROM legacy_service_file_requirements WHERE source=?').get(source);
  assert.equal(requirement.bytes,payload.length);assert.equal(requirement.sha256,fileHash);
  assert.equal(service.prepare('SELECT COUNT(*) AS n FROM attachments').get().n,0);
  assert.equal(service.prepare('SELECT COUNT(*) AS n FROM legacy_attachment_intake').get().n,0);
  assert.equal(service.prepare('SELECT body_html FROM posts WHERE id=?').get(requirement.post_id).body_html,'<p><span>Patch details</span> <a href="https://example.invalid/info" rel="nofollow ugc noopener noreferrer">Information</a></p>');
 }finally{service.close()}
 mkdirSync(pkg,{mode:0o700});mkdirSync(objects,{mode:0o700});
 writeFileSync(join(pkg,'manifest.json'),raw.attachmentManifest,{mode:0o600});writeFileSync(join(pkg,'complete.json'),raw.attachmentComplete,{mode:0o600});
 writeFileSync(join(objects,secretHash+'.blob'),secretPayload,{mode:0o600});writeFileSync(join(objects,fileHash+'.blob'),payload,{mode:0o600});
 const originalPlan=loadPackage(pkg,source,raw.attachmentSha),serviceCheck=new DatabaseSync(output);
 try{
  const selected=scopeIntakePlan(serviceCheck,originalPlan);assert.equal(selected.files.length,1);assert.equal(selected.package_files,2);
  assert.throws(()=>scopeIntakePlan(serviceCheck,{...originalPlan,files:[originalPlan.files[0]]}),/reviewed_service_file_missing_or_changed/);
  assert.throws(()=>scopeIntakePlan(serviceCheck,{...originalPlan,files:originalPlan.files.map(f=>f.sha256===fileHash?{...f,bytes:f.bytes-1}:f)}),/reviewed_service_file_missing_or_changed/);
  assert.throws(()=>serviceCheck.prepare('DELETE FROM legacy_service_file_requirements').run(),/legacy_review_private_hold/);
  assert.throws(()=>serviceCheck.prepare('INSERT INTO legacy_attachment_intake(source,source_board,source_post,source_slot,post_id,actor_id,manifest_sha256,sha256,object_key,name,bytes) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(source,requirement.source_board,requirement.source_post,requirement.source_slot,requirement.post_id,1,requirement.manifest_sha256,requirement.sha256,requirement.object_key,'Wrong.bin',requirement.bytes),/legacy_service_file_requirement_missing/);
 }finally{serviceCheck.close()}
 const args={snapshot:output,packagePath:pkg,source,manifestSha:raw.attachmentSha,batchSha,actor:1};
 const preview=await runIntake(args);assert.equal(preview.eligible,1);assert.equal(preview.excluded_package_files,1);
 await assert.rejects(runIntake({...args,output:mirror,confirm:'stage-private'}),/incomplete_or_unconfirmed_intake/);assert.ok(!existsSync(mirror));
 const staged=await runIntake({...args,output:mirror,confirm:'stage-reviewed-files'});
 assert.equal(staged.files,1);assert.equal(staged.bytes,payload.length);assert.equal(staged.excluded_package_files,1);
 assert.equal(hash(readFileSync(join(mirror,'objects',requirement.object_key.slice(7)+'.blob'))),fileHash);
 const saved=new DatabaseSync(join(mirror,'review.sqlite'),{readOnly:true});
 try{verifyDatabase(saved);assert.equal(saved.prepare("SELECT state FROM legacy_attachment_intake").get().state,'verified');assert.equal(saved.prepare('SELECT used_bytes FROM storage_quota').get().used_bytes,payload.length);assert.equal(saved.prepare('SELECT COUNT(*) AS n FROM attachments').get().n,0)}finally{saved.close()}
 assert.equal((await runIntake({...args,output:mirror,confirm:'stage-reviewed-files',resume:true})).reserved,0);
 assert.equal((await runIntake({...args,output:mirror,confirm:'stage-reviewed-files',cancel:true})).removed,1);
 const cancelled=new DatabaseSync(join(mirror,'review.sqlite'),{readOnly:true});
 try{verifyDatabase(cancelled);assert.equal(cancelled.prepare('SELECT used_bytes FROM storage_quota').get().used_bytes,0);assert.equal(cancelled.prepare('SELECT COUNT(*) AS n FROM legacy_service_file_requirements').get().n,1)}finally{cancelled.close()}
 assert.equal(hash(readFileSync(input)),originalHash);
});

test('verified editor image package binds each original image occurrence to held service posts and a scoped rendering rehearsal',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'legacy-inline-images-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const raw=fixture(true),data=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk0sAAAAASUVORK5CYII=','base64'),sha=hash(data);
 const sourcePost=raw.content.writes.find(w=>w.row.wr_id===5).row;
 sourcePost.wr_content='<p>Safe <img src="/data/editor/a/one.png" alt="One &amp; two" width="100"> <img src="https://example.invalid/data/editor/a/one.png" alt="Repeated"></p>';
 // Same-post ordinary attachments retain the separate private intake policy.
 const normal=Buffer.from('ordinary attachment fixture'),normalSha=hash(normal),held=Buffer.from('held secret attachment fixture'),heldSha=hash(held);
 raw.content.boards[0].row.bo_download_level=1;
 sourcePost.wr_file=1;
 Object.assign(raw.content.attachments[0],{sha256:heldSha,bytes:held.length});
 raw.content.attachments.push({source_board:'free',source_id:5,slot:0,status:'verified_local',sha256:normalSha,bytes:normal.length});
 const am=JSON.parse(raw.attachmentManifest);
 am.boards.free.policy.bo_download_level=1;am.boards.free.posts=2;am.boards.free.comments=4;
 Object.assign(am.files[0],{sha256:heldSha,bytes:held.length,blob:'objects/'+heldSha+'.blob',above_ordinary_limit:false});
 am.files.push({...am.files[0],source_id:5,source_post_id:5,source_path:'free/normal.bin',original_name:'Normal.bin',restricted_thread:false,sha256:normalSha,bytes:normal.length,blob:'objects/'+normalSha+'.blob'});
 Object.assign(am.summary,{files:2,unique_objects:2,logical_bytes:normal.length+held.length,unique_bytes:normal.length+held.length});
 raw.attachmentManifest=bytes(am);raw.attachmentSha=hash(raw.attachmentManifest);
 raw.attachmentComplete=bytes({format:'cloudboard-private-attachment-complete-v1',manifest_sha256:raw.attachmentSha,files:2,unique_objects:2,unique_bytes:am.summary.unique_bytes,remote_uploaded:false});
 raw.reviewSha=hash(bytes(reviewContent(raw.content)));
 const im=JSON.parse(raw.imageManifest);
 im.review_sha256=raw.reviewSha;
 Object.assign(im.files[0],{references:3,sha256:sha,bytes:data.length,blob:'objects/'+sha+'.blob'});
 Object.assign(im.summary,{local_references:4,verified_bytes:data.length,unique_bytes:data.length});
 raw.imageManifest=bytes(im);raw.imageSha=hash(raw.imageManifest);
 const ic=JSON.parse(raw.imageComplete);ic.manifest_sha256=raw.imageSha;raw.imageComplete=bytes(ic);
 const plan=normalizePrivateStage(raw);
 const pkg=join(dir,'images'),objects=join(pkg,'objects');
 mkdirSync(pkg,{mode:0o700});mkdirSync(objects,{mode:0o700});
 writeFileSync(join(pkg,'manifest.json'),raw.imageManifest,{mode:0o600});
 writeFileSync(join(pkg,'complete.json'),raw.imageComplete,{mode:0o600});
 const blob=join(objects,sha+'.blob');writeFileSync(blob,data,{mode:0o600});
 const review=dbFixture(),target=dbFixture();t.after(()=>{review.close();target.close()});
 applyPrivateStage(review,plan,1);
 const approved={format:'cloudboard-reviewed-identities-v1',source,review_digest:plan.digest,operations:[{action:'link',source_id:'writer',user_id:2,kind:'member',evidence_sha256:'a'.repeat(64)},{action:'link',source_id:'old_admin',user_id:1,kind:'admin',evidence_sha256:'b'.repeat(64)}]};
 reconcileIdentities(review,approved,1);
 const handle=loadReviewedImages(review,source,pkg,raw.imageSha);
 assert.deepEqual(handle.summary,{objects:1,verified_objects:1,unsupported_objects:0,bytes:data.length});
 assert.equal(buildMaterialization(review,source,plan.digest,540).summary.ready_posts,0);
 assert.equal(buildMaterialization(review,source,plan.digest,540,undefined,{imagePackage:handle,attachments:true}).summary.ready_posts,0);
 const result=buildMaterialization(review,source,plan.digest,540,undefined,{imagePackage:handle,presentation:true,attachments:true});
 assert.equal(result.summary.ready_posts,1);assert.equal(result.summary.ready_comments,1);assert.equal(result.summary.compatible_inline_posts,1);assert.equal(result.summary.required_images,2);assert.equal(result.summary.required_image_bytes,2*data.length);
 assert.equal(result.proof.images.length,2);assert.equal(result.proof.images[0].sha256,sha);assert.equal(result.proof.images[0].alt,'One & two');
 assert.notEqual(result.proof.images[0].marker,result.proof.images[1].marker);
 assert.throws(()=>applyImport(target,result.plan,1,review,{reviewedAttachments:true,reviewedPresentation:true}),/reviewed_content_body/);
 assert.throws(()=>applyImport(target,result.plan,1,review,{reviewedAttachments:true,reviewedPresentation:true,imagePackage:handle}),/presentation_approval_required/);
 const opts={reviewedAttachments:true,reviewedPresentation:true,imagePackage:handle,presentationApproval:result.summary.presentation_approval_sha256};
 assert.equal(applyImport(target,result.plan,1,review,opts).posts,1);
 assert.equal(applyImport(target,result.plan,1,review,opts).status,'already_imported');
 const rows=target.prepare('SELECT * FROM legacy_service_image_requirements ORDER BY ordinal').all();
 const post=target.prepare('SELECT p.* FROM posts p JOIN boards b ON b.id=p.board_id WHERE b.slug=?').get('patch');
 assert.equal(rows.length,2);assert.ok(rows.every(r=>r.post_id===post.id&&r.mime==='image/png'&&r.width===1&&r.height===1));
 assert.ok(!post.body_html.includes('<img ')&&!post.body_html.includes('/data/editor/'));
 assert.equal(target.prepare('SELECT COUNT(*) AS n FROM attachments').get().n,0);
 const rendered=renderImageRehearsal(post.body_html,rows,post.id,new Map([[1,501],[2,502]]));
 assert.ok(rendered.html.includes('src="/media/'+post.id+'/501" alt="One &amp; two"'));assert.ok(rendered.html.includes('src="/media/'+post.id+'/502"'));assert.ok(!rendered.html.includes('[Legacy image pending'));
 assert.throws(()=>renderImageRehearsal(post.body_html,rows,post.id,new Map([[1,501],[2,501]])),/image_render_mapping/);
 assert.throws(()=>target.prepare('DELETE FROM legacy_service_image_requirements').run(),/legacy_review_private_hold/);
 assert.throws(()=>target.prepare('UPDATE legacy_service_image_requirements SET width=2').run(),/legacy_review_immutable/);
 verifyDatabase(target);
 const sourceRows=imageReviewRows(review,source).groups.get('free-5'),verified=new Map([[sha,{mime:'image/png',bytes:data.length,width:1,height:1}]]);
 for(const changed of [sourcePost.wr_content.replace('width="100"','onerror="bad()"'),sourcePost.wr_content.replace('one.png','two.png'),sourcePost.wr_content.replace('One &amp; two','changed'),sourcePost.wr_content.replace('width="100"','srcset="https://bad.invalid/x 2x"'),'<svg>'+sourcePost.wr_content+'</svg>',sourcePost.wr_content+'<img src="/data/editor/a/one.png">']){
  assert.equal(convertInlineImages(changed,sourceRows,verified,raw.imageSha,{presentation:true}),null);
 }
 assert.equal(convertInlineImages(sourcePost.wr_content,[...sourceRows,...Array(9).fill(sourceRows[0])],verified,raw.imageSha,{presentation:true}),null);
 const secret=imageReviewRows(review,source).groups.get('free-1');
 assert.equal(convertInlineImages(raw.content.writes[0].row.wr_content,secret,verified,raw.imageSha,{presentation:true}),null);
 const sourceFile=join(dir,'source.sqlite'),serviceFile=join(dir,'service.sqlite'),output=join(dir,'image-intake');
 await backup(review,sourceFile);await backup(target,serviceFile);
 if(process.platform!=='win32'){chmodSync(sourceFile,0o600);chmodSync(serviceFile,0o600)}
 const args={snapshot:serviceFile,snapshotSha:hash(readFileSync(serviceFile)),review:sourceFile,reviewSha:hash(readFileSync(sourceFile)),packagePath:pkg,manifestSha:raw.imageSha,source,batchSha:target.prepare('SELECT digest FROM legacy_import_batches WHERE source=?').get(source).digest,actor:1};
 assert.equal((await runImageIntake(args)).images,2);assert.ok(!existsSync(output));
 assert.throws(()=>target.prepare("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,image_mime) VALUES(?,1,'unreviewed','unreviewed.png',?,'image/png')").run(post.id,data.length),/attachment_board_limit/);
 await assert.rejects(runImageIntake({...args,actor:2}),/active_admin_required/);
 await assert.rejects(runImageIntake({...args,batchSha:'f'.repeat(64)}),/image_intake_batch/);
 await assert.rejects(runImageIntake({...args,output,confirm:'stage-private'}),/image_intake_confirmation/);
 const stage=await runImageIntake({...args,output,confirm:'stage-local-images'});
 assert.equal(stage.images,2);assert.equal(stage.bytes,2*data.length);assert.equal(stage.local_r2_verified,true);
 assert.equal(stage.quota_after-stage.quota_before,2*data.length);
 assert.equal(hash(readFileSync(serviceFile)),args.snapshotSha);assert.equal(hash(readFileSync(sourceFile)),args.reviewSha);
 assert.equal(hash(readFileSync(join(output,'review.sqlite'))),stage.database_sha256);
 const final=new DatabaseSync(join(output,'review.sqlite'));
 try{
  verifyDatabase(final);const actual=final.prepare('SELECT l.attachment_id,a.state,a.bytes,a.image_mime FROM legacy_service_image_bindings l JOIN attachments a ON a.id=l.attachment_id ORDER BY l.ordinal').all();
  assert.equal(actual.length,2);assert.ok(actual.every(a=>a.state==='active'&&a.bytes===data.length&&a.image_mime==='image/png'));
  const body=final.prepare('SELECT body,body_html FROM posts WHERE id=?').get(post.id);
  assert.ok(actual.every(a=>body.body_html.includes('/media/'+post.id+'/'+a.attachment_id+'"')));assert.ok(!body.body_html.includes('[Legacy image pending'));
  assert.equal(final.prepare('SELECT used_bytes FROM storage_quota').get().used_bytes,stage.quota_after);
  assert.throws(()=>final.prepare("UPDATE attachments SET state='deleting' WHERE id=?").run(actual[0].attachment_id),/legacy_review_private_hold/);
  assert.throws(()=>final.prepare('DELETE FROM attachments WHERE id=?').run(actual[0].attachment_id),/legacy_review_private_hold/);
  assert.throws(()=>final.prepare("UPDATE posts SET body='forged' WHERE id=?").run(post.id),/legacy_review_private_hold/);
  assert.throws(()=>final.prepare("UPDATE boards SET enabled=1 WHERE slug='patch'").run(),/legacy_review_private_hold/);
 }finally{final.close()}
 const ordinaryPackage=join(dir,'ordinary'),ordinaryObjects=join(ordinaryPackage,'objects'),ordinaryOutput=join(dir,'ordinary-intake');
 mkdirSync(ordinaryPackage,{mode:0o700});mkdirSync(ordinaryObjects,{mode:0o700});
 writeFileSync(join(ordinaryPackage,'manifest.json'),raw.attachmentManifest,{mode:0o600});writeFileSync(join(ordinaryPackage,'complete.json'),raw.attachmentComplete,{mode:0o600});
 writeFileSync(join(ordinaryObjects,normalSha+'.blob'),normal,{mode:0o600});writeFileSync(join(ordinaryObjects,heldSha+'.blob'),held,{mode:0o600});
 const ordinaryArgs={snapshot:join(output,'review.sqlite'),packagePath:ordinaryPackage,source,manifestSha:raw.attachmentSha,batchSha:args.batchSha,actor:1};
 assert.equal((await runIntake(ordinaryArgs)).eligible,1);
 const ordinary=await runIntake({...ordinaryArgs,output:ordinaryOutput,confirm:'stage-reviewed-files'});assert.equal(ordinary.files,1);assert.equal(ordinary.excluded_package_files,1);
 const combined=new DatabaseSync(join(ordinaryOutput,'review.sqlite'),{readOnly:true});
 try{verifyDatabase(combined);assert.equal(combined.prepare('SELECT COUNT(*) AS n FROM attachments').get().n,2);assert.equal(combined.prepare('SELECT used_bytes FROM storage_quota').get().used_bytes,stage.quota_after+normal.length)}finally{combined.close()}
 assert.equal((await runIntake({...ordinaryArgs,output:ordinaryOutput,confirm:'stage-reviewed-files',cancel:true})).removed,1);
 const snapshot=join(dir,'original-target.sql'),bundle=join(dir,'complete-bundle');
 writeFileSync(snapshot,schema+'\n'+seed,{mode:0o600});
 const bundleArgs={review:sourceFile,reviewSha:args.reviewSha,source,batchSha:plan.digest,offset:540,actor:1,snapshot,snapshotSha:hash(readFileSync(snapshot)),filePackage:ordinaryPackage,fileManifestSha:raw.attachmentSha,imagePackage:pkg,imageManifestSha:raw.imageSha};
 const bundlePreview=await runMigrationBundle(bundleArgs);
 assert.equal(bundlePreview.ready_posts,1);assert.equal(bundlePreview.required_images,2);assert.equal(bundlePreview.required_files,1);
 assert.equal(bundlePreview.permanent_intermediates,0);assert.ok(!existsSync(bundle));
 await assert.rejects(runMigrationBundle({...bundleArgs,output:bundle,confirm:'stage-private-complete',presentationSha:bundlePreview.presentation_approval_sha256}),/migration_incomplete/);
 assert.ok(!existsSync(bundle));
 const built=await runMigrationBundle({...bundleArgs,output:bundle,confirm:'stage-private-subset',presentationSha:bundlePreview.presentation_approval_sha256});
 assert.equal(built.posts,1);assert.equal(built.images,2);assert.equal(built.files,1);assert.equal(built.source_complete,false);
 assert.ok(existsSync(join(bundle,'image-r2'))&&existsSync(join(bundle,'attachment-objects'))&&existsSync(join(bundle,'complete.json')));
 assert.equal(hash(readFileSync(join(bundle,'review.sqlite'))),built.database_sha256);
 const bundledDb=new DatabaseSync(join(bundle,'review.sqlite'),{readOnly:true});
 try{verifyDatabase(bundledDb);assert.equal(bundledDb.prepare('SELECT COUNT(*) AS n FROM legacy_service_image_bindings').get().n,2);assert.equal(bundledDb.prepare("SELECT COUNT(*) AS n FROM legacy_attachment_intake WHERE state='verified'").get().n,1)}finally{bundledDb.close()}
 await assert.rejects(runImageIntake({...args,output,confirm:'stage-local-images'}),/new_private_output_required/);
 const limited=join(dir,'limited.sqlite');await backup(target,limited);if(process.platform!=='win32')chmodSync(limited,0o600);
 const small=new DatabaseSync(limited);small.prepare('UPDATE storage_quota SET max_bytes=1 WHERE id=1').run();small.close();
 await assert.rejects(runImageIntake({...args,snapshot:limited,snapshotSha:hash(readFileSync(limited)),output:join(dir,'quota-refused'),confirm:'stage-local-images'}),/attachment_storage_limit/);
 assert.ok(!existsSync(join(dir,'quota-refused')));
 assert.throws(()=>loadReviewedImages(review,source,pkg,'f'.repeat(64)),/editor_manifest_identity/);
 writeFileSync(blob,Buffer.alloc(data.length,0));assert.throws(()=>loadReviewedImages(review,source,pkg,raw.imageSha),/editor_object_hash/);
});




test('unavailable original image references are visibly preserved only in approved private previews',()=>{
 const sha=hash('local image'),manifest=hash('manifest');
 const urls=['https://remote.invalid/old.png','/data/editor/a/one.png','/data/editor/a/missing.png'];
 const raw='<p>Keep text <img src="'+urls[0]+'" alt="External"><img src="'+urls[1]+'" alt="Local"><img src="'+urls[2]+'" alt="Missing &amp; original"></p>';
 const refs=urls.map((url,i)=>({source_post:'free-5',ordinal:i+1,source_url_sha256:hash(url),sha256:i===1?sha:null,bytes:i===1?100:null,status:['unresolved_image','copied_hash_verified','missing'][i],kind:i===0?'unresolved_image':'local_editor',alt:['External','Local','Missing & original'][i]}));
 const objects=new Map([[sha,{mime:'image/png',bytes:100,width:1,height:1}]]);
 assert.equal(convertInlineImages(raw,refs,objects,manifest,{presentation:true}),null);
 assert.equal(convertInlineImages(raw,refs,objects,manifest,{unavailableImages:true}),null);
 const opts={presentation:true,unavailableImages:true},converted=convertInlineImages(raw,refs,objects,manifest,opts);
 assert.ok(converted&&converted.text.includes('Keep text')&&converted.text.includes('Missing & original'));
 assert.equal(converted.requirements.length,1);assert.equal(converted.requirements[0].ordinal,2);
 assert.deepEqual(converted.unavailable.map(r=>r.ordinal),[1,3]);
 assert.ok(!converted.html.includes('remote.invalid')&&!converted.html.includes('/data/editor/'));
 const rendered=renderImageRehearsal(converted.html,converted.requirements,5,new Map([[2,123]]));
 assert.ok(rendered.html.includes('/media/5/123'));assert.equal((rendered.html.match(/\[Legacy image unavailable /g)||[]).length,2);
 assert.equal(convertInlineImages(raw.replace('alt="External"','alt="External" onerror="bad()"'),refs,objects,manifest,opts),null);
 assert.equal(convertInlineImages(raw.replace('old.png','changed.png'),refs,objects,manifest,opts),null);
 assert.equal(convertInlineImages(raw,refs,new Map(),manifest,opts),null);
 assert.equal(convertInlineImages(raw,refs.map((r,i)=>i===2?{...r,status:'unsafe_or_unreadable'}:r),objects,manifest,opts),null);
});
test('empty G5 attachment slots are accepted only with the sealed manifest adjustment and matching reviewed rows',t=>{
 const dir=mkdtempSync(join(tmpdir(),'legacy-empty-slots-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const raw=fixture(true),payload=Buffer.from('present ordinary file'),fileSha=hash(payload),post=raw.content.writes.find(w=>w.row.wr_id===5).row;
 post.wr_file=2;raw.content.boards[0].row.bo_download_level=1;
 raw.content.attachments.push({source_board:'free',source_id:5,slot:0,status:'verified_local',sha256:fileSha,bytes:payload.length},{source_board:'free',source_id:5,slot:1,status:'empty_slot',sha256:null,bytes:null});
 const am=JSON.parse(raw.attachmentManifest);
 am.boards.free.policy.bo_download_level=1;
 am.files.push({...am.files[0],source_id:5,source_post_id:5,source_path:'free/ordinary.bin',original_name:'Ordinary.bin',restricted_thread:false,sha256:fileSha,bytes:payload.length,blob:'objects/'+fileSha+'.blob',above_ordinary_limit:false});
 am.count_adjustments=[{source_board:'free',source_id:5,declared_slots:2,actual_files:1,empty_slots:1}];
 Object.assign(am.summary,{files:2,unique_objects:2,logical_bytes:20000001+payload.length,unique_bytes:20000001+payload.length});
 raw.attachmentManifest=bytes(am);raw.attachmentSha=hash(raw.attachmentManifest);
 raw.attachmentComplete=bytes({format:'cloudboard-private-attachment-complete-v1',manifest_sha256:raw.attachmentSha,files:2,unique_objects:2,unique_bytes:am.summary.unique_bytes,remote_uploaded:false});
 raw.reviewSha=hash(bytes(reviewContent(raw.content)));
 const im=JSON.parse(raw.imageManifest);im.review_sha256=raw.reviewSha;raw.imageManifest=bytes(im);raw.imageSha=hash(raw.imageManifest);
 const ic=JSON.parse(raw.imageComplete);ic.manifest_sha256=raw.imageSha;raw.imageComplete=bytes(ic);
 const staged=normalizePrivateStage(raw),review=dbFixture(),target=dbFixture();t.after(()=>{review.close();target.close()});
 applyPrivateStage(review,staged,1);
 const settings={archiveMembers:true,attachments:true,deepComments:true};
 assert.equal(buildMaterialization(review,source,staged.digest,540,undefined,settings).summary.ready_posts,0);
 const path=join(dir,'manifest.json');writeFileSync(path,raw.attachmentManifest,{mode:0o600});
 assert.throws(()=>loadEmptySlotProof(review,source,dir,'f'.repeat(64)),/empty_slot_manifest_identity/);
 const proof=loadEmptySlotProof(review,source,dir,raw.attachmentSha);
 assert.equal(proof.adjustments,1);
 const result=buildMaterialization(review,source,staged.digest,540,undefined,{...settings,emptySlotProof:proof});
 assert.equal(result.summary.ready_posts,1);assert.equal(result.summary.required_files,1);
 assert.throws(()=>buildMaterialization(review,source,staged.digest,540,undefined,{...settings,emptySlotProof:{...proof}}),/empty_slot_proof_context/);
 assert.throws(()=>applyImport(target,result.plan,1,review,{archiveMembers:true,reviewedAttachments:true}),/reviewed_attachment_required/);
 assert.equal(applyImport(target,result.plan,1,review,{archiveMembers:true,reviewedAttachments:true,emptySlotProof:proof}).posts,1);
 verifyDatabase(target);
 writeFileSync(path,bytes({...am,count_adjustments:[]}));
 assert.throws(()=>loadEmptySlotProof(review,source,dir,raw.attachmentSha),/empty_slot_manifest_hash/);
});
test('inactive historical roster preserves authors without granting accounts, privileges, or points',t=>{
 const review=dbFixture(),target=dbFixture();t.after(()=>{review.close();target.close()});
 const staged=normalizePrivateStage(fixture(true));applyPrivateStage(review,staged,1);
 const before=target.prepare('SELECT * FROM users ORDER BY id').all(),ledger=target.prepare('SELECT COUNT(*) AS n FROM point_ledger').get().n;
 const result=buildMaterialization(review,source,staged.digest,540,undefined,{archiveMembers:true,deepComments:true});
 assert.equal(result.summary.ready_posts,1);assert.equal(result.summary.archived_members,3);
 assert.equal(result.summary.linked_members,0);assert.equal(result.summary.active_accounts_created,0);
 assert.throws(()=>applyImport(target,result.plan,1,review),/reviewed_author_changed/);
 assert.equal(applyImport(target,result.plan,1,review,{archiveMembers:true,deepComments:true}).archived_members,3);
 const rows=target.prepare('SELECT m.*,u.username,u.role,u.active,u.point_balance,u.password_hash FROM legacy_archived_members m JOIN users u ON u.id=m.user_id ORDER BY m.source_no').all();
 assert.equal(rows.length,3);assert.ok(rows.every(r=>r.role==='member'&&r.active===0&&r.point_balance===0&&r.password_hash==='!legacy-archive-locked'));
 assert.deepEqual(target.prepare('SELECT * FROM users WHERE id<=3 ORDER BY id').all(),before);
 assert.equal(target.prepare('SELECT COUNT(*) AS n FROM point_ledger').get().n,ledger);
 const old=rows.find(r=>r.source_id==='old_admin'),post=target.prepare("SELECT p.* FROM posts p JOIN boards b ON b.id=p.board_id WHERE b.slug='patch'").get();
 assert.equal(post.author_id,old.user_id);assert.equal(post.pinned,1);
 assert.throws(()=>target.prepare('UPDATE users SET active=1 WHERE id=?').run(old.user_id),/legacy_archived_account_locked/);
 assert.throws(()=>target.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES('archive-test',?,unixepoch()+60)").run(old.user_id),/legacy_archived_account_locked/);
 assert.throws(()=>target.prepare("INSERT INTO posts(board_id,author_id,title,body) VALUES(2,?,'Ordinary post','Forbidden')").run(old.user_id),/post_forbidden/);
 assert.throws(()=>target.prepare("INSERT INTO comments(post_id,author_id,body) VALUES(1,?,'Forbidden')").run(old.user_id),/comment_forbidden/);
 assert.equal(applyImport(target,result.plan,1,review,{archiveMembers:true,deepComments:true}).status,'already_imported');
 verifyDatabase(target);
});
test('reviewed deep replies keep exact parent IDs without enabling ordinary deep comments',t=>{
 const raw=fixture(true),base=raw.content.writes.find(w=>w.row.wr_id===6).row;
 for(const [wr_id,wr_comment_reply] of [[7,'A'],[8,'AA'],[9,'AAA']])raw.content.writes.push({source_board:'free',row:{...base,wr_id,wr_comment_reply,wr_content:'Deep reply '+wr_id}});
 raw.content.writes.find(w=>w.row.wr_id===5).row.wr_comment=4;
 raw.content.boards[0].row.bo_count_comment=7;
 const roster=JSON.parse(raw.roster);roster.authorship.find(a=>a.source_id==='writer').comments+=3;raw.roster=bytes(roster);raw.rosterSha=hash(raw.roster);
 raw.reviewSha=hash(bytes(reviewContent(raw.content)));
 const im=JSON.parse(raw.imageManifest);im.review_sha256=raw.reviewSha;raw.imageManifest=bytes(im);raw.imageSha=hash(raw.imageManifest);
 const ic=JSON.parse(raw.imageComplete);ic.manifest_sha256=raw.imageSha;raw.imageComplete=bytes(ic);
 const review=dbFixture(),target=dbFixture();t.after(()=>{review.close();target.close()});
 const staged=normalizePrivateStage(raw);applyPrivateStage(review,staged,1);
 reconcileIdentities(review,{format:'cloudboard-reviewed-identities-v1',source,review_digest:staged.digest,operations:[{action:'link',source_id:'writer',user_id:2,kind:'member',evidence_sha256:'a'.repeat(64)},{action:'link',source_id:'old_admin',user_id:1,kind:'admin',evidence_sha256:'b'.repeat(64)}]},1);
 assert.equal(buildMaterialization(review,source,staged.digest,540).summary.ready_posts,0);
 const result=buildMaterialization(review,source,staged.digest,540,undefined,{deepComments:true});
 assert.equal(result.summary.ready_posts,1);assert.equal(result.summary.ready_comments,4);
 assert.throws(()=>applyImport(target,result.plan,1,review),/unsupported_comment_tree/);
 assert.throws(()=>applyImport(target,result.plan,1,null,{deepComments:true}),/reviewed_attachment_context/);
 const bad={...result.plan,comments:result.plan.comments.map(c=>c.id==='free-9'?{...c,parent_id:'free-7'}:c)};
 assert.throws(()=>applyImport(target,bad,1,review,{deepComments:true}),/reviewed_comment_identity/);
 assert.equal(applyImport(target,result.plan,1,review,{deepComments:true}).comments,4);
 const rows=target.prepare("SELECT i.external_id,c.id,c.parent_id FROM legacy_import_items i JOIN comments c ON c.id=i.target_id WHERE i.source=? AND i.kind='comment' ORDER BY i.external_id").all(source);
 assert.deepEqual(rows.map(r=>r.parent_id),[null,rows[0].id,rows[1].id,rows[2].id]);
 assert.equal(target.prepare('SELECT reviewed_deep_comments FROM legacy_import_batches WHERE source=?').get(source).reviewed_deep_comments,1);
 assert.equal(applyImport(target,result.plan,1,review,{deepComments:true}).status,'already_imported');
 const root=target.prepare("INSERT INTO comments(post_id,author_id,body) VALUES(1,2,'Ordinary root') RETURNING id").get().id;
 const reply=target.prepare("INSERT INTO comments(post_id,author_id,body,parent_id) VALUES(1,2,'Ordinary reply',?) RETURNING id").get(root).id;
 assert.throws(()=>target.prepare("INSERT INTO comments(post_id,author_id,body,parent_id) VALUES(1,2,'Forbidden depth',?)").run(reply),/comment_parent/);
 verifyDatabase(target);
});
test('offline snapshot preview and new SQLite output are verified and never overwrite',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'private-stage-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const f=fixture(),snapshot=join(dir,'trusted.sql'),output=join(dir,'review.sqlite'),paths={};
 const original=schema+'\n'+seed;writeFileSync(snapshot,original);
 for(const key of ['content','roster','attachmentManifest','attachmentComplete','imageManifest','imageComplete']){
  paths[key]=join(dir,key+'.json');writeFileSync(paths[key],key==='content'?bytes(f[key]):f[key]);
 }
 const args={snapshot,...paths,reviewSha:f.reviewSha,rosterSha:f.rosterSha,attachmentSha:f.attachmentSha,imageSha:f.imageSha,actor:1};
 assert.equal((await runPrivateStage(args)).output_written,false);assert.ok(!existsSync(output));
 assert.equal((await runPrivateStage({...args,output,confirm:'stage-private'})).output_written,true);
 const db=new DatabaseSync(output,{readOnly:true});try{verifyDatabase(db);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legacy_review_posts').get().n,1)}finally{db.close()}
 const saved=hash(readFileSync(output));await assert.rejects(runPrivateStage({...args,output,confirm:'stage-private'}),/new_private_output_required/);
 assert.equal(hash(readFileSync(output)),saved);assert.equal(readFileSync(snapshot,'utf8'),original);
});
