// Operator-only return of private posts previously moved from patch to free.
// Rehearse on an isolated dump, preserve originals, and print counts only.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {liveArchiveSourceSql,liveArchivePresentationSql,liveArchiveMediaSql,liveArchiveBodyImageSql,liveArchiveInlineSql,liveArchiveSourcePostSql,liveMovedPostSql} from '../src/legacy-archive.ts';
import {downloadReadSql} from '../src/file-read.ts';
const apply=process.argv.includes('--apply');
assert.ok(process.argv.slice(2).every(x=>x==='--apply'));
const cli=resolve('node_modules/wrangler/bin/wrangler.js');
const cfg=['--remote','--config','wrangler.preview.jsonc'];
function run(args){
 const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',windowsHide:true,timeout:90000,maxBuffer:8*1024*1024});
 if(r.status!==0||r.error)throw Error('Cloudflare maintenance failed '+(r.error?.code||r.status));
 return r.stdout;
}
const remote=sql=>{
 const r=JSON.parse(run(['d1','execute','cloudboard-db',...cfg,'--command',sql,'--json']));
 assert.ok(Array.isArray(r)&&r.every(x=>x.success));return r.flatMap(x=>x.results||[]);
};
const temp=mkdtempSync(join(tmpdir(),'cb-return-private-'));let db;
const same=(a,b,label)=>assert.ok(JSON.stringify(a)===JSON.stringify(b),label);
try{
 const file=join(temp,'review.sql');
 run(['d1','export','cloudboard-db',...cfg,'--output',file,'--skip-confirmation']);
 ({db}=restoreTrustedDump(file));
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_live_post_returns'").get())db.exec(readFileSync(new URL('../migrations/0059_legacy_live_post_returns.sql',import.meta.url),'utf8'));
 db.exec('PRAGMA foreign_keys=ON');
 verifyDatabase(db);
 const src=db.prepare("SELECT * FROM boards WHERE slug='free'").get(),dst=db.prepare("SELECT * FROM boards WHERE slug='patch'").get();
 assert.ok(src?.id===2&&dst?.id===3&&src.enabled===1&&dst.enabled===1&&dst.list_level>=src.list_level&&dst.read_level>=src.read_level&&dst.read_cost>=src.read_cost&&dst.download_cost>=src.download_cost&&dst.secret_mode!==0);
 const admins=db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 AND withdrawn_at IS NULL").all();
 assert.equal(admins.length,1);const admin=admins[0].id;
 const posts=db.prepare('SELECT * FROM posts WHERE board_id=? AND deleted=0 AND secret=1 ORDER BY id').all(src.id);
 const ids=posts.map(p=>p.id);
 if(!ids.length){console.log(JSON.stringify({mode:apply?'apply':'rehearsal',remaining:0}));process.exitCode=0;}
 else{
 assert.ok(ids.length<=100&&ids.every(Number.isSafeInteger));
 const list=ids.join(',');
 const provenance=db.prepare("SELECT m.*,pr.external_id,bp.source_board FROM legacy_live_post_moves m JOIN legacy_complete_records pr ON pr.kind='post' AND pr.target_id=m.post_id AND pr.source=m.source JOIN legacy_service_board_policies bp ON bp.source=m.source AND bp.board_id=m.source_board_id WHERE m.post_id IN ("+list+") ORDER BY m.post_id").all();
 assert.equal(provenance.length,ids.length);
 assert.ok(provenance.every(m=>m.source==='dcwx-org-selected'&&m.source_board_id===dst.id&&m.target_board_id===src.id));
 assert.ok(posts.every(p=>p.pinned===0&&Number.isSafeInteger(p.bulk_revision)));
 const count=(t)=>db.prepare('SELECT COUNT(*) n FROM '+t+' WHERE post_id IN ('+list+')').get().n;
 const preserved={comments:count('comments'),attachments:count('attachments'),media:count('legacy_complete_media')};
 const allPosts=db.prepare('SELECT * FROM posts ORDER BY id').all();
 const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('posts','legacy_live_post_returns','audit_log') ORDER BY name").all().map(r=>r.name);
 const fingerprints=()=>tables.map(t=>createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM "'+t.replaceAll('"','""')+'"').all())).digest('hex'));
 const before=fingerprints(),auditBefore=db.prepare('SELECT COUNT(*) n FROM audit_log').get().n;
 const adminArgs=[admin,1,10];
 const read=(slug,id)=>db.prepare(liveArchiveSourceSql).get(...adminArgs,slug,id);
 const present=(slug,id)=>db.prepare(liveArchivePresentationSql).all(...adminArgs,slug,id);
 const samples=new Map(posts.map(p=>[p.id,{source:read(src.slug,p.id),media:present(src.slug,p.id)}]));
 const first=posts[0];
 assert.throws(()=>db.prepare('UPDATE posts SET board_id=? WHERE id=?').run(dst.id,first.id),/post_move_policy|legacy_review_private_hold/);
 const insert=db.prepare('INSERT INTO legacy_live_post_returns(post_id,actor_id,previous_revision) VALUES(?,?,?)');
 assert.throws(()=>insert.run(first.id,-1,first.bulk_revision),/legacy_post_return_denied/);
 assert.throws(()=>insert.run(first.id,admin,first.bulk_revision+1),/legacy_post_return_denied/);
 const publicPost=db.prepare('SELECT p.id,p.bulk_revision FROM posts p JOIN legacy_live_post_moves m ON m.post_id=p.id WHERE p.board_id=? AND p.deleted=0 AND p.secret=0 LIMIT 1').get(src.id);
 if(publicPost)assert.throws(()=>insert.run(publicPost.id,admin,publicPost.bulk_revision),/legacy_post_return_denied/);
 // The full ID/revision snapshot is checked before any movement; a concurrent
 // edit or newly secret post aborts the entire statement, not just one row.
 const selected=posts.map(p=>'('+p.id+','+p.bulk_revision+')').join(',');
 const sql="WITH snapshot(id,revision) AS (VALUES "+selected+"),valid AS MATERIALIZED (SELECT (SELECT COUNT(*) FROM posts WHERE board_id="+src.id+" AND deleted=0 AND secret=1)="+ids.length+" AND (SELECT COUNT(*) FROM snapshot s JOIN posts p ON p.id=s.id AND p.bulk_revision=s.revision WHERE p.board_id="+src.id+" AND p.deleted=0 AND p.secret=1 AND p.pinned=0)="+ids.length+" AS ok) INSERT INTO legacy_live_post_returns(post_id,actor_id,previous_revision) SELECT s.id,CASE WHEN valid.ok THEN "+admin+" ELSE -1 END,s.revision FROM snapshot s CROSS JOIN valid";
 db.exec('BEGIN IMMEDIATE');
 db.exec(sql);
 const set=new Set(ids);
 same(db.prepare('SELECT * FROM posts ORDER BY id').all(),allPosts.map(p=>set.has(p.id)?{...p,board_id:dst.id,bulk_revision:p.bulk_revision+1}:p),'Unexpected post fields changed');
 same(fingerprints(),before,'Unrelated tables changed');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM audit_log').get().n,auditBefore+ids.length);
 assert.throws(()=>db.prepare('UPDATE posts SET board_id=? WHERE id=?').run(src.id,first.id),/legacy_review_private_hold/);
 verifyDatabase(db);
 const deny=[0,0,0],other=[999999999,0,10];let images=0,files=0;
 for(const p of posts){
  const original=samples.get(p.id),after=present(dst.slug,p.id);
  same(read(dst.slug,p.id),original.source,'Source body changed');same(after,original.media,'Media identity changed');
  assert.equal(db.prepare(liveMovedPostSql).get(...adminArgs,src.slug,p.id)?.slug,dst.slug);
  const pr=provenance.find(m=>m.post_id===p.id);
  assert.equal(db.prepare(liveArchiveSourcePostSql).get(...adminArgs,pr.source_board,pr.external_id)?.slug,dst.slug);
  for(const actor of [deny,other]){
   assert.equal(db.prepare(liveMovedPostSql).get(...actor,src.slug,p.id),undefined);
   assert.equal(db.prepare(liveArchiveSourceSql).get(...actor,dst.slug,p.id),undefined);
   assert.equal(db.prepare(liveArchivePresentationSql).all(...actor,dst.slug,p.id).length,0);
  }
  for(const f of after){
   if(!f.available)continue;
   if(f.kind==='image'){
    if(f.inline_id){assert.ok(db.prepare(liveArchiveInlineSql).get(...adminArgs,p.id,f.inline_id));for(const actor of [deny,other])assert.equal(db.prepare(liveArchiveInlineSql).get(...actor,p.id,f.inline_id),undefined);images++}
    else if(f.image_mime){assert.ok(db.prepare(liveArchiveBodyImageSql).get(...adminArgs,p.id,f.id));for(const actor of [deny,other])assert.equal(db.prepare(liveArchiveBodyImageSql).get(...actor,p.id,f.id),undefined);images++}
   }else if(!f.hidden){
    const a=db.prepare(liveArchiveMediaSql).get(...adminArgs,dst.slug,p.id,f.id);assert.ok(a);
    same(db.prepare(liveArchiveMediaSql).get(...adminArgs,src.slug,p.id,f.id),a,'Old file URL changed');
    for(const actor of [deny,other])for(const slug of [src.slug,dst.slug])assert.equal(db.prepare(liveArchiveMediaSql).get(...actor,slug,p.id,f.id),undefined);files++;
   }
  }
  for(const a of db.prepare("SELECT id FROM attachments WHERE post_id=? AND state='active'").all(p.id)){
   for(const actor of [deny,other])assert.ok(db.prepare(downloadReadSql).get(...actor,dst.slug,p.id,a.id).failure);
  }
 }
 db.exec('ROLLBACK');verifyDatabase(db);
 console.log(JSON.stringify({mode:apply?'apply':'rehearsal',posts:ids.length,...preserved,images,files,sourceDownloadLevel:src.download_level,returnedDownloadLevel:dst.download_level}));
 if(apply){
  assert.equal(remote("SELECT 1 ok FROM sqlite_schema WHERE type='table' AND name='legacy_live_post_returns'").length,1);
  remote(sql);
  const [result]=remote("SELECT (SELECT COUNT(*) FROM posts WHERE board_id="+src.id+" AND deleted=0 AND secret=1) remaining,(SELECT COUNT(*) FROM posts WHERE board_id="+dst.id+" AND deleted=0 AND secret=1 AND id IN ("+list+")) returned,(SELECT COUNT(*) FROM legacy_live_post_returns WHERE post_id IN ("+list+")) receipts,(SELECT COUNT(*) FROM comments WHERE post_id IN ("+list+")) comments,(SELECT COUNT(*) FROM attachments WHERE post_id IN ("+list+")) attachments,(SELECT COUNT(*) FROM legacy_complete_media WHERE post_id IN ("+list+")) media");
  assert.deepEqual({...result},{remaining:0,returned:ids.length,receipts:ids.length,...preserved});
  console.log(JSON.stringify({verified:result}));
 }
 }
}finally{db?.close();rmSync(temp,{recursive:true,force:true});}
