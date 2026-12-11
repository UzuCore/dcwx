import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {convertGnuboard5,discoverGnuboard5,sourceTime,runConverter} from '../scripts/gnuboard5-convert.mjs';
import {readMysqlDump} from '../scripts/gnuboard5-sql.mjs';
import {normalizeImport,runImport} from '../scripts/legacy-import.mjs';
import {verifyDatabase} from '../scripts/backup-verify.mjs';
import {fixtureDump,fixtureConfig,post,comment,timestamp} from './fixtures/gnuboard5.mjs';
const now=1800000000;
test('G5 catalog and normal implicit/explicit extended INSERT dumps preserve Korean, escapes and comment relationships',()=>{
 for(const explicit of [false,true]){
  const dump=fixtureDump({explicit}),catalog=discoverGnuboard5(dump,'g5_');
  assert.deepEqual(catalog.boards,[{table:'free',group:'public',posts:1,comments:2,candidate:true,reason:null}]);
  const {legacy,mapping,report}=convertGnuboard5(dump,fixtureConfig(),now);
  assert.equal(report.complete,true);assert.equal(report.exportable,true);assert.deepEqual(report.included,{boards:1,posts:1,comments:2,authors:2});
  assert.equal(legacy.posts[0].title,"한글 제목 '따옴표'");assert.equal(legacy.posts[0].body,"한글 😀\nA; B\\C 'quoted' /* text */");
  assert.equal(legacy.posts[0].created_at,Date.UTC(2024,0,2)/1000);assert.equal(legacy.posts[0].updated_at,legacy.posts[0].created_at);
  assert.equal(legacy.comments.find(c=>c.id==='free-3').parent_id,'free-2');
  assert.deepEqual(mapping.authors,[{source_id:'old_commenter',user_id:null},{source_id:'old_writer',user_id:null}]);
  assert.throws(()=>normalizeImport(legacy,mapping,now),/author_mapping/);
  const all=JSON.stringify({legacy,mapping,report});for(const value of ['SYNTHETIC_UNUSED_HASH','SYNTHETIC_MEMBER_HASH','unused@invalid.test','192.0.2.10'])assert.ok(!all.includes(value));
 }
});
test('restricted groups and board policies remain withheld; no content appears in the report',()=>{
 const boards=[{table:'free',rows:[post(1)]},{table:'secret',rows:[post(1,{wr_content:'PRIVATE_MARKER'})],meta:{gr_id:'private'}},{table:'paid',rows:[post(1)],meta:{bo_read_point:-1}},{table:'cert',rows:[post(1)],meta:{bo_use_cert:'adult'}},{table:'members',rows:[post(1)],meta:{bo_read_level:2}},{table:'device',rows:[post(1)],meta:{bo_device:'mobile'}}];
 const groups=[{gr_id:'public',gr_device:'both',gr_use_access:0},{gr_id:'private',gr_device:'both',gr_use_access:1}];
 const dump=fixtureDump({boards,groups}),config=fixtureConfig(boards.map(b=>b.table));
 const catalog=discoverGnuboard5(dump,'g5_');assert.equal(catalog.boards.filter(b=>b.candidate).length,1);
 const {legacy,report}=convertGnuboard5(dump,config,now);
 assert.equal(legacy.posts.length,1);assert.deepEqual(report.held,{boards:5,posts:5,comments:0});assert.equal(report.reasons.restricted_group,1);assert.equal(report.reasons.restricted_board,4);
 assert.ok(!JSON.stringify({legacy,report}).includes('PRIVATE_MARKER'));
});
test('unsupported attachments, private comments, notice, HTML, linked content and deeper replies withhold entire threads',()=>{
 const rows=[post(1),post(10,{wr_file:1}),post(20,{wr_comment:1}),comment(21,20,{wr_option:'secret',wr_content:'SECRET_COMMENT'}),post(30,{wr_option:'html1',wr_content:'<b>HTML</b>'}),post(40),post(50,{wr_link1:'https://invalid.test'}),post(60,{wr_1:'custom'}),post(70,{mb_id:''}),post(80,{wr_comment:2}),comment(81,80),comment(82,80,{wr_comment_reply:'AA'}),post(90),post(91,{wr_num:-90,wr_reply:'A'}),post(100)];
 const result=convertGnuboard5(fixtureDump({boards:[{table:'free',rows,meta:{bo_notice:'40'}}],files:[{bo_table:'free',wr_id:100}]}),fixtureConfig(),now);
 assert.equal(result.legacy.posts.length,1);assert.equal(result.legacy.comments.length,0);assert.deepEqual(result.report.held,{boards:0,posts:11,comments:3});
 for(const key of ['attachment','secret_content','html_or_unknown_option','pinned_post','external_link_field','custom_field','anonymous_or_unsupported_author','unsupported_comment_tree','post_reply_tree'])assert.ok(result.report.reasons[key],key);
 assert.ok(!JSON.stringify(result).includes('SECRET_COMMENT'));assert.equal(result.report.held_records.length,11);
});
test('missing tables or metadata, duplicate IDs, stale counts and orphan relationships refuse conversion',()=>{
 const base=fixtureDump();
 for(const [sql,pattern] of [
  [base.replace(/DROP TABLE IF EXISTS .g5_board_file.;[\s\S]*?(?=DROP TABLE IF EXISTS .g5_member.;)/,''),/missing_required_table/],
  [fixtureDump({boards:[{table:'free',rows:[post(1)],meta:{bo_count_write:2}}]}),/source_board_count_mismatch/],
  [fixtureDump({boards:[{table:'free',rows:[post(1),post(1)]}]}),/duplicate_source_row/],
  [fixtureDump({boards:[{table:'free',rows:[post(1),comment(2,999)]}]}),/orphan_comment/],
  [fixtureDump({files:[{bo_table:'free',wr_id:999}]}),/orphan_file/],
  [fixtureDump({boards:[{table:'free',rows:[post(1)],meta:{bo_notice:'999'}}]}),/invalid_notice_metadata/]
 ])assert.throws(()=>convertGnuboard5(sql,fixtureConfig(),now),pattern);
});
test('parser handles quoted semicolons and doubled apostrophes but rejects SQL expressions, mutations and binary text',()=>{
 const selected=new Map([['g5_test',['id','body']]]);
 const src="CREATE TABLE g5_test (id int, body text, KEY idx(id)); INSERT INTO g5_test VALUES (1,'a''b;-- inside'),(2,'c');";
 assert.deepEqual(readMysqlDump(src,selected).tables.get('g5_test').map(r=>({...r})),[{id:'1',body:"a'b;-- inside"},{id:'2',body:'c'}]);
 for(const [sql,pattern] of [
  [src+' UPDATE g5_test SET body=1;',/unsupported_sql/],
  [src+' /*!50000 DELETE FROM g5_test */;',/unsupported_executable_comment/],
  [src+' DROP TABLE g5_test;',/table_redefinition/],
  ["SET SQL_MODE='NO_BACKSLASH_ESCAPES';"+src,/unsupported_sql_mode/],
  ["/*!40101 SET NAMES euckr */;"+src,/unsupported_encoding/],
  ["CREATE TABLE g5_test (id int,body text); INSERT INTO g5_test VALUES (1,CONCAT('a','b'));",/unsupported_value/],
  ["CREATE TABLE g5_test (id int,body text); INSERT INTO g5_test VALUES (1,0x4142);",/unsupported_binary_column/],
  ["CREATE TABLE g5_test (id int,body text); INSERT INTO g5_test VALUES (1,'unterminated);",/unterminated_string/]
 ])assert.throws(()=>readMysqlDump(sql,selected),pattern);
 assert.throws(()=>readMysqlDump(src,selected,1),/row_limit/);
});
test('custom prefixes, timezone offsets and comment-count consistency are validated',()=>{
 const dump=fixtureDump({prefix:'site42_',explicit:true});
 const c=fixtureConfig(['free'],'site42_');c.timezone_offset_minutes=0;
 assert.equal(convertGnuboard5(dump,c,now).legacy.posts[0].created_at,Date.UTC(2024,0,2,9)/1000);
 for(const v of ['2024-02-30 09:00:00','0000-00-00 00:00:00','2024-01-02 25:00:00','2099-01-01 00:00:00'])assert.equal(sourceTime(v,540,now),null);
 assert.throws(()=>convertGnuboard5(dump,{...c,timezone_offset_minutes:9999},now),/converter_config/);
 assert.throws(()=>convertGnuboard5(dump,{...c,boards:[...c.boards,...c.boards]},now),/converter_board_duplicate/);
 const {report}=convertGnuboard5(fixtureDump({boards:[{table:'free',rows:[post(1,{wr_comment:3}),comment(2,1)]}]}),fixtureConfig(),now);
 assert.equal(report.reasons.post_comment_count_mismatch,1);assert.equal(report.exportable,false);
});
test('file conversion defaults to scan, requires explicit subset review and never overwrites source or existing output',()=>{
 const dir=mkdtempSync(join(tmpdir(),'g5-convert-'));
 try{
  const dump=join(dir,'source.sql'),config=join(dir,'config.json'),output=join(dir,'review');
  const src=fixtureDump({boards:[{table:'free',rows:[post(1),post(2,{wr_option:'secret'})]}]});
  writeFileSync(dump,src);writeFileSync(config,JSON.stringify(fixtureConfig()));
  assert.equal(runConverter({dump,config}).output_written,false);assert.ok(!existsSync(output));
  assert.throws(()=>runConverter({dump,config,output}),/conversion_confirmation_required/);
  assert.throws(()=>runConverter({dump,config,output,confirm:'reviewed-public'}),/held_records_require_review/);assert.ok(!existsSync(output));
  assert.equal(runConverter({dump,config,output,confirm:'reviewed-public-subset'}).output_written,true);
  const original=readFileSync(join(output,'legacy.json'),'utf8');
  assert.equal(JSON.parse(original).posts.length,1);assert.equal(readFileSync(dump,'utf8'),src);
  assert.throws(()=>runConverter({dump,config,output,confirm:'reviewed-public-subset'}),/output_must_be_new_directory/);assert.equal(readFileSync(join(output,'legacy.json'),'utf8'),original);
  writeFileSync(dump,Buffer.from([0xff,0xff]));assert.throws(()=>runConverter({dump,config}),/invalid_utf8/);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('converter output flows through actual legacy staging with verified explicit synthetic mapping',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'g5-stage-'));
 try{
  const dump=join(dir,'source.sql'),config=join(dir,'config.json'),output=join(dir,'converted'),snapshot=join(dir,'current.sql'),stage=join(dir,'review.sqlite');
  const src=fixtureDump();writeFileSync(dump,src);writeFileSync(config,JSON.stringify(fixtureConfig()));
  runConverter({dump,config,output,confirm:'reviewed-public'});
  const input=join(output,'legacy.json'),mapping=join(output,'author-map.json'),map=JSON.parse(readFileSync(mapping,'utf8'));
  const schema=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort().map(f=>readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8')).join('\n');
  const seed="INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','a@invalid.test','Admin','fixture','admin',10),(2,'writer','w@invalid.test','Writer','fixture','member',2),(3,'commenter','c@invalid.test','Commenter','fixture','member',2); INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,2,'Existing','Keep me');";
  writeFileSync(snapshot,schema+'\n'+seed);
  await assert.rejects(runImport({snapshot,input,mapping,actor:1}),/author_mapping/);
  for(const a of map.authors)a.user_id=a.source_id==='old_writer'?2:3;writeFileSync(mapping,JSON.stringify(map));
  const before=readFileSync(snapshot,'utf8'),preview=await runImport({snapshot,input,mapping,actor:1});
  assert.equal(preview.mode,'preview');assert.equal(preview.posts,1);assert.equal(preview.comments,2);
  const result=await runImport({snapshot,input,mapping,actor:1,output:stage});assert.equal(result.output_written,true);
  assert.equal(readFileSync(snapshot,'utf8'),before);assert.equal(readFileSync(dump,'utf8'),src);
  const db=new DatabaseSync(stage,{readOnly:true});
  try{
   assert.equal(verifyDatabase(db).posts,2);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM comments').get().n,2);
   assert.ok(db.prepare("SELECT 1 FROM boards b JOIN board_groups g ON g.id=b.group_id WHERE b.slug='archive-1' AND b.enabled=0 AND b.read_level=10 AND g.members_only=1").get());
   const row=db.prepare("SELECT * FROM posts WHERE title=?").get("한글 제목 '따옴표'");assert.equal(row.author_id,2);assert.equal(row.body,"한글 😀\nA; B\\C 'quoted' /* text */");
   assert.equal(db.prepare("SELECT COUNT(*) AS n FROM legacy_import_items WHERE source='g5-fixture'").get().n,4);
  }finally{db.close()}
 }finally{rmSync(dir,{recursive:true,force:true})}
});
