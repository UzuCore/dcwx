// Run the existing bulk lifecycle fixture against an isolated E2E database.
// Earlier HTTP tests may have created valid bulk jobs; measure the delta.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
const state=resolve('.wrangler/e2e');
if(!existsSync(resolve(state,'private/initial-admin.json'))||!existsSync(resolve(state,'v3/d1')))throw Error('Isolated E2E database required');
const cli=resolve('node_modules/wrangler/bin/wrangler.js');
function run(args){
 const r=spawnSync(process.execPath,[cli,'d1','execute','cloudboard-db','--local','--persist-to',state,...args,'--json'],{encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1024*1024});
 if(r.status!==0||r.error)throw Error('Local bulk fixture command failed: '+(r.error?.message||r.stderr||r.status));
 const result=JSON.parse(r.stdout);
 assert.ok(Array.isArray(result)&&result.length>0&&result.every(row=>row.success),'D1 fixture command failed');
 return result;
}
const query=`SELECT
 (SELECT COUNT(*) FROM posts WHERE id IN (900001,900002)) AS fixture_posts,
 (SELECT COUNT(*) FROM posts WHERE id IN (900001,900002) AND deleted=0 AND pinned=0 AND bulk_revision>=4) AS restored,
 (SELECT job_count FROM post_bulk_quota WHERE id=1) AS quota,
 (SELECT COUNT(*) FROM post_bulk_jobs) AS jobs,
 (SELECT COUNT(*) FROM post_bulk_jobs j WHERE EXISTS(SELECT 1 FROM json_each(j.snapshot) s WHERE json_extract(s.value,'$[0]') IN (900001,900002))) AS fixture_jobs,
 (SELECT COUNT(DISTINCT action) FROM post_bulk_jobs j WHERE action IN ('pin','unpin','trash','restore') AND json_array_length(j.snapshot)=2 AND (SELECT COUNT(*) FROM json_each(j.snapshot) s WHERE json_extract(s.value,'$[0]') IN (900001,900002))=2) AS fixture_actions,
 (SELECT COUNT(*) FROM audit_log WHERE action LIKE 'post.bulk_%' AND target IN ('900001','900002')) AS audit_count,
 (SELECT COUNT(*) FROM (SELECT action,target FROM audit_log WHERE action IN ('post.bulk_pin','post.bulk_unpin','post.bulk_trash','post.bulk_restore') AND target IN ('900001','900002') GROUP BY action,target)) AS audit_pairs`;
const snapshot=()=>run(['--command',query])[0].results[0];
const before=snapshot();
console.log('D1 bulk lifecycle baseline: '+JSON.stringify(before));
assert.equal(before.quota,before.jobs,'Bulk quota mismatch before fixture');
for(const k of ['fixture_posts','restored','fixture_jobs','fixture_actions','audit_count','audit_pairs'])assert.equal(before[k],0,'Fixture must not already exist: '+k);
run(['--file',resolve('tests/fixtures/post-bulk.sql')]);
const after=snapshot();
console.log('D1 bulk lifecycle result: '+JSON.stringify(after));
assert.deepEqual({...after},{fixture_posts:2,restored:2,quota:before.quota+4,jobs:before.jobs+4,fixture_jobs:4,fixture_actions:4,audit_count:8,audit_pairs:8});
assert.equal(after.quota,after.jobs,'Bulk quota mismatch after fixture');
console.log('D1 bulk lifecycle and audit PASS');
