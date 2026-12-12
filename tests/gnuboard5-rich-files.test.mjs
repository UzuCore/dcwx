import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,mkdtempSync,writeFileSync,rmSync,mkdirSync,symlinkSync,linkSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {fixtureDump,fixtureConfig,post,comment} from './fixtures/gnuboard5.mjs';
import {legacyRich,legacyRichPresentation} from '../scripts/legacy-rich.mjs';
import {convertGnuboard5} from '../scripts/gnuboard5-convert.mjs';
import {normalizeImport,applyImport,checkCurrentSchema,runImport} from '../scripts/legacy-import.mjs';
import {inventoryGnuboard5,runInventory,safeSegment} from '../scripts/gnuboard5-files.mjs';
import {renderBody} from '../src/editor.ts';
import {verifyDatabase} from '../scripts/backup-verify.mjs';

const now=1800000000;
const richConfig=()=>({...fixtureConfig(),html_mode:'safe'});
const mapIds=m=>({...m,authors:m.authors.map(a=>({...a,user_id:a.source_id==='old_writer'?2:3}))});
const makeDump=(rows,files=[],extra={})=>fixtureDump({boards:[{table:'free',rows}],files,...extra});
const file=(id,fields={})=>({bo_table:'free',wr_id:id,bf_file:'stored-'+id+'.bin',bf_source:'original-'+id+'.bin',bf_filesize:4,...fields});
const schema=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort().map(f=>readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8')).join('\n');
const seed="INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','a@invalid.test','Admin','fixture','admin',10),(2,'writer','w@invalid.test','Writer','fixture','member',2),(3,'commenter','c@invalid.test','Commenter','fixture','member',2); INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,2,'Existing','Keep me');";
test('reviewed presentation normalization is explicit, bounded and rejects unsafe markup',()=>{
 const raw='<p dir="ltr" class="editor-text"><span style="font-family:Arial;font-size:12px;color:#123456">Text</span> <a href="https://example.invalid/" rel="noopener" target="_blank">Link</a></p>';
 assert.equal(legacyRich(raw),null);
 const r=legacyRichPresentation(raw);
 const broader=legacyRichPresentation('<h1>Heading</h1><ol start="1"><li style="font-size:14.6667px;color:#ffffff"><span style="background-color:#000000;text-decoration:underline">List</span></li></ol>');
 assert.ok(broader&&broader.html==='<h2>Heading</h2><ol><li><span>List</span></li></ol>');
 assert.ok(broader.changes.includes('heading-h1-to-h2')&&broader.changes.includes('style:background-color'));
 assert.equal(legacyRichPresentation('<ol start="5"><li>Item</li></ol>'),null);
 assert.ok(r&&r.changes.includes('style:font-family')&&r.changes.includes('link-target'));
 assert.deepEqual(legacyRich(r.html),{html:r.html,text:r.text});
 for(const html of [
  '<p style="display:none">Hidden</p>','<p style="visibility:hidden">Hidden</p>',
  '<span class="spoiler">Hidden</span>','<p style="font-family:url(https://example.invalid)">Text</p>',
  '<p style="color:transparent">Hidden</p>','<p style="position:absolute">Text</p>',
  '<p onclick="alert(1)" dir="ltr">Text</p>','<p dir="rtl">Text</p>',
  '<p dir="ltr"><img src="https://example.invalid/x.png"></p>',
  '<p dir="ltr"><a href="javascript:alert(1)">Link</a></p>',
  '<p dir="ltr"><script>bad()</script>Text</p>','<p style="font-size:0px">Hidden</p>'
 ])assert.equal(legacyRichPresentation(html),null,html);
});
test('selected source board can have a distinct target name and slug without changing its provenance',()=>{
 const dump=fixtureDump({boards:[{table:'free',rows:[post(1)]},{table:'roms',rows:[post(1)]},{table:'trans',rows:[post(1)]}]});
 const c=fixtureConfig();c.boards=[{table:'free',slug:'patch',name:'게임패치'}];
 const {legacy,mapping,report}=convertGnuboard5(dump,c,now);
 assert.deepEqual(legacy.boards,[{id:'free',slug:'patch',name:'게임패치',visibility:'public'}]);
 assert.equal(legacy.posts[0].id,'free-1');assert.equal(legacy.posts[0].board_id,'free');assert.equal(report.included.posts,1);
 assert.equal(normalizeImport(legacy,mapIds(mapping),now).boards[0].slug,'patch');
 for(const name of ['',' ','a\nb','x'.repeat(81)])assert.throws(()=>convertGnuboard5(dump,{...c,boards:[{...c.boards[0],name}]},now),/converter_board_config/);
});
test('explicit notice mode preserves pin state in the private review database while retaining older strict formats',()=>{
 const dump=fixtureDump({boards:[{table:'free',rows:[post(1,{wr_option:'html1',wr_content:'<p>Notice <b>bold</b></p>'}),post(2),post(3,{wr_option:'secret'}),post(4,{wr_file:1})],meta:{bo_notice:'1,3,4'}}],files:[file(4)]});
 const defaults=convertGnuboard5(dump,richConfig(),now);
 assert.equal(defaults.legacy.posts.length,1);assert.equal(defaults.report.reasons.pinned_post,1);
 const {legacy,mapping,report}=convertGnuboard5(dump,{...richConfig(),notice_mode:'preserve'},now);
 assert.equal(legacy.format,'cloudboard-public-notices-v1');assert.equal(report.pinned_posts,1);assert.equal(report.held.posts,2);
 assert.equal(legacy.posts.find(p=>p.id==='free-1').pinned,true);assert.equal(legacy.posts.find(p=>p.id==='free-2').pinned,false);
 assert.equal(report.reasons.secret_content,1);assert.equal(report.reasons.attachment,1);
 const plan=normalizeImport(legacy,mapIds(mapping),now);
 for(const format of ['cloudboard-public-text-v1','cloudboard-public-rich-v1'])assert.throws(()=>normalizeImport({...legacy,format},mapIds(mapping),now));
 const changed=structuredClone(legacy);changed.posts.find(p=>p.id==='free-1').pinned=false;
 assert.notEqual(normalizeImport(changed,mapIds(mapping),now).digest,plan.digest);
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(schema+'\n'+seed);checkCurrentSchema(db);
  assert.equal(applyImport(db,plan,1).status,'staged');assert.equal(applyImport(db,plan,1).status,'already_imported');
  const pinned=db.prepare("SELECT p.pinned,p.body_html,b.enabled,b.read_level,g.members_only FROM posts p JOIN boards b ON b.id=p.board_id JOIN board_groups g ON g.id=b.group_id WHERE b.slug='archive-1' AND p.pinned=1").get();
  assert.deepEqual({...pinned},{pinned:1,body_html:'<p>Notice <strong>bold</strong></p>',enabled:0,read_level:10,members_only:1});
  assert.equal(verifyDatabase(db).posts,3);
 }finally{db.close()}
});
test('opt-in HTML1/HTML2 preserve safe formatting and newline semantics, default text converter remains unchanged',()=>{
 const dump=makeDump([post(1,{wr_option:'html1',wr_content:'<p>한글 <b>강조</b> &amp; <i>기울임</i></p><ul><li>목록</li></ul>'}),post(2,{wr_option:'html2,mail',wr_content:'첫째\r\n둘째'}),post(3,{wr_option:'',wr_content:'<b>literal</b>'})]);
 const old=convertGnuboard5(dump,fixtureConfig(),now);
 assert.equal(old.legacy.format,'cloudboard-public-text-v1');assert.equal(old.legacy.posts.length,1);assert.equal(old.report.held.posts,2);
 const {legacy,mapping,report}=convertGnuboard5(dump,richConfig(),now);
 assert.equal(legacy.format,'cloudboard-public-rich-v1');assert.equal(report.rich_posts,2);assert.equal(report.complete,true);
 const [a,b,c]=legacy.posts;
 assert.equal(a.body_html,'<p>한글 <strong>강조</strong> &amp; <em>기울임</em></p><ul><li>목록</li></ul>');
 assert.equal(a.body,'한글 강조 & 기울임\n\n목록');
 assert.equal(b.body_html,'첫째<br>둘째');assert.equal(b.body,'첫째\n둘째');
 assert.equal(c.format,'text');assert.ok(!Object.hasOwn(c,'body_html'));assert.equal(c.body,'<b>literal</b>');
 assert.equal(normalizeImport(legacy,mapIds(mapping),now).posts.length,3);
});
test('HTML subset holds unsafe or unsupported markup rather than discarding it; links and tables are canonical',()=>{
 const ok=legacyRich('<table><tr><td colspan="2">A</td></tr></table><p><a href="https://example.invalid/path?a=1&amp;b=2">link</a></p>');
 assert.ok(ok);assert.ok(ok.html.includes('<tbody>'));assert.ok(ok.html.includes('rel="nofollow ugc noopener noreferrer"'));assert.deepEqual(legacyRich(ok.html),ok);
 for(const raw of ['<img src="https://example.invalid/secret.png">text','<p onclick="x()">text</p>','<script>bad</script>text','<svg><text>data</text></svg>text','<p style="color:red">text</p>','<iframe src="https://example.invalid"></iframe>text','<a href="javascript:alert(1)">text</a>','<a href="/bbs/view.php">text</a>','<a href="#section">text</a>','<a href="https://u:p@example.invalid/">text</a>','<html><body>text</body></html>','<p>text</p><!-- hidden -->','{이미지:0}','<p>&#1;</p>','<p>text</p><form>data</form>'])assert.equal(legacyRich(raw),null,raw);
 assert.equal(legacyRich('<p\n>line</p>',{autoBreak:true}),null);
 assert.equal(legacyRich('<pre>A\nB</pre>',{autoBreak:true}),null);
 assert.equal(legacyRich('<table>\n<tr><td>x</td></tr></table>',{autoBreak:true}),null);
 assert.equal(legacyRich('<b>'.repeat(60)+'x'+'</b>'.repeat(60)),null);
 assert.equal(legacyRich('a'.repeat(50001)),null);
});
test('HTML opt-in retains entire thread when any row, comment or inline media is unsupported',()=>{
 const rows=[post(1,{wr_option:'html1',wr_content:'<p>safe</p>'}),post(2,{wr_option:'html1,secret',wr_content:'PRIVATE_TEXT'}),post(3,{wr_option:'html1',wr_content:'<p style="color:red">unsupported</p>'}),post(4,{wr_content:'{이미지:0}'}),post(5,{wr_option:'html1',wr_content:'<p>safe</p>',wr_comment:1}),comment(6,5,{wr_option:'secret',wr_content:'PRIVATE_COMMENT'}),post(7,{wr_option:'html1',wr_content:'<p>safe</p>',wr_file:1})];
 const {legacy,report}=convertGnuboard5(makeDump(rows,[file(7)]),richConfig(),now);
 assert.equal(legacy.posts.length,1);assert.equal(report.rich_posts,1);assert.deepEqual(report.held,{boards:0,posts:5,comments:1});
 assert.equal(report.reasons.secret_content,2);assert.equal(report.reasons.unsupported_html,1);assert.equal(report.reasons.inline_attachment,1);assert.equal(report.reasons.attachment,1);
 assert.ok(!JSON.stringify({legacy,report}).includes('PRIVATE_TEXT'));assert.ok(!JSON.stringify({legacy,report}).includes('PRIVATE_COMMENT'));
});
test('import independently rejects noncanonical or tampered HTML and preserves v1 digest shape',()=>{
 const dump=makeDump([post(1,{wr_option:'html1',wr_content:'<p>Text <b>bold</b></p>'})]);
 const {legacy,mapping}=convertGnuboard5(dump,richConfig(),now),map=mapIds(mapping);
 const normalized=normalizeImport(legacy,map,now);
 for(const change of [r=>r.format='cloudboard-public-text-v1',r=>r.posts[0].body+=' hidden',r=>r.posts[0].body_html='<p>Text <b>bold</b></p>',r=>r.posts[0].body_html='<img src="/media/1/2">Text bold',r=>r.posts[0].body_html='<script>bad</script>'+r.posts[0].body_html,r=>r.posts[0].attachment_count=1]){
  const copy=structuredClone(legacy);change(copy);assert.throws(()=>normalizeImport(copy,map,now));
 }
 const textPlan=convertGnuboard5(makeDump([post(1)]),fixtureConfig(),now),t=normalizeImport(textPlan.legacy,mapIds(textPlan.mapping),now);
 assert.ok(!Object.hasOwn(t.posts[0],'body_html'));
 const changed=structuredClone(legacy);changed.posts[0].body_html='<p>Text <em>bold</em></p>';
 assert.notEqual(normalizeImport(changed,map,now).digest,normalized.digest);
});
test('rich import creates a verified private SQLite review with text fallback and original data preserved',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'g5-rich-stage-'));
 try{
  const {legacy,mapping}=convertGnuboard5(makeDump([post(1,{wr_option:'html1',wr_content:'<p>한글 <b>bold</b></p>',wr_comment:1}),comment(2,1)]),richConfig(),now);
  const snapshot=join(dir,'trusted.sql'),input=join(dir,'legacy.json'),map=join(dir,'map.json'),output=join(dir,'review.sqlite');
  writeFileSync(snapshot,schema+'\n'+seed);writeFileSync(input,JSON.stringify(legacy));writeFileSync(map,JSON.stringify(mapIds(mapping)));
  const original=readFileSync(snapshot,'utf8');
  assert.equal((await runImport({snapshot,input,mapping:map,actor:1})).posts,1);
  assert.equal((await runImport({snapshot,input,mapping:map,actor:1,output})).output_written,true);
  assert.equal(readFileSync(snapshot,'utf8'),original);
  const db=new DatabaseSync(output,{readOnly:true});
  try{
   checkCurrentSchema(db);assert.equal(verifyDatabase(db).posts,2);
   const row=db.prepare("SELECT p.body,p.body_html,b.enabled,g.members_only FROM posts p JOIN boards b ON b.id=p.board_id JOIN board_groups g ON g.id=b.group_id WHERE b.slug='archive-1'").get();
   assert.deepEqual({...row},{body:'한글 bold',body_html:'<p>한글 <strong>bold</strong></p>',enabled:0,members_only:1});
   assert.equal(renderBody(row),row.body_html);
   assert.equal(db.prepare('SELECT body FROM posts WHERE id=1').get().body,'Keep me');
  }finally{db.close()}
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('attachment inventory supports old/new schema, empty slots and exact local SHA-256 without file copying',()=>{
 const dir=mkdtempSync(join(tmpdir(),'g5-inventory-'));
 try{
  mkdirSync(join(dir,'free'));const data=Buffer.from([0,1,2,255]),path=join(dir,'free','stored-1.bin');writeFileSync(path,data);
  for(const modernFiles of [false,true]){
   const dump=makeDump([post(1,{wr_file:1}),post(2)],[file(1,{bf_source:'한글.txt'}),file(2,{bf_source:'',bf_file:'',bf_filesize:0})],{modernFiles});
   const meta=inventoryGnuboard5(dump,fixtureConfig());
   assert.equal(meta.files.length,1);assert.equal(meta.empty_slots,1);assert.equal(meta.files[0].status,'metadata_only');assert.equal(meta.complete,false);assert.equal(meta.files[0].sha256,undefined);
   const checked=inventoryGnuboard5(dump,fixtureConfig(),dir);
   assert.equal(checked.complete,true);assert.equal(checked.verified_bytes,4);assert.equal(checked.files[0].relative_path,'free/stored-1.bin');assert.equal(checked.files[0].target_name,'한글.txt');assert.equal(checked.files[0].sha256,createHash('sha256').update(data).digest('hex'));assert.deepEqual(readFileSync(path),data);
   assert.deepEqual(readdirSync(join(dir,'free')),['stored-1.bin']);
   const converted=convertGnuboard5(dump,fixtureConfig(),now);
   assert.equal(converted.legacy.posts.length,1);assert.equal(converted.legacy.posts[0].id,'free-2');assert.equal(converted.report.held.posts,1);
  }
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('attachment inventory separates restricted download and threads, remote references, invalid paths and missing bytes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'g5-inventory-'));
 try{
  mkdirSync(join(dir,'free'));writeFileSync(join(dir,'free','stored-4.bin'),Buffer.from('longer'));
  const rows=[post(1,{wr_file:1,wr_option:'secret'}),post(2,{wr_file:1}),post(3,{wr_file:1}),post(4,{wr_file:1}),post(5,{wr_file:1}),post(6,{wr_file:1}),post(7,{wr_file:2}),post(8,{wr_file:1,wr_comment:1}),comment(9,8,{wr_option:'secret'}),post(10,{wr_file:1}),post(11,{wr_file:1})];
  const files=[file(1,{bf_file:'PRIVATE_FILE'}),file(2,{bf_file:'../outside.txt'}),file(3,{bf_fileurl:'https://example.invalid/object'}),file(4),file(5),file(6,{bf_filesize:20000001}),file(7),file(8),file(10,{bf_file:'collision.bin'}),file(11,{bf_file:'collision.bin'})];
  const report=inventoryGnuboard5(makeDump(rows,files),fixtureConfig(),dir);
  const status=Object.fromEntries(report.files.map(f=>[f.post_id,f.status]));
  assert.deepEqual(status,{'1':'held_restricted_thread','2':'unsafe_path','3':'external_storage_unsupported','4':'size_mismatch','5':'missing_file','6':'file_size_limit','7':'file_count_mismatch','8':'held_restricted_thread','10':'storage_path_collision','11':'storage_path_collision'});
  assert.deepEqual(report.post_count_mismatches,[{board:'free',post_id:'7',declared:2,observed:1}]);assert.equal(report.verified_bytes,0);
  assert.ok(!JSON.stringify(report).includes('PRIVATE_FILE'));assert.ok(!JSON.stringify(report).includes('example.invalid'));
  const restricted=inventoryGnuboard5(fixtureDump({boards:[{table:'free',rows:[post(1,{wr_file:1})],meta:{bo_download_level:2}}],files:[file(1)]}),fixtureConfig(),dir);
  assert.equal(restricted.files[0].status,'held_restricted_download');assert.equal(restricted.files[0].relative_path,undefined);
  for(const name of ['../x','a/b','a\\b','x:stream','NUL','CON.txt','..','.hidden','x.','x ','/abs','\\\\server\\x'])assert.equal(safeSegment(name),false,name);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('attachment inventory refuses directory junctions/symlinks and hardlinks to outside files',()=>{
 const dir=mkdtempSync(join(tmpdir(),'g5-link-'));
 try{
  const root=join(dir,'root'),other=join(dir,'outside');mkdirSync(root);mkdirSync(other);writeFileSync(join(other,'stored-1.bin'),'data');
  symlinkSync(other,join(root,'free'),process.platform==='win32'?'junction':'dir');
  const dump=makeDump([post(1,{wr_file:1})],[file(1)]);
  const report=inventoryGnuboard5(dump,fixtureConfig(),root);
  assert.equal(report.files[0].status,'unsafe_path');assert.equal(report.files[0].sha256,undefined);
  rmSync(join(root,'free'));mkdirSync(join(root,'free'));
  linkSync(join(other,'stored-1.bin'),join(root,'free','stored-1.bin'));
  assert.equal(inventoryGnuboard5(dump,fixtureConfig(),root).files[0].status,'unsafe_path');
  assert.throws(()=>inventoryGnuboard5(dump,fixtureConfig(),'relative-root'),/files_root_must_be_local_absolute/);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('inventory rejects duplicate slots and orphan rows, requires full file schema, and does not overwrite reports',()=>{
 const dump=makeDump([post(1,{wr_file:1})],[file(1)]);
 assert.throws(()=>inventoryGnuboard5(makeDump([post(1,{wr_file:2})],[file(1),file(1)]),fixtureConfig()),/duplicate_attachment_slot/);
 assert.throws(()=>inventoryGnuboard5(makeDump([post(1)],[file(2)]),fixtureConfig()),/orphan_file/);
 const explicit=makeDump([post(1,{wr_file:1})],[file(1)],{explicit:true});
 const noCreate=explicit.replace(/CREATE TABLE .g5_board_file. \([\s\S]*?\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;\n/,'');
 assert.throws(()=>inventoryGnuboard5(noCreate,fixtureConfig()),/attachment_table_definition_required/);
 const empty=makeDump([post(1)],[file(1,{bf_file:'',bf_source:'',bf_filesize:0})],{explicit:true});
 const emptyWithoutSchema=empty.replace(/CREATE TABLE .g5_board_file. \([\s\S]*?\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;\n/,'');
 assert.equal(convertGnuboard5(emptyWithoutSchema,fixtureConfig(),now).report.reasons.attachment,1);
 assert.throws(()=>convertGnuboard5(makeDump([post(1)],[file(99,{bf_file:'',bf_source:'',bf_filesize:0})]),fixtureConfig(),now),/orphan_file/);
 const dir=mkdtempSync(join(tmpdir(),'g5-inventory-cli-'));
 try{
  const source=join(dir,'source.sql'),config=join(dir,'config.json'),output=join(dir,'report.json');writeFileSync(source,dump);writeFileSync(config,JSON.stringify(fixtureConfig()));
  assert.equal(runInventory({dump:source,config}).files[0].status,'metadata_only');assert.ok(!existsSync(output));
  assert.equal(runInventory({dump:source,config,output}).files.length,1);
  const original=readFileSync(output,'utf8');assert.throws(()=>runInventory({dump:source,config,output}),/EEXIST/);assert.equal(readFileSync(output,'utf8'),original);assert.equal(readFileSync(source,'utf8'),dump);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
