import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {reviewLegacyMembers,runMemberReview} from '../scripts/gnuboard5-member-review.mjs';
const now=1800000000;
const member=(id,username,fields={})=>({mb_no:id,mb_id:username,mb_nick:'Test member',mb_level:2,mb_point:100,mb_datetime:'2024-01-02 09:00:00',mb_leave_date:'',mb_intercept_date:'',mb_email_certify:'2024-01-03 09:00:00',...fields});
const roster=(members=[member(1,'old_user')],authorship=[{source_id:'old_user',posts:1,comments:2}])=>({format:'cloudboard-gnuboard5-roster-v1',source:'g5-test',timezone_offset_minutes:540,members,authorship});
test('historical membership, author counts, points and levels are retained without granting accounts or verification',()=>{
 const raw=roster([member(1,'Old_User',{mb_level:5,mb_point:55}),member(2,'another_user',{mb_point:20})],[{source_id:'Old_User',posts:1,comments:2}]);
 const before=JSON.stringify(raw),result=reviewLegacyMembers(raw,now);
 assert.equal(JSON.stringify(raw),before);assert.equal(result.summary.members,2);assert.equal(result.summary.authors,1);assert.equal(result.summary.ordinary_identity_review,2);assert.equal(result.summary.source_points_total,75);
 const m=result.members[0];assert.equal(m.proposed_username,'old_user');assert.equal(m.source_level,5);assert.equal(m.source_points,55);assert.equal(m.source_created_at,Date.UTC(2024,0,2)/1000);
 assert.equal(m.source_email_certification_recorded,true);assert.equal(m.target_email_verified,false);assert.equal(m.target_user_id,null);assert.equal(m.target_level,null);assert.equal(m.target_points,null);assert.equal(m.state,'identity_verification_required');
 assert.deepEqual(result.author_map.authors,[{source_id:'Old_User',user_id:null}]);
 assert.equal(result.summary.active_accounts_created,0);assert.equal(result.policy.automatic_matching,false);
});
test('withdrawn, blocked, privileged, case collisions, invalid usernames and out-of-range source data require review',()=>{
 const r=reviewLegacyMembers(roster([
  member(1,'admin',{mb_level:10}),member(2,'withdrawn',{mb_leave_date:'20250101'}),member(3,'blocked',{mb_intercept_date:'20260101'}),member(4,'Case_User'),member(5,'case_user'),member(6,'ab',{mb_nick:'',mb_level:0,mb_point:-1,mb_datetime:'0000-00-00 00:00:00'}),member(7,'privileged',{mb_level:10}),member(8,'good_user',{mb_email_certify:'0000-00-00 00:00:00'})
 ],[{source_id:'admin',posts:1,comments:0},{source_id:'missing_user',posts:2,comments:3}]),now);
 assert.equal(r.summary.manual_review,7);assert.equal(r.summary.ordinary_identity_review,1);
 assert.equal(r.summary.source_privileged,2);assert.equal(r.summary.source_withdrawn,1);assert.equal(r.summary.source_blocked,1);assert.equal(r.summary.reason_counts.username_case_collision,2);
 for(const reason of ['username_invalid','display_name_invalid','source_level_invalid','point_balance_out_of_range','invalid_join_datetime'])assert.ok(r.members[5].reasons.includes(reason),reason);
 assert.equal(r.members[0].proposed_username,null);assert.equal(r.members[3].proposed_username,null);assert.equal(r.members[6].proposed_username,null);
 assert.equal(r.members[7].source_email_certification_recorded,false);
 assert.equal(r.summary.missing_source_authors,1);assert.equal(r.summary.missing_author_posts,2);assert.equal(r.summary.missing_author_comments,3);
 assert.deepEqual(r.missing_authors,[{source_id:'missing_user',posts:2,comments:3}]);
});
test('member intake rejects credential-bearing fields, duplicates, malformed counts and invalid source metadata',()=>{
 const base=roster();
 for(const edit of [
  r=>r.members[0].mb_password='not allowed',r=>r.members[0].mb_email='unused@invalid.test',
  r=>r.members.push({...r.members[0],mb_no:2}),r=>r.members.push({...r.members[0],mb_id:'second'}),
  r=>r.authorship.push({...r.authorship[0]}),r=>r.authorship[0].posts=-1,r=>r.authorship[0].comments=15001,
  r=>r.authorship[0].target_user_id=3,r=>r.timezone_offset_minutes=9999,r=>r.members[0].mb_no=0,
  r=>r.members[0].mb_point=1.5
 ]){const r=structuredClone(base);edit(r);assert.throws(()=>reviewLegacyMembers(r,now));}
});
test('offline roster command creates only an explicitly requested new report and does not overwrite files',()=>{
 const dir=mkdtempSync(join(tmpdir(),'g5-member-review-'));
 try{
  const input=join(dir,'input.json'),output=join(dir,'report.json'),raw=JSON.stringify(roster());
  writeFileSync(input,raw);assert.equal(runMemberReview({input}).output_written,false);assert.ok(!existsSync(output));
  assert.equal(runMemberReview({input,output}).output_written,true);
  const saved=readFileSync(output,'utf8');assert.equal(JSON.parse(saved).members[0].target_user_id,null);
  assert.throws(()=>runMemberReview({input,output}),/EEXIST/);assert.equal(readFileSync(output,'utf8'),saved);assert.equal(readFileSync(input,'utf8'),raw);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
