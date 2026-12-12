// Isolated review of a trusted decrypted production snapshot. No remote IO.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {backup} from 'node:sqlite';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {checkCurrentSchema} from './legacy-import.mjs';
import {liveArchivePresentationSql,liveArchiveSourceSql,renderArchivePresentation} from '../src/legacy-archive.ts';
import {sanitizeRich} from '../src/editor.ts';
const root=process.env.CB_OWNERSHIP_REVIEW||'';
assert.match(root,/CloudBoard-ownership-v41-[a-f0-9]{32}$/);
const {db}=restoreTrustedDump(join(root,'review.sql'));
try{
 checkCurrentSchema(db,'0043_legacy_live_boards.sql');verifyDatabase(db);
 const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
 const tables=['legacy_complete_records','legacy_complete_media','legacy_complete_objects','legacy_archived_members','users','attachments','point_ledger','storage_quota'];
 const fingerprint=()=>tables.map(t=>hash(db.prepare('SELECT * FROM '+t).all()));
 const before=fingerprint(),source='dcwx-org-selected',sourceId='root',target=419;
 const member=db.prepare("SELECT id,role,level,email_verified_at,active FROM users WHERE id=?").get(target);
 assert.equal(member.role,'member');assert.equal(member.level,2);assert.equal(member.active,1);assert.ok(member.email_verified_at);
 const posts=db.prepare("SELECT p.*,b.slug FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_complete_records r ON r.kind='post' AND r.target_id=p.id WHERE r.source=? AND r.source_author=? ORDER BY p.id").all(source,sourceId);
 const comments=db.prepare("SELECT c.id,c.post_id,c.author_id FROM comments c JOIN legacy_complete_records r ON r.kind='comment' AND r.target_id=c.id WHERE r.source=? AND r.source_author=? ORDER BY c.id").all(source,sourceId);
 assert.equal(posts.length,50);assert.equal(comments.length,58);
 db.exec('PRAGMA foreign_keys=ON;BEGIN IMMEDIATE');
 db.exec(readFileSync(new URL('../migrations/0044_legacy_content_ownership.sql',import.meta.url),'utf8'));
 db.prepare('INSERT INTO legacy_content_claims(source,source_id,user_id,actor_id) VALUES(?,?,?,1)').run(source,sourceId,target);
 checkCurrentSchema(db);verifyDatabase(db);assert.deepEqual(fingerprint(),before);
 for(const p of posts)assert.equal(db.prepare('SELECT author_id FROM posts WHERE id=?').get(p.id).author_id,target);
 for(const c of comments)assert.equal(db.prepare('SELECT author_id FROM comments WHERE id=?').get(c.id).author_id,target);
 db.exec('COMMIT');
 const candidates=[];
 for(const p of posts.filter(p=>!p.deleted)){
  const args=[target,0,2,p.slug,p.id];
  const media=db.prepare(liveArchivePresentationSql).all(...args);
  const original=db.prepare(liveArchiveSourceSql).get(...args);
  assert.ok(original);
  const html=await renderArchivePresentation(p,media,original);
  const scope={postId:p.id,ids:new Set(media.flatMap(r=>r.inline_id?[r.inline_id]:[])),archiveIds:new Set(media.filter(r=>r.kind==='image'&&r.available).map(r=>r.id)),legacy:true};
  const canonical=sanitizeRich(html,scope);
  const imgs=[...html.matchAll(/<img src="([^"]+)"/g)].map(x=>x[1]);
  if(canonical)assert.ok(imgs.every(x=>canonical.html.includes('src="'+x+'"')),'Editor dropped original image');
  candidates.push({slug:p.slug,id:p.id,secret:p.secret,title:p.title,images:imgs,bodyLength:p.body.length,rich:!!canonical});
 }
 const selected=candidates.find(p=>!p.secret&&p.rich&&p.images.length>0);
 assert.ok(selected,'Missing editable original image fixture');
 const comment=comments.find(c=>c.post_id===selected.id)??comments.find(c=>candidates.some(p=>p.id===c.post_id));
 assert.ok(comment);
 db.exec('BEGIN');
 db.prepare("UPDATE posts SET title='Fixture title',body='Fixture body',body_html=NULL,updated_at=unixepoch() WHERE id=?").run(selected.id);
 assert.equal(db.prepare('SELECT body_changed FROM legacy_service_post_edits WHERE post_id=?').get(selected.id).body_changed,1);
 assert.equal(db.prepare(liveArchiveSourceSql).get(target,0,2,selected.slug,selected.id),undefined);
 db.prepare("UPDATE comments SET body='Fixture comment edit' WHERE id=?").run(comment.id);
 db.prepare('UPDATE comments SET deleted=1 WHERE id=?').run(comment.id);
 db.prepare('UPDATE posts SET deleted=1 WHERE id=?').run(selected.id);
 verifyDatabase(db);assert.deepEqual(fingerprint(),before);
 db.prepare('UPDATE posts SET deleted=0 WHERE id=?').run(selected.id);
 verifyDatabase(db);db.exec('ROLLBACK');verifyDatabase(db);
 // Create synthetic local-only sessions for real HTTP tests. Never copy to D1.
 const token=randomBytes(32).toString('hex'),otherToken=randomBytes(32).toString('hex');
 const other=db.prepare("INSERT INTO users(username,email,display_name,password_hash,role,level,email_verified_at) VALUES('fixture_other_owner','other-owner@invalid.test','Fixture Other','!fixture','member',2,unixepoch()) RETURNING id").get().id;
 const session=db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,unixepoch()+3600)');
 session.run(createHash('sha256').update(token).digest('hex'),target);session.run(createHash('sha256').update(otherToken).digest('hex'),other);
 const otherPost=db.prepare("SELECT p.id,b.slug FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.author_id<>? AND p.deleted=0 AND p.secret=0 AND b.slug='patch' LIMIT 1").get(target);
 const commentBoard=db.prepare("SELECT b.slug FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.id=?").get(comment.post_id).slug;
 writeFileSync(join(root,'cases.json'),JSON.stringify({token,otherToken,candidates,selected,comment:{...comment,slug:commentBoard},otherPost}));
 await backup(db,join(root,'claimed.sqlite'));
 console.log(JSON.stringify({claimedPosts:posts.length,claimedComments:comments.length,sourceTablesPreserved:tables.length,editableOriginals:candidates.length,richOriginals:candidates.filter(x=>x.rich).length,ordinaryMemberRolePreserved:true,foreignKeyErrors:0}));
}finally{db.close()}
