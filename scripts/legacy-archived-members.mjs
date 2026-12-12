// Historical identity records are not live accounts or verified ownership.
import {createHash} from 'node:crypto';
const hash=v=>createHash('sha256').update(v).digest('hex');
const check=(ok,code)=>{if(!ok)throw Error(code)};
const fields=['source_no','source_id','source_display_name','source_level','source_points','source_created_at','source_email_certification_recorded','posts','comments','state','reasons','proposed_username','target_user_id','target_level','target_points','target_email_verified'];
const unicode=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
export function archivedProfile(row){
 const p=JSON.parse(row.profile_json);
 check(p&&Object.keys(p).length===fields.length&&fields.every(k=>Object.hasOwn(p,k))&&p.source_id===row.source_id&&p.source_no===row.source_no&&p.state===row.state&&Number.isSafeInteger(row.source_no)&&row.source_no>0&&typeof p.source_display_name==='string'&&p.source_display_name.length<=512&&Number.isSafeInteger(p.source_level)&&Number.isSafeInteger(p.source_points)&&(p.source_created_at===null||Number.isSafeInteger(p.source_created_at)&&p.source_created_at>=0)&&p.target_user_id===null&&p.target_level===null&&p.target_points===null&&p.target_email_verified===false,'archive_member_profile');
 return p;
}
export function archiveMemberIdentity(source,row){
 const p=archivedProfile(row),key=hash(JSON.stringify([source,row.source_id,row.source_no]));
 const name=p.source_display_name;
 return {username:'legacy_'+key.slice(0,17),email:'archive-'+key+'@invalid.test',display_name:name.trim()&&name.length<=40&&!/[\u0000-\u001f\u007f]/.test(name)&&!unicode.test(name)?name:'Historical member '+row.source_no,created_at:p.source_created_at??0};
}
export function archiveMemberDigest(source,rows){
 return hash(JSON.stringify(['inactive-archive-v1',source,[...rows].sort((a,b)=>a.source_no-b.source_no).map(r=>[r.source_id,r.source_no,r.state,r.profile_json])]));
}
export function archivedRoster(db,source){
 const batch=db.prepare('SELECT member_count FROM legacy_review_batches WHERE source=?').get(source);
 check(batch&&batch.member_count>=1&&batch.member_count<=5000,'archive_member_batch');
 check(!db.prepare('SELECT 1 FROM legacy_review_identity_links WHERE source=? UNION ALL SELECT 1 FROM legacy_review_admin_links WHERE source=? LIMIT 1').get(source,source),'archive_members_have_live_links');
 const rows=db.prepare('SELECT source_id,source_no,profile_json,state FROM legacy_review_members WHERE source=? ORDER BY source_no LIMIT 5001').all(source);
 check(rows.length===batch.member_count,'archive_member_count');
 for(const row of rows)archivedProfile(row);
 return rows;
}
export function createArchivedMembers(db,source,rows){
 const points=db.prepare("SELECT value FROM settings WHERE key='points_enabled'").get()?.value;
 check(typeof points==='string','archive_member_settings');
 db.prepare("UPDATE settings SET value='0' WHERE key='points_enabled'").run();
 const user=db.prepare("INSERT INTO users(username,email,display_name,password_hash,role,level,active,created_at,profile_public,receive_messages,receive_notifications) VALUES(?,?,?,'!legacy-archive-locked','member',1,0,?,0,0,0) RETURNING id");
 const put=db.prepare('INSERT INTO legacy_archived_members(source,source_id,source_no,user_id,profile_json,state) VALUES(?,?,?,?,?,?)');
 const result=new Map();
 for(const row of rows){
  const p=archiveMemberIdentity(source,row);
  const id=user.get(p.username,p.email,p.display_name,p.created_at).id;
  put.run(source,row.source_id,row.source_no,id,row.profile_json,row.state);result.set(row.source_id,id);
 }
 db.prepare("UPDATE settings SET value=? WHERE key='points_enabled'").run(points);
 return result;
}
