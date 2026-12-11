import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {announcementAudienceSql,planText,planNumber,planBudget,planListSql,planDetailSql,planCreateSql,planEditSql,planReviewSql,planReopenSql,planCancelSql} from '../src/mail-announcements.ts';
import {verifyDatabase} from '../scripts/backup-verify.mjs';
const migrations=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort();
const migration=(name:string)=>readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8');
function db(before='9999'){
 const d=new DatabaseSync(':memory:');
 for(const f of migrations.filter(f=>f<before))d.exec(migration(f));
 d.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','admin@invalid.test','Admin','fixture','admin',10),(2,'member','member@invalid.test','Member','fixture','member',2),(3,'verified','verified@invalid.test','Verified','fixture','member',2),(4,'second','second@invalid.test','Second','fixture','admin',10),(5,'other','other@invalid.test','Other','fixture','member',2); UPDATE users SET email_verified_at=unixepoch() WHERE id IN (1,3,5); INSERT INTO mail_subscriptions(user_id) VALUES(3);");
 return d;
}
const get=(d:DatabaseSync,id:number)=>d.prepare(planDetailSql).get(id)!;
const count=(d:DatabaseSync)=>d.prepare(announcementAudienceSql).get()!.n;
const create=(d:DatabaseSync,actor=1)=>d.prepare(planCreateSql).get('Notice','Plain text',actor,actor,actor);
const edit=(d:DatabaseSync,id:number,rev:number,actor=1)=>d.prepare(planEditSql).get('Updated','New text',actor,id,rev,actor);
const review=(d:DatabaseSync,id:number,rev:number,actor=1)=>d.prepare(planReviewSql).get(actor,actor,id,rev,actor);
const reopen=(d:DatabaseSync,id:number,rev:number,actor=1)=>d.prepare(planReopenSql).get(actor,id,rev,actor);
const cancel=(d:DatabaseSync,id:number,rev:number,actor=1)=>d.prepare(planCancelSql).get(actor,id,rev,actor);
test('announcement text and revision parsing are bounded, plain and normalized',()=>{
 assert.deepEqual(planText('  서비스 공지  ',' 첫째\r\n둘째\r셋째 '),{subject:'서비스 공지',body:'첫째\n둘째\n셋째'});
 assert.deepEqual(planText('Notice','<script>literal</script>'),{subject:'Notice',body:'<script>literal</script>'});
 for(const s of ['', ' ', 'a\nB','a\rB','a\x00B','a\tB','a\x7fB','a'.repeat(121),'\ud800'])assert.equal(planText(s,'body'),null,s);
 for(const b of ['', '   ','a\x00b','a\x01b','a'.repeat(4001),'\udc00'])assert.equal(planText('subject',b),null);
 assert.ok(planText('a'.repeat(120),'b'.repeat(4000)));
 assert.equal(planNumber('0',true),0);assert.equal(planNumber('1'),1);
 for(const v of ['0','01','-1','1.5','1e2','12345678901',' 1','1 '])assert.equal(planNumber(v),null);
});
test('announcement budget is a non-reserving calculation and respects both remaining limits',()=>{
 assert.deepEqual(planBudget({}, {day_attempts:18,month_attempts:299},50),{configured:false,daily:2,monthly:1,todayPotential:1,monthPotential:1});
 assert.deepEqual(planBudget({}, {day_attempts:100,month_attempts:1000},50),{configured:false,daily:0,monthly:0,todayPotential:0,monthPotential:0});
 assert.deepEqual(planBudget({MAIL_DAILY_LIMIT:'101'}, {day_attempts:0,month_attempts:0},100),{configured:false,daily:0,monthly:0,todayPotential:0,monthPotential:0});
 assert.deepEqual(planBudget({MAIL_PROVIDER:'resend',EMAIL_FROM:'notice@invalid.test',RESEND_API_KEY:'re_fixture_test_only'}, {day_attempts:0,month_attempts:0},2),{configured:true,daily:20,monthly:300,todayPotential:2,monthPotential:2});
});
test('only active admins can create, edit and review; stale revisions fail without audit changes',()=>{
 const d=db();
 assert.equal(create(d,2),undefined);assert.throws(()=>d.prepare("INSERT INTO mail_announcement_plans(subject,body,created_by,last_actor_id) VALUES('x','y',2,2)").run(),/mail_plan_unavailable/);
 const id=Number(create(d)!.id);assert.equal(get(d,id).status,'draft');assert.equal(get(d,id).revision,0);
 assert.equal(edit(d,id,0,2),undefined);assert.ok(edit(d,id,0,4));assert.equal(edit(d,id,0),undefined);assert.equal(get(d,id).last_actor_id,4);
 assert.equal(review(d,id,0),undefined);assert.equal(review(d,id,1,2),undefined);assert.ok(review(d,id,1));assert.equal(get(d,id).reviewed_count,1);assert.equal(get(d,id).reviewed_by,1);
 assert.equal(edit(d,id,2),undefined);assert.equal(review(d,id,2),undefined);assert.throws(()=>d.prepare("UPDATE mail_announcement_plans SET subject='tampered',revision=revision+1,updated_at=unixepoch() WHERE id=?").run(id),/mail_plan_immutable_content/);
 assert.deepEqual(d.prepare("SELECT actor_id,action,target FROM audit_log WHERE action LIKE 'mail.plan.%' ORDER BY id").all().map(r=>[r.actor_id,r.action,r.target]),[[1,'mail.plan.create',id+':0'],[4,'mail.plan.edit',id+':1'],[1,'mail.plan.review',id+':2']]);
 assert.equal(d.prepare(planListSql).get()!.subject,'Updated');
 verifyDatabase(d);d.close();
});
test('review records aggregate only; changes in consent do not rewrite history or reserve delivery',()=>{
 const d=db(),id=Number(create(d)!.id);
 const before=d.prepare('SELECT * FROM mail_usage').get();
 assert.equal(count(d),1);
 assert.ok(review(d,id,0));assert.equal(get(d,id).reviewed_count,1);
 d.exec("INSERT INTO mail_subscriptions(user_id) VALUES(5);DELETE FROM mail_subscriptions WHERE user_id=3");
 assert.equal(count(d),1);
 d.exec("UPDATE users SET active=0 WHERE id=5");assert.equal(count(d),0);
 assert.equal(get(d,id).reviewed_count,1);
 assert.ok(reopen(d,id,1));assert.equal(get(d,id).reviewed_count,null);assert.equal(get(d,id).reviewed_at,null);
 assert.ok(edit(d,id,2));assert.ok(review(d,id,3));assert.equal(get(d,id).reviewed_count,0);
 assert.ok(cancel(d,id,4));assert.equal(get(d,id).status,'cancelled');assert.equal(get(d,id).reviewed_count,0);
 assert.equal(reopen(d,id,5),undefined);assert.equal(cancel(d,id,5),undefined);assert.equal(edit(d,id,5),undefined);
 assert.throws(()=>d.prepare('DELETE FROM mail_announcement_plans WHERE id=?').run(id),/mail_plan_preserved/);
 assert.deepEqual(d.prepare('SELECT * FROM mail_usage').get(),before);
 assert.deepEqual(d.prepare('PRAGMA table_info(mail_announcement_plans)').all().map(r=>r.name),['id','subject','body','status','revision','created_by','last_actor_id','created_at','updated_at','reviewed_by','reviewed_at','reviewed_count']);
 assert.equal(d.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE type='table' AND name LIKE 'mail_%'").get()!.n,3);
 verifyDatabase(d);d.close();
});
test('DB guards reject forged review count, invalid revisions, content changes and role downgrade',()=>{
 const d=db(),id=Number(create(d)!.id);
 assert.throws(()=>d.prepare("UPDATE mail_announcement_plans SET status='reviewed',reviewed_by=1,reviewed_at=unixepoch(),reviewed_count=3,updated_at=unixepoch(),revision=1 WHERE id=?").run(id),/mail_plan_review/);
 assert.throws(()=>d.prepare("UPDATE mail_announcement_plans SET subject='changed',updated_at=unixepoch(),revision=4 WHERE id=?").run(id),/mail_plan_transition/);
 assert.ok(review(d,id,0));assert.throws(()=>d.prepare("UPDATE mail_announcement_plans SET status='cancelled',reviewed_by=NULL,reviewed_at=NULL,reviewed_count=NULL,updated_at=unixepoch(),revision=2 WHERE id=?").run(id),/mail_plan_review_history/);
 assert.ok(reopen(d,id,1));d.exec("UPDATE users SET role='member',level=2 WHERE id=4");
 assert.equal(edit(d,id,2,4),undefined);
 assert.throws(()=>d.prepare("UPDATE mail_announcement_plans SET subject='changed',last_actor_id=4,updated_at=unixepoch(),revision=3 WHERE id=?").run(id),/mail_plan_transition/);
 assert.ok(cancel(d,id,2));assert.equal(get(d,id).reviewed_by,null);verifyDatabase(d);d.close();
});
test('new migration preserves account, subscription, mail budget and settings; total history is bounded',()=>{
 const d=db('0029'),tables=['users','mail_subscriptions','mail_usage','settings','sessions'];
 const before=tables.map(t=>d.prepare('SELECT * FROM '+t).all());
 d.exec(migration('0029_mail_announcement_plans.sql'));
 assert.deepEqual(tables.map(t=>d.prepare('SELECT * FROM '+t).all()),before);
 d.exec('BEGIN');for(let i=0;i<100;i++)assert.ok(create(d));d.exec('COMMIT');
 assert.equal(d.prepare(planListSql).all().length,100);assert.throws(()=>create(d),/mail_plan_unavailable/);
 verifyDatabase(d);d.close();
});
test('release upgrade with 0016 already applied converges to the current schema and preserves fixture data',()=>{
 const fresh=new DatabaseSync(':memory:'),upgraded=new DatabaseSync(':memory:');
 for(const f of migrations)fresh.exec(migration(f));
 for(const f of migrations.filter(f=>f<'0014'||f.startsWith('0016')))upgraded.exec(migration(f));
 const seed="INSERT INTO users(id,username,email,display_name,password_hash,role,level,created_at) VALUES(1,'qaadmin','qa@invalid.test','QA','fixture','admin',10,946684800); INSERT INTO posts(id,board_id,author_id,title,body,created_at,updated_at) VALUES(100,2,1,'Existing fixture','Keep me',946684800,946684800); INSERT INTO comments(id,post_id,author_id,body,created_at) VALUES(101,100,1,'Existing reply',946684801); UPDATE settings SET value='0' WHERE key='registration';";
 upgraded.exec(seed);fresh.exec(seed);
 for(const f of migrations.filter(f=>f>='0014'&&!f.startsWith('0016')))upgraded.exec(migration(f));
 const schema="SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type,name";
 assert.deepEqual(upgraded.prepare(schema).all(),fresh.prepare(schema).all());
 for(const t of ['users','posts','comments','settings','boards','board_groups','mail_usage','mail_subscriptions','mail_announcement_plans']){
  const sort=(rows:any[])=>rows.map(r=>JSON.stringify(r)).sort();
  assert.deepEqual(sort(upgraded.prepare('SELECT * FROM '+t).all()),sort(fresh.prepare('SELECT * FROM '+t).all()),t);
 }
 verifyDatabase(upgraded);fresh.close();upgraded.close();
});
