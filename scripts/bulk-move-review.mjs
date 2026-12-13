// Read-only production export. Test general moves on isolated data only.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {previewBulk,bulkDestinations,executeBulk} from '../src/admin-bulk.ts';
import {liveArchiveSourceSql,liveArchivePresentationSql,liveArchiveMediaSql,liveMovedPostSql,liveArchiveSourcePostSql} from '../src/legacy-archive.ts';
const temp=mkdtempSync(join(tmpdir(),'cb-bulk-move-review-'));let db;
try{
 const file=join(temp,'review.sql'),cli=resolve('node_modules/wrangler/bin/wrangler.js');
 const r=spawnSync(process.execPath,[cli,'d1','export','cloudboard-db','--remote','--config','wrangler.preview.jsonc','--output',file,'--skip-confirmation'],{encoding:'utf8',windowsHide:true,timeout:90000,maxBuffer:4*1024*1024});
 if(r.status!==0||r.error)throw Error('Remote export failed');
 ({db}=restoreTrustedDump(file));
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_bulk_post_moves'").get())db.exec(readFileSync(new URL('../migrations/0061_bulk_post_move.sql',import.meta.url),'utf8'));
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='post_bulk_jobs' AND instr(sql,'BETWEEN 1 AND 50')>0").get())db.exec(readFileSync(new URL('../migrations/0062_bulk_full_page.sql',import.meta.url),'utf8'));
 db.exec('PRAGMA foreign_keys=ON');verifyDatabase(db);
 const admin=db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 AND withdrawn_at IS NULL ORDER BY id LIMIT 1").get().id;
 const a=[admin,1,10],guest=[0,0,0];
 const stmt=(query,args=[])=>({bind(...v){return stmt(query,v)},async first(){return db.prepare(query).get(...args)??null},async all(){return {results:db.prepare(query).all(...args)}}});
 const adapter={prepare:stmt},ts=()=>Math.floor(Date.now()/1000),key=()=>randomBytes(32).toString('hex');
 const select="SELECT p.id,p.secret FROM posts p JOIN legacy_complete_records r ON r.kind='post' AND r.target_id=p.id JOIN legacy_live_releases lr ON lr.source=r.source WHERE p.board_id=3 AND p.deleted=0 ORDER BY p.secret DESC,p.id";
 const chosen=[];
 for(const p of db.prepare(select).all()){
  if((await bulkDestinations(adapter,[p.id])).some(b=>b.id===2)){chosen.push(p);if(chosen.length===3)break}
 }
 assert.ok(chosen.length>=2);
 // Test the real original board, a previously returned historical post,
 // and a further move across ordinary boards with equal policies.
 const ids=chosen.map(p=>p.id);
 const post=id=>db.prepare('SELECT * FROM posts WHERE id=?').get(id);
 const preserved=(id)=>JSON.stringify([db.prepare('SELECT * FROM comments WHERE post_id=? ORDER BY id').all(id),db.prepare('SELECT * FROM attachments WHERE post_id=? ORDER BY id').all(id),db.prepare('SELECT * FROM legacy_complete_records WHERE post_id=? ORDER BY source,kind,external_id').all(id),db.prepare('SELECT * FROM legacy_complete_media WHERE post_id=? ORDER BY id').all(id)]);
 const source=(slug,id)=>db.prepare(liveArchiveSourceSql).get(...a,slug,id);
 const media=(slug,id)=>db.prepare(liveArchivePresentationSql).all(...a,slug,id);
 const original=ids.map(id=>({id,post:post(id),source:source('patch',id),media:media('patch',id),preserved:preserved(id)}));
 const plan=await previewBulk(adapter,ids,'move',ts());assert.ok(plan);
 const destinations=await bulkDestinations(adapter,ids);assert.ok(destinations.some(b=>b.id===2));
 assert.equal(await executeBulk(adapter,admin,'move',plan.snapshot,ts(),key(),2),true);
 let files=0,denied=0;
 const check=(target,slug)=>{
  for(const x of original){
   const p=post(x.id);assert.equal(p.board_id,target);assert.equal(p.secret,x.post.secret);
   for(const field of ['author_id','created_at','title','body','body_html'])assert.equal(p[field],x.post[field]);
   assert.equal(preserved(x.id),x.preserved);assert.deepEqual(source(slug,x.id),x.source);assert.deepEqual(media(slug,x.id),x.media);
   assert.equal(db.prepare(liveMovedPostSql).get(...a,'patch',x.id)?.slug,slug);
   for(const f of x.media.filter(f=>f.kind==='file'&&f.available&&!f.hidden)){
    const record=db.prepare(liveArchiveMediaSql).get(...a,slug,x.id,f.id);
    assert.ok(record);assert.deepEqual(db.prepare(liveArchiveMediaSql).get(...a,'patch',x.id,f.id),record);files++;
   }
   if(p.secret){assert.equal(db.prepare(liveMovedPostSql).get(...guest,'patch',x.id),undefined);assert.equal(db.prepare(liveArchiveSourceSql).get(...guest,slug,x.id),undefined);denied++}
  }
  verifyDatabase(db);
 };
 check(2,'free');
 // Local fixture board with the same policies. No new live board is created.
 const target=db.prepare("INSERT INTO boards(slug,group_id,name,enabled,list_level,read_level,download_level,read_cost,download_cost,secret_mode,upload_count,upload_bytes) SELECT 'qa-bulk-dest',group_id,'QA Bulk',enabled,list_level,read_level,download_level,read_cost,download_cost,secret_mode,upload_count,upload_bytes FROM boards WHERE id=2 RETURNING id").get().id;
 const second=await previewBulk(adapter,ids,'move',ts());assert.ok(second);
 assert.ok((await bulkDestinations(adapter,ids)).some(b=>b.id===target));
 assert.equal(await executeBulk(adapter,admin,'move',second.snapshot,ts(),key(),target),true);
 check(target,'qa-bulk-dest');
 const third=await previewBulk(adapter,ids,'move',ts());assert.ok(third);
 assert.equal(await executeBulk(adapter,admin,'move',third.snapshot,ts(),key(),2),true);
 check(2,'free');
 assert.throws(()=>db.prepare('UPDATE posts SET board_id=? WHERE id=?').run(target,ids[0]),/legacy_review_private_hold/);
 const history=db.prepare('SELECT COUNT(*) n FROM legacy_bulk_post_moves WHERE post_id IN ('+ids.join(',')+')').get().n;assert.equal(history,ids.length*3);
 console.log(JSON.stringify({posts:ids.length,operations:3,files,secretDenials:denied,history,liveWrites:0}));
}finally{db?.close();rmSync(temp,{recursive:true,force:true});}
