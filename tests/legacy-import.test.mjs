import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,mkdtempSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {normalizeImport,checkCurrentSchema,applyImport,runImport} from '../scripts/legacy-import.mjs';
import {verifyDatabase,verifyDump} from '../scripts/backup-verify.mjs';
import {boardSql,navSql} from '../src/page-data.ts';
const schema=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort().map(f=>readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8')).join('\n');
const seed="INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','a@invalid.test','Admin','fixture','admin',10),(2,'member','m@invalid.test','Member','fixture','member',2),(3,'other','o@invalid.test','Other','fixture','member',2); INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,2,'Existing','Original data'); UPDATE settings SET value='1' WHERE key IN('points_enabled','notifications_enabled');";
function fixture(){
 const db=new DatabaseSync(':memory:');db.exec(schema);db.exec(seed);return db;
}
function input(){
 const source='old-board',time=946684800;
 return [{format:'cloudboard-public-text-v1',source,boards:[{id:'b1',slug:'old-free',name:'Old Free',visibility:'public'}],posts:[{id:'p2',board_id:'b1',author:'a2',title:'Second',body:'Text 😀',created_at:time+60,updated_at:time+60,visibility:'public',format:'text',attachment_count:0,pinned:false},{id:'p1',board_id:'b1',author:'a1',title:'First <script>',body:"Literal <img src=x onerror='x'>",created_at:time,updated_at:time+5,visibility:'public',format:'text',attachment_count:0,pinned:false}],comments:[{id:'c2',post_id:'p1',author:'a1',body:'Reply',created_at:time+20,parent_id:'c1',visibility:'public',format:'text'},{id:'c1',post_id:'p1',author:'a2',body:'Comment',created_at:time+10,parent_id:null,visibility:'public',format:'text'}]},{format:'cloudboard-author-map-v1',source,authors:[{source_id:'a1',user_id:2},{source_id:'a2',user_id:3}]}];
}
const n=(db,t)=>db.prepare('SELECT COUNT(*) AS n FROM '+t).get().n;
test('strict normalized import accepts Unicode text, preserves deterministic order and digest',()=>{
 const [raw,map]=input(),a=normalizeImport(raw,map);
 assert.equal(a.posts[0].id,'p1');assert.equal(a.comments[0].id,'c1');assert.equal(a.posts[1].body,'Text 😀');
 raw.posts.reverse();raw.comments.reverse();map.authors.reverse();
 assert.equal(normalizeImport(raw,map).digest,a.digest);
 raw.posts[0].body+=' changed';assert.notEqual(normalizeImport(raw,map).digest,a.digest);
});
test('reject unsupported visibility, rich HTML format, attachments, pinned records, unknown fields and malformed Unicode',()=>{
 for(const edit of [r=>r.boards[0].visibility='restricted',r=>r.posts[0].visibility='private',r=>r.posts[0].format='html',r=>r.posts[0].attachment_count=1,r=>r.posts[0].pinned=true,r=>r.posts[0].password_hash='not accepted',r=>r.comments[0].visibility='private',r=>r.posts[0].body='\ud800',r=>r.posts[0].created_at=Number.MAX_SAFE_INTEGER,r=>r.posts[0].title='x'.repeat(151)]){
  const [raw,map]=input();edit(raw);assert.throws(()=>normalizeImport(raw,map));
 }
});
test('reject duplicates, missing references, deep or cross-post comments and ambiguous identity mapping',()=>{
 for(const edit of [r=>r.posts.push({...r.posts[0]}),r=>r.posts[0].board_id='missing',r=>r.comments[0].parent_id='missing',r=>r.comments[1].parent_id='c2',r=>r.comments[0].post_id='p2',r=>r.comments[0].created_at=r.posts[1].created_at-1]){
  const [raw,map]=input();edit(raw);assert.throws(()=>normalizeImport(raw,map));
 }
 for(const edit of [m=>m.authors.pop(),m=>m.authors.push({source_id:'extra',user_id:4}),m=>m.authors[1].user_id=2,m=>m.authors[1].source_id='a1']){
  const [raw,map]=input();edit(map);assert.throws(()=>normalizeImport(raw,map));
 }
});
test('offline import preserves existing rows and settings, historical dates, author mapping, reply counts and archive restrictions',()=>{
 const db=fixture(),plan=normalizeImport(...input()),existing=db.prepare('SELECT * FROM posts WHERE id=1').get(),beforeSettings=db.prepare('SELECT * FROM settings ORDER BY key').all(),beforeUsers=db.prepare('SELECT * FROM users ORDER BY id').all();
 checkCurrentSchema(db);const result=applyImport(db,plan,1);
 assert.equal(result.status,'staged');assert.equal(result.posts,2);assert.equal(n(db,'posts'),3);assert.equal(n(db,'comments'),2);assert.equal(n(db,'point_ledger'),0);assert.equal(n(db,'notifications'),0);assert.equal(n(db,'legacy_import_items'),5);
 assert.deepEqual(db.prepare('SELECT * FROM users ORDER BY id').all(),beforeUsers);
 assert.deepEqual(db.prepare('SELECT * FROM settings ORDER BY key').all(),beforeSettings);
 assert.deepEqual(db.prepare('SELECT * FROM posts WHERE id=1').get(),existing);
 const board=db.prepare("SELECT * FROM boards WHERE slug='old-free'").get();
 assert.equal(board.enabled,0);assert.equal(board.list_level,10);assert.equal(board.read_level,10);assert.equal(board.search_enabled,0);assert.equal(db.prepare('SELECT members_only FROM board_groups WHERE id=?').get(board.group_id).members_only,1);
 const p=db.prepare("SELECT * FROM posts WHERE title='First <script>'").get();
 assert.equal(p.author_id,2);assert.equal(p.created_at,946684800);assert.equal(p.comment_count,2);assert.equal(p.body_html,null);
 const reply=db.prepare("SELECT * FROM comments WHERE body='Reply'").get();
 assert.equal(reply.author_id,2);assert.equal(db.prepare('SELECT author_id FROM comments WHERE id=?').get(reply.parent_id).author_id,3);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM group_members WHERE group_id=?').get(board.group_id).n,0);
 assert.equal(db.prepare(boardSql).get('old-free',0,0,2),undefined);
 assert.ok(db.prepare(boardSql).get('old-free',1,1,1));
 assert.ok(!db.prepare(navSql).all(10,1,1).some(b=>b.slug==='old-free'));
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='legacy.import'").get().n,1);
 assert.equal(verifyDatabase(db).posts,3);db.close();
});
test('same source is idempotent and changed contents or destination collisions fail without modifications',()=>{
 const db=fixture(),[raw,map]=input(),plan=normalizeImport(raw,map);
 applyImport(db,plan,1);assert.equal(applyImport(db,plan,1).status,'already_imported');assert.equal(n(db,'posts'),3);
 raw.posts[0].body='Changed';assert.throws(()=>applyImport(db,normalizeImport(raw,map),1),/source_already_imported_different_input/);
 raw.source=map.source='another-source';assert.throws(()=>applyImport(db,normalizeImport(raw,map),1),/board_slug_collision/);
 assert.equal(n(db,'legacy_import_batches'),1);assert.equal(n(db,'audit_log'),1);db.close();
});
test('invalid mapped users, source schema and partial failures fail closed',()=>{
 const db=fixture(),[raw,map]=input();
 assert.throws(()=>applyImport(db,normalizeImport(raw,map),2),/active_admin_required/);
 map.authors[0].user_id=1;assert.throws(()=>applyImport(db,normalizeImport(raw,map),1),/author_not_active_member/);
 map.authors[0].user_id=2;db.exec("UPDATE users SET active=0 WHERE id=2");assert.throws(()=>applyImport(db,normalizeImport(raw,map),1),/author_not_active_member/);
 db.exec("UPDATE users SET active=1 WHERE id=2;UPDATE moderation_policy SET spam_enabled=1 WHERE id=1");
 assert.throws(()=>applyImport(db,normalizeImport(raw,map),1),/moderation_flood/);
 assert.equal(n(db,'legacy_import_batches'),0);assert.equal(n(db,'legacy_import_items'),0);assert.equal(n(db,'boards'),2);assert.equal(n(db,'posts'),1);assert.equal(db.prepare("SELECT value FROM settings WHERE key='notifications_enabled'").get().value,'1');
 db.exec('CREATE TABLE unexpected(id INTEGER)');assert.throws(()=>checkCurrentSchema(db),/unexpected_snapshot_schema/);db.close();
});
test('preview and stage use trusted local dump without changing source or overwriting output',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'cb-import-test-'));
 try{
  const snapshot=join(dir,'source.sql'),inputFile=join(dir,'source.json'),mappingFile=join(dir,'map.json'),output=join(dir,'staged.sqlite'),[raw,map]=input();
  const data=schema+'\n'+seed;writeFileSync(snapshot,data);writeFileSync(inputFile,JSON.stringify(raw));writeFileSync(mappingFile,JSON.stringify(map));
  const args={snapshot,input:inputFile,mapping:mappingFile,actor:1};
  const preview=await runImport(args);assert.equal(preview.mode,'preview');assert.equal(preview.output_written,false);assert.ok(!existsSync(output));assert.equal(readFileSync(snapshot,'utf8'),data);
  const staged=await runImport({...args,output});assert.equal(staged.output_written,true);assert.ok(existsSync(output));assert.equal(readFileSync(snapshot,'utf8'),data);
  const bytes=readFileSync(output);await assert.rejects(runImport({...args,output}),/output_must_be_new_sqlite/);assert.deepEqual(readFileSync(output),bytes);
  const db=new DatabaseSync(output,{readOnly:true});try{assert.equal(verifyDatabase(db).posts,3);assert.equal(n(db,'legacy_import_items'),5);}finally{db.close();}
  assert.equal(verifyDump(snapshot).counts.posts,1);
  raw.posts[0].attachment_count=1;writeFileSync(inputFile,JSON.stringify(raw));await assert.rejects(runImport({...args,output:join(dir,'invalid.sqlite')}));assert.ok(!existsSync(join(dir,'invalid.sqlite')));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
