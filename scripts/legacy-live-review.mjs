// Offline verification of a trusted, privately restored production snapshot.
// Never connects to the remote database. The caller owns the private scratch.
import assert from 'node:assert/strict';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {checkCurrentSchema} from './legacy-import.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {backup} from 'node:sqlite';
import {liveArchivePresentationSql,liveArchiveSourceSql,liveArchiveMediaSql,liveArchiveBodyImageSql,liveArchiveInlineSql,renderArchivePresentation,archivePublicPresentationSql} from '../src/legacy-archive.ts';
const root=process.env.CB_LIVE_REVIEW||'';
assert.match(root,/CloudBoard-live-v40-[a-f0-9]{32}$/);
const {db}=restoreTrustedDump(join(root,'review.sql'));
try{
 checkCurrentSchema(db,'0042_admin_google_link.sql');verifyDatabase(db);
 const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('boards','board_groups','audit_log','d1_migrations') ORDER BY name").all().map(x=>x.name);
 const quote=n=>'"'+n.replaceAll('"','""')+'"';
 const selectors=tables.map(n=>[n,'SELECT '+db.prepare('PRAGMA table_info('+quote(n)+')').all().map(c=>quote(c.name)).join(',')+' FROM '+quote(n)]);
 const fingerprint=()=>Object.fromEntries(selectors.map(([n,q])=>[n,createHash('sha256').update(JSON.stringify(db.prepare(q).all())).digest('hex')]));
 const before=fingerprint(),posts=db.prepare("SELECT p.*,b.slug FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_complete_records r ON r.kind='post' AND r.target_id=p.id WHERE r.source='dcwx-org-selected' ORDER BY p.id").all();
 db.exec('PRAGMA foreign_keys=ON;BEGIN IMMEDIATE');
 db.exec(readFileSync(new URL('../migrations/0043_legacy_live_boards.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0044_legacy_content_ownership.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0045_legacy_member_auto_recovery.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0046_board_chronological_index.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0047_community_drafts.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0048_legacy_service_files.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0049_thread_privacy.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0050_visit_details_post_links.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0051_guest_writing.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0052_mail_announcement_delivery.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0053_signup_email.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0054_compose_uploads.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0055_compose_upload_expiry.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0056_profile_photo_recovery.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0057_gallery_thumbnails.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0058_legacy_live_post_moves.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0059_legacy_live_post_returns.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0060_post_privacy_edit.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0061_bulk_post_move.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0062_bulk_full_page.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0063_chronological_covering_index.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0064_online_presence.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0065_board_counts_nickname.sql',import.meta.url),'utf8'));
 const oldPublic=new Map(posts.map(p=>[p.id,db.prepare(archivePublicPresentationSql).all(1,p.slug,p.id)]));
 db.prepare('INSERT INTO legacy_live_releases(source,actor_id) VALUES(?,?)').run('dcwx-org-selected',1);
 checkCurrentSchema(db);verifyDatabase(db);
 assert.deepEqual(fingerprint(),before,'Existing data changed');
 db.exec('COMMIT');
 const boards=db.prepare("SELECT slug,enabled,list_level,read_level,write_level,comment_level,download_level,upload_count,upload_bytes,comments_enabled FROM boards WHERE id IN (SELECT board_id FROM legacy_service_board_policies) ORDER BY id").all();
 let media=0,restricted=0,readable=0;const cases=[];
 for(const p of posts){
  const args=[0,0,0,p.slug,p.id],source=db.prepare(liveArchiveSourceSql).get(...args),rows=db.prepare(liveArchivePresentationSql).all(...args);
  if(p.secret||p.slug==='membership'){assert.ok(!source&&!rows.length,'Restricted archive leak');restricted++;continue}
  assert.ok(source);assert.deepEqual(rows,oldPublic.get(p.id),'Historical media mismatch');
  const rendered=await renderArchivePresentation(p,rows,source);
  cases.push({slug:p.slug,id:p.id,images:[...rendered.matchAll(/<img src="([^"]+)"/g)].map(x=>x[1]),files:rows.filter(x=>x.kind==='file'&&x.available).map(x=>'/board/'+p.slug+'/post/'+p.id+'/archive/'+x.id)});
  for(const r of rows.filter(x=>x.available)){
   if(r.kind==='file')assert.ok(db.prepare(liveArchiveMediaSql).get(...args,r.id));
   else if(r.inline_id)assert.ok(db.prepare(liveArchiveInlineSql).get(0,0,0,p.id,r.inline_id));
   else if(r.image_mime)assert.ok(db.prepare(liveArchiveBodyImageSql).get(0,0,0,p.id,r.id));
  }
  readable++;media+=rows.length;
 }
 // Roll back synthetic ordinary writes after exercising the released boards.
 db.exec('BEGIN');
 const member=db.prepare("INSERT INTO users(username,email,display_name,password_hash,role,level,email_verified_at) VALUES('fixture_live_member','live-fixture@invalid.test','Fixture Member','!fixture','member',2,unixepoch()) RETURNING id").get().id;
 const create=db.prepare("INSERT INTO posts(board_id,author_id,title,body) VALUES(?,?,?,?) RETURNING id");
 const newPosts=[];
 for(const b of boards){
  const boardId=db.prepare('SELECT id FROM boards WHERE slug=?').get(b.slug).id;
  const id=create.get(boardId,member,'Fixture write '+b.slug,'Fixture body').id;
  newPosts.push(id);
  db.prepare("UPDATE posts SET title='Fixture edit',body='Updated fixture body' WHERE id=?").run(id);
  const comment=db.prepare("INSERT INTO comments(post_id,author_id,body) VALUES(?,?,'Fixture comment') RETURNING id").get(id,member).id;
  db.prepare("UPDATE comments SET body='Fixture comment edit' WHERE id=?").run(comment);
  db.prepare('UPDATE comments SET deleted=1 WHERE id=?').run(comment);
  db.prepare('UPDATE posts SET deleted=1 WHERE id=?').run(id);
 }
 const oldPost=cases[0].id;
 const comment=db.prepare("INSERT INTO comments(post_id,author_id,body) VALUES(?,?,'Fixture comment on historical post') RETURNING id").get(oldPost,member).id;
 db.prepare("UPDATE comments SET body='Updated fixture comment' WHERE id=?").run(comment);
 db.prepare('UPDATE comments SET deleted=1 WHERE id=?').run(comment);
 db.prepare("UPDATE posts SET title='Changed service title' WHERE id=?").run(oldPost);
 verifyDatabase(db);
 db.exec('ROLLBACK');verifyDatabase(db);assert.deepEqual(fingerprint(),before);
 writeFileSync(join(root,'public-cases.json'),JSON.stringify(cases));
 await backup(db,join(root,'live.sqlite'));
 console.log(JSON.stringify({verifiedExistingTables:tables.length,boards,publicPosts:readable,restrictedPosts:restricted,publicMedia:media,syntheticBoardLifecycle:newPosts.length,foreignKeys:0}));
}finally{db.close()}
