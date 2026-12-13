// Isolated comparison of identical legacy accounting and empty-lot debit paths.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {galleryPreviewSql,galleryPageQuery} from '../src/thumbnails.ts';
import {profilePhoto} from '../tests/fixtures/profile-photo.mjs';
function fixture(last){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')&&x<last).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','a@invalid.test','Admin','fixture','admin',10),(2,'member','m@invalid.test','Member','fixture','member',2);INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after) VALUES(2,'legacy','adjustment',1000000,'fixture',1000000)");
 return db;
}
const legacy=fixture('0022'),modern=fixture('9999');
function median(fn){
 for(let i=0;i<20;i++)fn();
 const runs=[];for(let i=0;i<100;i++){const t=performance.now();fn();runs.push(performance.now()-t);}
 return runs.sort((a,b)=>a-b)[50].toFixed(4);
}
function debit(db){
 const insert=db.prepare("INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after) SELECT 2,'bench','adjustment',-1,'fixture',point_balance-1 FROM users WHERE id=2");
 return ()=>{db.exec('SAVEPOINT bench');insert.run();db.exec('ROLLBACK TO bench; RELEASE bench');};
}
const oldMs=median(debit(legacy)),emptyMs=median(debit(modern));
modern.exec("WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<365) INSERT INTO point_expiry_lots(user_id,expires_at,remaining) SELECT 2,(unixepoch()/86400+x)*86400,1000 FROM n");
const fullMs=median(debit(modern));
console.log('Accounting median 100 rolled-back debits: legacy_ms='+oldMs+' empty_lots_ms='+emptyMs+' active_365_lots_ms='+fullMs);
assert.equal(modern.prepare('SELECT point_balance FROM users WHERE id=2').get().point_balance,1000000);
modern.exec("UPDATE boards SET skin='gallery',gallery_preview=1,list_level=0,read_level=0,download_level=0 WHERE id=2");
const post=modern.prepare("INSERT INTO posts(id,board_id,author_id,title,body) VALUES(?,2,2,'Test','body')");
const file=modern.prepare("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,image_mime) VALUES(?,2,?,'image.webp',?,'image/webp')");
modern.exec('BEGIN');for(let p=1;p<=1000;p++){post.run(p);for(let a=1;a<=10;a++)file.run(p,'files/'+p+'/'+a,a===10?300000:1000);}modern.exec("UPDATE attachments SET state='active';COMMIT");
const old=modern.prepare("SELECT MIN(id) AS id,post_id FROM attachments WHERE post_id IN (SELECT value FROM json_each(?)) AND state='active' AND image_mime IN ('image/png','image/jpeg','image/webp') AND bytes<=128000 GROUP BY post_id"),next=modern.prepare(galleryPreviewSql),args='[1,2,3,4]';
assert.deepEqual(next.all(args).map(({id,post_id})=>({id,post_id})),old.all(args).map(({id,post_id})=>({id,post_id})));
const flat=median(()=>old.all(args)),updated=median(()=>next.all(args));
for(let p=1;p<=4;p++)modern.prepare('INSERT INTO attachment_thumbnails(attachment_id,data_base64,bytes) VALUES(?,?,110)').run(p*10,profilePhoto);
assert.ok(next.all(args).every(x=>x.thumbnail===1));
console.log('Gallery 10000 attachment metadata rows / 40 candidates: legacy_ms='+flat+' new_without_thumb_ms='+updated+' new_with_thumb_ms='+median(()=>next.all(args)));
// Compare equivalent list + preview paths using the same database and page.
const order='p.pinned DESC,p.id DESC',list='SELECT p.id,p.title,p.pinned FROM posts p WHERE p.board_id=2 AND p.deleted=0 ORDER BY '+order+' LIMIT ? OFFSET ?';
const listStmt=modern.prepare(list),joined=modern.prepare(galleryPageQuery(list,order)),group=modern.prepare('SELECT 1 FROM board_groups WHERE id=(SELECT group_id FROM boards WHERE id=2) AND members_only=0');
for(const [take,offset] of [[4,996],[20,0],[51,0],[51,949]]){
 const before=()=>{const rows=listStmt.all(take,offset);const imgs=group.get()?next.all(JSON.stringify(rows.map(r=>r.id))):[];return rows.map(r=>{const img=imgs.find(i=>i.post_id===r.id);return {...r,preview:img?{id:img.id,thumbnail:img.thumbnail}:null}})};
 const after=()=>joined.all(take,offset).map(({gallery_preview_json,...r})=>({...r,preview:gallery_preview_json?JSON.parse(gallery_preview_json):null}));
 assert.deepEqual(after(),before());
 console.log('Gallery page rows='+take+' offset='+offset+' old_3_reads_ms='+median(before)+' new_1_read_ms='+median(after));
}
legacy.close();modern.close();
