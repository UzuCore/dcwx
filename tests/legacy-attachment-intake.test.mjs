import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,readdirSync,writeFileSync,mkdirSync,rmSync,chmodSync,existsSync,unlinkSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {normalizeImport,applyImport,checkCurrentSchema} from '../scripts/legacy-import.mjs';
import {verifyDatabase} from '../scripts/backup-verify.mjs';
import {loadPackage,normalizePackage,planIntake,reserveIntake,verifyIntakeFile,cancelLocalIntake,runIntake} from '../scripts/legacy-attachment-intake.mjs';
import {MAX_FILE_BYTES} from '../src/storage.ts';
const hash=b=>createHash('sha256').update(b).digest('hex');
const schema=readdirSync(new URL('../migrations/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort().map(n=>readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8')).join('\n');
const source='g5-test-intake',time=1700000000;
const policy={bo_list_level:1,bo_read_level:1,bo_download_level:1,bo_read_point:0,bo_download_point:0,bo_use_secret:1,bo_device:'both',bo_use_cert:'',gr_id:'community',gr_use_access:0,gr_device:'both'};
const map={format:'cloudboard-author-map-v1',source,authors:[{source_id:'old_writer',user_id:2}]};
const input={format:'cloudboard-public-text-v1',source,boards:[{id:'free',slug:'patch',name:'Game patch',visibility:'public'}],posts:[1,2].map(i=>({id:'free-'+i,board_id:'free',author:'old_writer',title:'Archive '+i,body:'Historical body '+i,created_at:time+i,updated_at:time+i,visibility:'public',format:'text',attachment_count:0,pinned:false})),comments:[]};
const plan=normalizeImport(input,map);
function dbFixture(path=':memory:'){
 const db=new DatabaseSync(path);db.exec(schema);
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','a@invalid.test','Admin','fixture','admin',10),(2,'writer','w@invalid.test','Writer','fixture','member',2); INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,2,'Existing','Keep me');");
 applyImport(db,plan,1);return db;
}
function packageFixture(dir,large=false){
 const root=join(dir,'package'),objects=join(root,'objects');mkdirSync(root,{mode:0o700});mkdirSync(objects,{mode:0o700});
 const payloads=[Buffer.from('synthetic legacy file'),large?Buffer.alloc(MAX_FILE_BYTES+1,37):Buffer.from('second synthetic file')];
 const files=payloads.map((data,i)=>{
  const sha256=hash(data);writeFileSync(join(objects,sha256+'.blob'),data,{mode:0o600});
  return {source_board:'free',target_slug:'patch',source_id:i+1,source_post_id:i+1,source_kind:'post',slot:0,source_path:'free/stored-'+(i+1)+'.bin',original_name:'File '+(i+1)+'.bin',bytes:data.length,sha256,blob:'objects/'+sha256+'.blob',restricted_thread:false,above_ordinary_limit:data.length>MAX_FILE_BYTES,target_post_id:null,target_attachment_id:null,publication:'held_private_admin_review'};
 });
 const raw={format:'cloudboard-private-attachment-package-v1',source_snapshot_sha256:'a'.repeat(64),scope:{free:'patch'},boards:{free:{target_slug:'patch',target_name:'Game patch',policy,posts:2,comments:0}},summary:{files:2,logical_bytes:payloads.reduce((n,p)=>n+p.length,0),unique_objects:2,unique_bytes:payloads.reduce((n,p)=>n+p.length,0),ordinary_upload_limit_bytes:MAX_FILE_BYTES},files,count_adjustments:[],policy:{public:false,local_only:true,remote_upload:false,d1_rows_created:false,ordinary_upload_limit_changed:false,requires_admin_review:true}};
 const manifest=Buffer.from(JSON.stringify(raw)+'\n'),manifestSha=hash(manifest);
 const complete={format:'cloudboard-private-attachment-complete-v1',manifest_sha256:manifestSha,files:2,unique_objects:2,unique_bytes:raw.summary.unique_bytes,remote_uploaded:false};
 writeFileSync(join(root,'manifest.json'),manifest,{mode:0o600});writeFileSync(join(root,'complete.json'),JSON.stringify(complete)+'\n',{mode:0o600});
 return {root,raw,complete,manifestSha,payloads};
}
const fixture=(t,large=false)=>{
 const dir=mkdtempSync(join(tmpdir(),'legacy-intake-'));if(process.platform!=='win32')chmodSync(dir,0o700);
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return {dir,...packageFixture(dir,large)};
};
test('private manifest and payload verification rejects unreviewed scope, tampering and ordinary-limit confusion',t=>{
 const f=fixture(t);const p=loadPackage(f.root,source,f.manifestSha);
 assert.equal(p.files.length,2);assert.equal(p.logical_bytes,f.raw.summary.logical_bytes);
 assert.ok(p.files.every(x=>/^legacy\/[0-9a-f]{64}$/.test(x.object_key)));
 assert.throws(()=>loadPackage(f.root,source,'b'.repeat(64)),/reviewed_manifest_mismatch/);
 for(const edit of [r=>r.policy.public=true,r=>r.files[0].blob='../bad',r=>r.files[0].target_post_id=2,r=>r.files[0].above_ordinary_limit=true,r=>r.files[1].source_path=r.files[0].source_path,r=>r.summary.logical_bytes++,r=>r.files[0].target_slug='other',r=>r.files[0].original_name='\ud800']){
  const raw=structuredClone(f.raw);edit(raw);assert.throws(()=>normalizePackage(raw,f.complete,f.manifestSha,source));
 }
 const path=join(f.root,'objects',f.raw.files[0].sha256+'.blob');writeFileSync(path,Buffer.alloc(f.payloads[0].length,88));
 assert.throws(()=>loadPackage(f.root,source,f.manifestSha),/payload_hash_mismatch/);
});
test('administrator-only exact provenance and source access checks reserve the whole batch or none',t=>{
 const f=fixture(t),p=loadPackage(f.root,source,f.manifestSha),db=dbFixture();
 t.after(()=>db.close());
 assert.throws(()=>planIntake(db,p,2,plan.digest),/active_admin_required/);
 assert.throws(()=>planIntake(db,p,1,'b'.repeat(64)),/reviewed_batch_mismatch/);
 const partial={...p,files:p.files.map((x,i)=>i?{...x,source_post:'free-99'}:x)};
 const preview=planIntake(db,partial,1,plan.digest);
 assert.deepEqual(preview.held,{post_mapping_required:1});
 assert.throws(()=>reserveIntake(db,partial,1,plan.digest),/incomplete_intake_mapping/);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legacy_attachment_intake').get().n,0);
 const denied={...p,files:p.files.map((x,i)=>i?{...x,restricted_thread:true}:x)};
 assert.deepEqual(planIntake(db,denied,1,plan.digest).held,{source_access_review:1});
 assert.throws(()=>reserveIntake(db,denied,1,plan.digest),/incomplete_intake_mapping/);
 const wrongBoard={...p,files:p.files.map((x,i)=>i?{...x,target_slug:'other'}:x)};
 assert.deepEqual(planIntake(db,wrongBoard,1,plan.digest).held,{post_mapping_required:1});
 assert.equal(db.prepare('SELECT used_bytes FROM storage_quota').get().used_bytes,0);
});
test('quota, old normal file constraint and database-level archive guards remain enforced',t=>{
 const f=fixture(t,true),p=loadPackage(f.root,source,f.manifestSha),db=dbFixture();
 t.after(()=>db.close());
 db.prepare('UPDATE storage_quota SET max_bytes=? WHERE id=1').run(p.logical_bytes-1);
 assert.throws(()=>reserveIntake(db,p,1,plan.digest),/attachment_storage_limit/);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM legacy_attachment_intake').get().n,0);
 db.prepare('UPDATE storage_quota SET max_bytes=9000000000 WHERE id=1').run();
 // Existing ordinary upload constraints still reject a >20MB ordinary attachment.
 assert.throws(()=>db.prepare("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes) VALUES(1,1,'ordinary/large','large',?)").run(MAX_FILE_BYTES+1));
 const r=reserveIntake(db,p,1,plan.digest);assert.equal(r.added,2);
 assert.equal(db.prepare('SELECT used_bytes FROM storage_quota').get().used_bytes,p.logical_bytes);
 assert.equal(reserveIntake(db,p,1,plan.digest).added,0);
 const target=r.files[0].post_id,board=db.prepare('SELECT board_id FROM posts WHERE id=?').get(target).board_id,group=db.prepare('SELECT group_id FROM boards WHERE id=?').get(board).group_id;
 assert.throws(()=>db.prepare('UPDATE boards SET enabled=1 WHERE id=?').run(board),/legacy_attachment_private_hold/);
 assert.throws(()=>db.prepare('UPDATE board_groups SET members_only=0 WHERE id=?').run(group),/legacy_attachment_private_hold/);
 assert.throws(()=>db.prepare('INSERT INTO group_members(group_id,user_id) VALUES(?,2)').run(group),/legacy_attachment_private_hold/);
 assert.throws(()=>db.prepare('UPDATE posts SET deleted=1 WHERE id=?').run(target),/legacy_attachment_private_hold/);
 assert.throws(()=>db.prepare('DELETE FROM legacy_attachment_intake WHERE id=?').run(r.files[0].id),/legacy_attachment_delete_requires_cleanup/);
 assert.throws(()=>db.prepare('UPDATE legacy_attachment_intake SET bytes=1 WHERE id=?').run(r.files[0].id),/legacy_attachment_immutable/);
 assert.throws(()=>db.prepare("UPDATE legacy_attachment_intake SET state='active' WHERE id=?").run(r.files[0].id));
 assert.throws(()=>db.prepare("DELETE FROM legacy_import_items WHERE source=? AND kind='post' AND external_id='free-1'").run(source),/legacy_attachment_private_hold/);
 assert.equal(verifyDatabase(db).attachments,0);
 // Nonarchive board and existing source post remain unchanged.
 assert.equal(db.prepare('SELECT body FROM posts WHERE id=1').get().body,'Keep me');
});
test('verified local stage copies a large payload into a new review, resumes without double charging and cancels',async t=>{
 const f=fixture(t,true),snapshot=join(f.dir,'input.sqlite'),db=dbFixture(snapshot);db.close();if(process.platform!=='win32')chmodSync(snapshot,0o600);
 const original=hash(readFileSync(snapshot)),output=join(f.dir,'stage');
 const args={snapshot,packagePath:f.root,source,manifestSha:f.manifestSha,batchSha:plan.digest,actor:1};
 const preview=await runIntake(args);assert.equal(preview.eligible,2);assert.equal(preview.remote_uploaded,false);
 await assert.rejects(runIntake({...args,output}),/incomplete_or_unconfirmed_intake/);assert.ok(!existsSync(output));
 const stage=await runIntake({...args,output,confirm:'stage-private'});
 assert.equal(stage.files,2);assert.equal(stage.bytes,f.raw.summary.logical_bytes);assert.equal(stage.written,2);assert.equal(stage.verified,2);assert.equal(stage.public,false);
 assert.equal(hash(readFileSync(snapshot)),original);
 const staged=join(output,'review.sqlite'),verify=()=>{const x=new DatabaseSync(staged,{readOnly:true});try{checkCurrentSchema(x);verifyDatabase(x);return {rows:x.prepare('SELECT * FROM legacy_attachment_intake ORDER BY id').all(),quota:x.prepare('SELECT used_bytes FROM storage_quota').get().used_bytes}}finally{x.close()}};
 const first=verify();assert.equal(first.quota,stage.bytes);assert.ok(first.rows.every(r=>r.state==='verified'));
 const replay=await runIntake({...args,output,confirm:'stage-private',resume:true});assert.equal(replay.reserved,0);assert.equal(replay.written,0);assert.equal(replay.verified,0);
 // Simulate an interrupted local object copy: the exact missing object is restored.
 unlinkSync(join(output,'objects',first.rows[0].object_key.slice(7)+'.blob'));
 const recovered=await runIntake({...args,output,confirm:'stage-private',resume:true});assert.equal(recovered.written,1);assert.equal(recovered.reserved,0);assert.equal(verify().quota,stage.bytes);
 const cancel=await runIntake({...args,output,confirm:'stage-private',cancel:true});assert.equal(cancel.removed,2);assert.equal(verify().quota,0);assert.equal(verify().rows.length,0);
 assert.ok(existsSync(join(output,'cancelled.json')));assert.ok(!existsSync(join(output,'complete.json')));
 assert.equal(hash(readFileSync(snapshot)),original);
});
test('interrupted reservation stays charged until verified or explicitly cleaned up',t=>{
 const f=fixture(t),p=loadPackage(f.root,source,f.manifestSha),db=dbFixture(),objects=join(f.dir,'mirror');
 mkdirSync(objects,{mode:0o700});t.after(()=>db.close());
 const r=reserveIntake(db,p,1,plan.digest),first=r.files[0],object=join(objects,first.object_key.slice(7)+'.blob');
 assert.throws(()=>verifyIntakeFile(db,p,first,1,objects));
 assert.equal(db.prepare('SELECT state FROM legacy_attachment_intake WHERE id=?').get(first.id).state,'reserved');
 writeFileSync(object,Buffer.alloc(first.bytes,88),{mode:0o600});
 assert.throws(()=>verifyIntakeFile(db,p,first,1,objects),/payload_hash_mismatch/);
 writeFileSync(object,f.payloads[0],{mode:0o600});
 assert.equal(verifyIntakeFile(db,p,first,1,objects),true);assert.equal(verifyIntakeFile(db,p,first,1,objects),false);
 assert.throws(()=>cancelLocalIntake(db,p,2,objects),/active_admin_required/);
 // A directory at the expected key is not deleted and the reservation stays charged.
 unlinkSync(object);mkdirSync(object);assert.throws(()=>cancelLocalIntake(db,p,1,objects),/unsafe_cleanup_object/);
 assert.equal(db.prepare('SELECT used_bytes FROM storage_quota').get().used_bytes,p.logical_bytes);
 rmSync(object,{recursive:true});assert.equal(cancelLocalIntake(db,p,1,objects),2);
 assert.equal(db.prepare('SELECT used_bytes FROM storage_quota').get().used_bytes,0);verifyDatabase(db);
});
