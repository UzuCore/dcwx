import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {verifyDump} from '../scripts/backup-verify.mjs';
test('isolated restore verifies schema, integrity and materialized state, rejects broken input',()=>{
 const tmp=mkdtempSync(join(tmpdir(),'cloudboard-backup-test-'));
 try{
  const file=join(tmp,'test.sql'),schema=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort().map(f=>readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8')).join('\n');
  writeFileSync(file,schema);const result=verifyDump(file);assert.equal(result.counts.boards,2);assert.equal(result.counts.operation_status,1);
  writeFileSync(file,schema+'\nUPDATE storage_quota SET used_bytes=1 WHERE id=1;');assert.throws(()=>verifyDump(file),/reservation mismatch/);
  writeFileSync(file,schema+'\nUPDATE report_quota SET total_count=1 WHERE id=1;');assert.throws(()=>verifyDump(file),/Report quota mismatch/);
  writeFileSync(file,schema+'\nUPDATE post_bulk_quota SET job_count=1 WHERE id=1;');assert.throws(()=>verifyDump(file),/Bulk job quota mismatch/);
  writeFileSync(file,schema+"\nATTACH DATABASE ':memory:' AS other;");assert.throws(()=>verifyDump(file),/isolated SQLite/);
  writeFileSync(file,'CREATE TABLE incomplete(id INTEGER);');assert.throws(()=>verifyDump(file),/Required backup table/);
 }finally{rmSync(tmp,{recursive:true,force:true});}
});
