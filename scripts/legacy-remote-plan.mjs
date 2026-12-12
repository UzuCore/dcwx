// Offline additive replay into a verified target backup. No remote calls.
// The original archive is immutable; its fixture administrator is never copied.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,writeFileSync,lstatSync,realpathSync} from 'node:fs';
import {resolve,join,dirname,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {checkCurrentSchema} from './legacy-import.mjs';
import {renderImageRehearsal} from './legacy-review-images.mjs';
const check=(v,e)=>{if(!v)throw Error(e)};
const hash=v=>createHash('sha256').update(v).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const json=v=>JSON.stringify(v);
const quote=v=>v===null?'NULL':typeof v==='number'&&Number.isSafeInteger(v)?String(v):typeof v==='string'&&!v.includes('\0')?"'"+v.replaceAll("'","''")+"'":(()=>{throw Error('replay_value')})();
const digest=(rows,fields)=>hash(json(rows.map(r=>fields.map(k=>r[k]))));
const recordFields=['kind','external_id','target_id','post_id','source_author','parent_external_id','original_secret','source_body','source_body_sha256','metadata_json','render_mode'];
const mediaFields=['post_id','source_post','source_write','kind','ordinal','status','sha256','bytes','object_key','name','reference_json'];
const migrations=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort();
function input(p,sha){
 const s=lstatSync(p);check(isAbsolute(p)&&s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size<=64*1024**2&&hex(sha),'replay_input');
 check(hash(readFileSync(p))===sha,'replay_input_hash');return p;
}
function schemaSignature(db){
 return db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT IN('d1_migrations','_cf_KV') ORDER BY type,name").all().map(r=>[r.type,r.name,r.sql.trim().replace(/\s+/g,' ').replace(/;$/,'')]);
}
function rowIdMap(db,table,rows){
 const seq=db.prepare('SELECT seq FROM sqlite_sequence WHERE name=?').get(table)?.seq??0;
 let next=Math.max(seq,db.prepare('SELECT COALESCE(MAX(id),0) n FROM '+table).get().n);
 return new Map(rows.map(r=>[r.id,++next]));
}
function snapshotRows(db,table){return db.prepare('SELECT * FROM '+table+' ORDER BY id').all()}
export function prepareRemoteReplay({snapshot,snapshotSha,archive,archiveSha,actor,source,output}){
 input(snapshot,snapshotSha);input(archive,archiveSha);
 check(Number.isSafeInteger(actor)&&actor>0&&typeof source==='string'&&/^[a-z][a-z0-9-]{1,29}$/.test(source),'replay_scope');
 const {db}=restoreTrustedDump(snapshot),origin=new DatabaseSync(archive,{readOnly:true,allowExtension:false});
 try{
  checkCurrentSchema(origin,origin.prepare("SELECT 1 FROM pragma_table_info('boards') WHERE name='guest_write'").get()?null:origin.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='post_link_quota'").get()?'0050_visit_details_post_links.sql':origin.prepare("SELECT 1 FROM pragma_table_info('comments') WHERE name='secret'").get()?'0049_thread_privacy.sql':origin.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_file_edits'").get()?'0048_legacy_service_files.sql':origin.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='post_drafts'").get()?'0047_community_drafts.sql':origin.prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND name='posts_board_chrono_idx'").get()?'0046_board_chronological_index.sql':origin.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_member_recovery_keys'").get()?'0045_legacy_member_auto_recovery.sql':origin.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_content_claims'").get()?'0044_legacy_content_ownership.sql':origin.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_live_releases'").get()?'0043_legacy_live_boards.sql':origin.prepare("SELECT 1 FROM pragma_table_info('social_accounts') WHERE name='admin_email_hash'").get()?'0042_admin_google_link.sql':origin.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_archive_publications'").get()?'0041_legacy_archive_publication.sql':'0040_legacy_complete_archive.sql');verifyDatabase(origin);
  const applied=new Set(db.prepare('SELECT name FROM d1_migrations').all().map(r=>r.name));
  check([...applied].every(f=>migrations.includes(f)),'replay_migration_history');
  const ref=new DatabaseSync(':memory:');
  try{
   for(const f of migrations)ref.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
   db.exec('PRAGMA foreign_keys=ON');
   for(const f of migrations.filter(f=>!applied.has(f)))db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
   check(json(schemaSignature(db))===json(schemaSignature(ref)),'replay_schema');
  }finally{ref.close()}
  verifyDatabase(db);
  check(db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin' AND withdrawn_at IS NULL").get(actor),'replay_actor');
  check(!db.prepare('SELECT 1 FROM legacy_import_batches WHERE source=?').get(source),'replay_source_exists');
  const x=origin.prepare('SELECT * FROM legacy_import_batches WHERE source=? AND complete_archive=1').get(source);
  check(x&&origin.prepare('SELECT COUNT(*) n FROM legacy_import_batches').get().n===1,'replay_archive_scope');
  const from=(t,order='source')=>origin.prepare('SELECT * FROM '+t+' WHERE source=? ORDER BY '+order).all(source);
  const one=t=>{const rows=from(t);check(rows.length===1,'replay_single_row');return rows[0]};
  const members=from('legacy_archived_members','source_no'),users=members.map(m=>origin.prepare('SELECT * FROM users WHERE id=?').get(m.user_id));
  const boards=origin.prepare('SELECT * FROM boards WHERE group_id=? ORDER BY id').all(x.group_id);
  const posts=origin.prepare('SELECT p.* FROM posts p JOIN boards b ON b.id=p.board_id WHERE b.group_id=? ORDER BY p.id').all(x.group_id);
  const comments=origin.prepare('SELECT c.* FROM comments c JOIN posts p ON p.id=c.post_id JOIN boards b ON b.id=p.board_id WHERE b.group_id=? ORDER BY c.id').all(x.group_id);
  const bindings=from('legacy_service_image_bindings','post_id,ordinal'),attachments=bindings.map(r=>origin.prepare('SELECT * FROM attachments WHERE id=?').get(r.attachment_id)).sort((a,b)=>a.id-b.id);
  const renders=from('legacy_service_image_renderings','post_id'),byRender=new Map(renders.map(r=>[r.post_id,r]));
  const intake=from('legacy_attachment_intake','id'),media=from('legacy_complete_media','kind,source_write,ordinal'),records=from('legacy_complete_records','kind,external_id'),objects=from('legacy_complete_objects','object_key');
  const group=origin.prepare('SELECT * FROM board_groups WHERE id=?').get(x.group_id);
  check(boards.length===x.board_count&&posts.length===x.post_count&&comments.length===x.comment_count&&members.length===x.archived_members,'replay_counts');
  check(!db.prepare('SELECT 1 FROM board_groups WHERE name=?').get(group.name)&&boards.every(r=>!db.prepare('SELECT 1 FROM boards WHERE slug=?').get(r.slug)),'replay_collision');
  const oldTables=['users','board_groups','boards','posts','comments','attachments'],old=Object.fromEntries(oldTables.map(t=>[t,snapshotRows(db,t)]));
  const baseQuota=db.prepare('SELECT used_bytes,max_bytes FROM storage_quota WHERE id=1').get(),addition=intake.reduce((n,r)=>n+r.bytes,0)+attachments.reduce((n,r)=>n+r.bytes,0)+objects.reduce((n,r)=>n+r.bytes,0);
  check(baseQuota.used_bytes+addition<=baseQuota.max_bytes,'replay_quota');
  const um=rowIdMap(db,'users',users),bm=rowIdMap(db,'boards',boards),pm=rowIdMap(db,'posts',posts),cm=rowIdMap(db,'comments',comments),am=rowIdMap(db,'attachments',attachments),im=rowIdMap(db,'legacy_attachment_intake',intake),mm=rowIdMap(db,'legacy_complete_media',media),gid=rowIdMap(db,'board_groups',[group]).get(group.id);
  const map=(m,k)=>{check(m.has(k),'replay_missing_mapping');return m.get(k)};
  const statements=[];
  const emit=sql=>{check(Buffer.byteLength(sql)<=99000,'replay_statement_limit');db.exec(sql);statements.push(sql+';')};
  const insert=(t,row)=>emit('INSERT INTO '+t+'('+Object.keys(row).join(',')+') VALUES('+Object.values(row).map(quote).join(',')+')');
  const update=(t,fields,where)=>emit('UPDATE '+t+' SET '+Object.entries(fields).map(([k,v])=>k+'='+quote(v)).join(',')+' WHERE '+where);
  const settings=new Map(db.prepare('SELECT key,value FROM settings').all().map(r=>[r.key,r.value]));
  // Exact table sizes, IDs, archive absence and quota guard. Existing target
  // rows are never replaced; a concurrent collision aborts the import.
  emit('CREATE TABLE legacy_remote_replay_guard(ok INTEGER NOT NULL CHECK(ok=1))');
  const conditions=oldTables.flatMap(t=>['(SELECT count(*) FROM '+t+')='+old[t].length,'(SELECT coalesce(max(id),0) FROM '+t+')='+Math.max(0,...old[t].map(r=>r.id))]);
  conditions.push("EXISTS(SELECT 1 FROM users WHERE id="+actor+" AND active=1 AND role='admin' AND withdrawn_at IS NULL)","(SELECT used_bytes FROM storage_quota WHERE id=1)="+baseQuota.used_bytes,"(SELECT max_bytes FROM storage_quota WHERE id=1)="+baseQuota.max_bytes,"NOT EXISTS(SELECT 1 FROM legacy_import_batches WHERE source="+quote(source)+")");
  for(const key of ['points_enabled','notifications_enabled'])conditions.push('(SELECT value FROM settings WHERE key='+quote(key)+')='+quote(settings.get(key)));
  emit('INSERT INTO legacy_remote_replay_guard SELECT CASE WHEN '+conditions.join(' AND ')+' THEN 1 ELSE 0 END');
  insert('board_groups',{...group,id:gid,members_only:0});
  insert('legacy_import_batches',{...x,group_id:gid,actor_id:actor});
  update('settings',{value:'0'},"key='points_enabled'");
  for(const r of users)insert('users',{...r,id:map(um,r.id)});
  for(const r of members)insert('legacy_archived_members',{...r,user_id:map(um,r.user_id)});
  update('settings',{value:settings.get('points_enabled')},"key='points_enabled'");
  for(const r of boards){
   insert('boards',{...r,id:map(bm,r.id),group_id:gid,enabled:1,list_level:0,read_level:0,write_level:1,comment_level:1,download_level:10,comments_enabled:1,search_enabled:1,secret_mode:1});
   insert('legacy_import_items',{source,kind:'board',external_id:origin.prepare("SELECT external_id FROM legacy_import_items WHERE kind='board' AND target_id=?").get(r.id).external_id,target_id:map(bm,r.id)});
  }
  for(const r of posts){
   const render=byRender.get(r.id),id=map(pm,r.id);
   insert('posts',{id,board_id:map(bm,r.board_id),author_id:map(um,r.author_id),title:r.title,body:render?render.template_body:r.body,body_html:render?render.template_html:r.body_html,created_at:r.created_at,updated_at:r.updated_at,secret:r.secret,pinned:0});
   insert('legacy_import_items',{source,kind:'post',external_id:origin.prepare("SELECT external_id FROM legacy_import_items WHERE kind='post' AND target_id=?").get(r.id).external_id,target_id:id});
   if(r.pinned)update('posts',{pinned:1},'id='+id);
  }
  update('settings',{value:'0'},"key='notifications_enabled'");
  for(const r of comments){
   const id=map(cm,r.id);
   insert('comments',{id,post_id:map(pm,r.post_id),author_id:map(um,r.author_id),body:r.body,created_at:r.created_at,parent_id:r.parent_id===null?null:map(cm,r.parent_id)});
   insert('legacy_import_items',{source,kind:'comment',external_id:origin.prepare("SELECT external_id FROM legacy_import_items WHERE kind='comment' AND target_id=?").get(r.id).external_id,target_id:id});
  }
  update('settings',{value:settings.get('notifications_enabled')},"key='notifications_enabled'");
  update('boards',{enabled:0,list_level:10,read_level:10,write_level:10,comment_level:10,download_level:10,comments_enabled:0,good_enabled:0,bad_enabled:0,scrap_enabled:0,search_enabled:0},'group_id='+gid);
  update('board_groups',{members_only:1},'id='+gid);
  insert('legacy_review_service_stages',one('legacy_review_service_stages'));
  for(const r of from('legacy_service_board_policies','source_board'))insert('legacy_service_board_policies',{...r,board_id:map(bm,r.board_id)});
  for(const t of ['legacy_service_file_requirements','legacy_service_image_requirements'])for(const r of from(t))insert(t,{...r,post_id:map(pm,r.post_id)});
  const mappedRecords=records.map(r=>({...r,target_id:map(r.kind==='post'?pm:cm,r.target_id),post_id:map(pm,r.post_id)}));
  const mappedMedia=media.map(r=>({...r,id:map(mm,r.id),post_id:map(pm,r.post_id)}));
  insert('legacy_complete_receipts',{...one('legacy_complete_receipts'),content_sha256:digest(mappedRecords,recordFields),media_sha256:digest(mappedMedia,mediaFields)});
  for(const r of mappedRecords)insert('legacy_complete_records',r);
  for(const r of objects)insert('legacy_complete_objects',r);
  for(const r of mappedMedia)insert('legacy_complete_media',r);
  for(const r of bindings){
   const a=attachments.find(a=>a.id===r.attachment_id),id=map(am,a.id);
   insert('legacy_service_image_bindings',{...r,post_id:map(pm,r.post_id),actor_id:actor,attachment_id:null});
   insert('attachments',{...a,id,post_id:map(pm,a.post_id),uploader_id:actor,state:'pending'});
   update('legacy_service_image_bindings',{attachment_id:id},'source='+quote(source)+' AND source_post='+quote(r.source_post)+' AND ordinal='+r.ordinal);
   update('attachments',{state:'active'},'id='+id);
  }
  for(const r of renders){
   const id=map(pm,r.post_id),req=from('legacy_service_image_requirements','ordinal').filter(q=>q.post_id===r.post_id);
   const ids=new Map(bindings.filter(b=>b.post_id===r.post_id).map(b=>[b.ordinal,map(am,b.attachment_id)]));
   const rich=renderImageRehearsal(r.template_html,req,id,ids);
   insert('legacy_service_image_renderings',{...r,post_id:id,actor_id:actor,rendered_body:rich.text,rendered_html:rich.html});
   update('posts',{body:rich.text,body_html:rich.html},'id='+id);
  }
  for(const r of intake){
   const id=map(im,r.id);
   insert('legacy_attachment_intake',{...r,id,post_id:map(pm,r.post_id),actor_id:actor,state:'reserved'});
   update('legacy_attachment_intake',{state:'verified'},'id='+id);
  }
  insert('audit_log',{actor_id:actor,action:'legacy.import',target:source});
  emit('DROP TABLE legacy_remote_replay_guard');
  verifyDatabase(db);
  for(const t of oldTables)for(const r of old[t])check(json(db.prepare('SELECT * FROM '+t+' WHERE id=?').get(r.id))===json(r),'replay_existing_row_changed');
  check(db.prepare('SELECT used_bytes FROM storage_quota WHERE id=1').get().used_bytes===baseQuota.used_bytes+addition,'replay_quota_delta');
  const sql=statements.join('\n')+'\n';
  if(output)writeFileSync(output,sql,{flag:'wx',mode:0o600});
  return {source,actor,sql_sha256:hash(sql),sql_bytes:Buffer.byteLength(sql),statements:statements.length,max_statement_bytes:Math.max(...statements.map(s=>Buffer.byteLength(s))),missing_migrations:migrations.filter(f=>!applied.has(f)),posts:posts.length,comments:comments.length,members:members.length,boards:boards.length,objects:objects.length+attachments.length+intake.length,bytes:addition,prior_quota:baseQuota.used_bytes,final_quota:baseQuota.used_bytes+addition,existing_counts:Object.fromEntries(oldTables.map(t=>[t,old[t].length])),existing_preserved:true,offline_verified:true};
 }finally{origin.close();db.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [snapshot,snapshotSha,archive,archiveSha,source,actor,output]=process.argv.slice(2);
 try{console.log(JSON.stringify(prepareRemoteReplay({snapshot,snapshotSha,archive,archiveSha,source,actor:Number(actor),output})))}catch(e){console.error('Remote replay refused: '+e.message);process.exitCode=1}
}
