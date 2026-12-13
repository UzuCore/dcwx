// Operator-only, bounded relocation of already released DCWX patch posts.
// Rehearse against a private remote dump first; never copy R2 originals.
// No credentials, historical bodies, or object keys are printed.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {liveArchivePresentationSql,liveArchiveSourceSql,liveArchiveSourcePostSql,liveArchiveMediaSql,liveArchiveBodyImageSql,liveArchiveInlineSql,liveMovedPostSql} from '../src/legacy-archive.ts';
const apply=process.argv.includes('--apply');
assert.ok(process.argv.slice(2).every(a=>a==='--apply'));
const cli=resolve('node_modules/wrangler/bin/wrangler.js');
const cfg=['--remote','--config','wrangler.preview.jsonc'];
function run(args){
 const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',windowsHide:true,timeout:90000,maxBuffer:8*1024*1024});
 if(r.status!==0||r.error)throw Error('Cloudflare maintenance command failed: '+(r.error?.code||r.status));
 return r.stdout;
}
const remote=sql=>{
 const r=JSON.parse(run(['d1','execute','cloudboard-db',...cfg,'--command',sql,'--json']));
 assert.ok(Array.isArray(r)&&r.every(x=>x.success));
 return r.flatMap(x=>x.results||[]);
};
const temp=mkdtempSync(join(tmpdir(),'cb-patch-move-'));
let db;
try{
 const file=join(temp,'review.sql');
 run(['d1','export','cloudboard-db',...cfg,'--output',file,'--skip-confirmation']);
 ({db}=restoreTrustedDump(file));
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_live_post_moves'").get())db.exec(readFileSync(new URL('../migrations/0058_legacy_live_post_moves.sql',import.meta.url),'utf8'));
 db.exec('PRAGMA foreign_keys=ON');
 const src=db.prepare("SELECT * FROM boards WHERE slug='patch'").get(),dst=db.prepare("SELECT * FROM boards WHERE slug='free'").get();
 assert.ok(src&&dst&&src.enabled===1&&dst.enabled===1&&src.list_level===dst.list_level&&src.read_level===dst.read_level&&dst.download_level>=src.download_level&&src.read_cost===dst.read_cost&&src.download_cost===dst.download_cost);
 assert.ok(Number.isSafeInteger(src.id)&&Number.isSafeInteger(dst.id));
 const actor=db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 AND withdrawn_at IS NULL ORDER BY id").all();
 assert.equal(actor.length,1);
 const admin=actor[0].id;
 const posts=db.prepare('SELECT * FROM posts WHERE board_id=? AND deleted=0 AND pinned=0 ORDER BY id').all(src.id);
 const ids=posts.map(p=>p.id);
 assert.ok(posts.length>0&&posts.length<=500&&ids.every(Number.isSafeInteger));
 const list=ids.join(',');
 const notices=db.prepare('SELECT COUNT(*) n FROM posts WHERE board_id=? AND deleted=0 AND pinned=1').get(src.id).n;
 const destBefore=db.prepare('SELECT COUNT(*) n FROM posts WHERE board_id=? AND deleted=0').get(dst.id).n;
 const count=(table)=>db.prepare('SELECT COUNT(*) n FROM '+table+' WHERE post_id IN ('+list+')').get().n;
 const comments=count('comments'),attachments=count('attachments'),media=count('legacy_complete_media');
 const provenance=db.prepare("SELECT p.id,r.source,r.external_id,bp.source_board FROM posts p JOIN legacy_complete_records r ON r.kind='post' AND r.target_id=p.id AND r.post_id=p.id JOIN legacy_live_releases lr ON lr.source=r.source JOIN legacy_service_board_policies bp ON bp.source=r.source AND bp.board_id=p.board_id WHERE p.id IN ("+list+") ORDER BY p.id").all();
 assert.equal(provenance.length,posts.length);assert.ok(provenance.every(r=>r.source==='dcwx-org-selected'));
 const actorArgs=[admin,1,10];
 const read=(slug,id)=>db.prepare(liveArchiveSourceSql).get(...actorArgs,slug,id);
 const present=(slug,id)=>db.prepare(liveArchivePresentationSql).all(...actorArgs,slug,id);
 const samples=new Map(posts.map(p=>[p.id,{source:read(src.slug,p.id),media:present(src.slug,p.id)}]));
 const untouched=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('posts','legacy_live_post_moves','audit_log') ORDER BY name").all().map(r=>r.name);
 const fingerprints=()=>untouched.map(t=>createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM "'+t.replaceAll('"','""')+'"').all())).digest('hex'));
 const before=fingerprints();
 const allPosts=db.prepare('SELECT * FROM posts ORDER BY id').all();
 const auditBefore=db.prepare('SELECT COUNT(*) n FROM audit_log').get().n;
 // Count and ID-set check occurs inside the single statement so any
 // concurrent pin/move/new write aborts the entire operator batch.
 const stable="(SELECT COUNT(*) FROM posts WHERE board_id="+src.id+" AND deleted=0 AND pinned=0)="+ids.length+" AND (SELECT COUNT(*) FROM posts WHERE board_id="+src.id+" AND deleted=0 AND pinned=0 AND id IN ("+list+"))="+ids.length;
 const sql="INSERT INTO legacy_live_post_moves(post_id,source,source_board_id,target_board_id,actor_id) SELECT p.id,'dcwx-org-selected',"+src.id+","+dst.id+",CASE WHEN "+stable+" THEN "+admin+" ELSE -1 END FROM posts p WHERE p.board_id="+src.id+" AND p.deleted=0 AND p.pinned=0 AND p.id IN ("+list+")";
 // Direct unauthorized historical relocation and an inactive operator fail.
 assert.throws(()=>db.prepare('UPDATE posts SET board_id=? WHERE id=?').run(dst.id,ids[0]),/legacy_review_private_hold/);
 assert.throws(()=>db.prepare('INSERT INTO legacy_live_post_moves(post_id,source,source_board_id,target_board_id,actor_id) VALUES(?,?,?,?,?)').run(ids[0],'dcwx-org-selected',src.id,dst.id,-1),/legacy_post_relocation_denied/);
 db.exec('BEGIN IMMEDIATE');db.exec(sql);
 const movedSet=new Set(ids);
 assert.ok(JSON.stringify(db.prepare('SELECT * FROM posts ORDER BY id').all())===JSON.stringify(allPosts.map(p=>movedSet.has(p.id)?{...p,board_id:dst.id,bulk_revision:p.bulk_revision+1}:p)),'Post fields other than selected board IDs and move revisions changed');
 assert.deepEqual(fingerprints(),before,'Other tables changed');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM audit_log').get().n,auditBefore+ids.length);
 verifyDatabase(db);
 let images=0,files=0,secret=0;
 for(const p of posts){
  const original=samples.get(p.id),after=present(dst.slug,p.id);
  assert.ok(JSON.stringify(read(dst.slug,p.id))===JSON.stringify(original.source),'Source body changed');
  assert.ok(JSON.stringify(after)===JSON.stringify(original.media),'Historical media metadata changed');
  assert.equal(db.prepare(liveMovedPostSql).get(...actorArgs,src.slug,p.id)?.slug,dst.slug);
  const pr=provenance.find(r=>r.id===p.id);
  assert.equal(db.prepare(liveArchiveSourcePostSql).get(...actorArgs,pr.source_board,pr.external_id)?.slug,dst.slug);
  if(p.secret){
   secret++;assert.equal(db.prepare(liveMovedPostSql).get(0,0,0,src.slug,p.id),undefined);
   assert.equal(db.prepare(liveArchiveSourceSql).get(0,0,0,dst.slug,p.id),undefined);
  }
  for(const f of after){
   if(!f.available)continue;
   if(f.kind==='image'){
    if(f.inline_id){assert.ok(db.prepare(liveArchiveInlineSql).get(...actorArgs,p.id,f.inline_id));images++}
    else if(f.image_mime){assert.ok(db.prepare(liveArchiveBodyImageSql).get(...actorArgs,p.id,f.id));images++}
   }else{
    // A hidden original is not publicly downloadable, even by guessing IDs.
    if(f.hidden)continue;
    const target=db.prepare(liveArchiveMediaSql).get(...actorArgs,dst.slug,p.id,f.id);
    assert.ok(target);assert.ok(JSON.stringify(db.prepare(liveArchiveMediaSql).get(...actorArgs,src.slug,p.id,f.id))===JSON.stringify(target),'Original file mapping changed');files++;
    if(dst.download_level>0)assert.equal(db.prepare(liveArchiveMediaSql).get(0,0,0,src.slug,p.id,f.id),undefined);
   }
  }
 }
 db.exec('ROLLBACK');verifyDatabase(db);
 const result={mode:apply?'apply':'rehearsal',posts:ids.length,secret,notices,comments,attachments,media,images,files,downloadLevel:dst.download_level};
 console.log(JSON.stringify(result));
 if(apply){
  assert.ok(remote("SELECT 1 ok FROM sqlite_schema WHERE type='table' AND name='legacy_live_post_moves'").length===1,'Migration missing');
  remote(sql);
  const [v]=remote("SELECT (SELECT COUNT(*) FROM posts WHERE board_id="+src.id+" AND deleted=0 AND pinned=0) remaining,(SELECT COUNT(*) FROM posts WHERE board_id="+src.id+" AND deleted=0 AND pinned=1) notices,(SELECT COUNT(*) FROM posts WHERE board_id="+dst.id+" AND deleted=0) destination,(SELECT COUNT(*) FROM legacy_live_post_moves m JOIN posts p ON p.id=m.post_id WHERE p.board_id="+dst.id+" AND m.source_board_id="+src.id+" AND m.target_board_id="+dst.id+" AND p.id IN ("+list+")) receipts,(SELECT COUNT(*) FROM comments WHERE post_id IN ("+list+")) comments,(SELECT COUNT(*) FROM attachments WHERE post_id IN ("+list+")) attachments,(SELECT COUNT(*) FROM legacy_complete_media WHERE post_id IN ("+list+")) media");
  assert.deepEqual({...v},{remaining:0,notices,destination:destBefore+ids.length,receipts:ids.length,comments,attachments,media});
  console.log(JSON.stringify({verified:v}));
 }
}finally{db?.close();rmSync(temp,{recursive:true,force:true});}
