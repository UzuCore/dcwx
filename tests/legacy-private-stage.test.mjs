import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,mkdtempSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {reviewContent} from '../scripts/gnuboard5-content-review.mjs';
import {normalizePrivateStage,applyPrivateStage,bindReviewedMember,revokeReviewedMember,runPrivateStage} from '../scripts/legacy-private-stage.mjs';
import {verifyDatabase} from '../scripts/backup-verify.mjs';
import {applyImport} from '../scripts/legacy-import.mjs';
import {reconcileIdentities,buildMaterialization,runMaterialize,runReconcile,upgradeReview} from '../scripts/legacy-review-activate.mjs';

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
