export const MAX_FILE_BYTES=20_000_000;
export const STORAGE_LIMIT=9_000_000_000;
export const STORAGE_WARNING=8_000_000_000;
export const OP_LIMITS={A:{day:5000,month:800000},B:{day:20000,month:8000000}} as const;
import {groupGate} from './group-access.ts';
export type Attachment={id:number;post_id:number;uploader_id:number;object_key:string;name:string;bytes:number;state:'pending'|'active'|'deleting';created_at:number;updated_at:number;image_mime?:string|null;description:string;download_count:number};
export type StorageQuota={used_bytes:number;max_bytes:number;warning_bytes:number};
export function safeFileName(name:string){
 const cleaned=Array.from(name.normalize('NFC').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g,'_').trim()).slice(0,160).join('');
 return cleaned&&cleaned!=='.'&&cleaned!=='..'?cleaned:'download';
}
export function disposition(name:string){
 const ascii=safeFileName(name).replace(/[^\x20-\x7e]/g,'_');
 const encoded=encodeURIComponent(safeFileName(name)).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
 return 'attachment; filename="'+ascii+'"; filename*=UTF-8\'\''+encoded;
}
export function utcKeys(date=new Date()){const day=date.toISOString().slice(0,10);return {day,month:day.slice(0,7)};}
export async function reserveOperation(db:D1Database,kind:'A'|'B',date=new Date()){
 const {day,month}=utcKeys(date),limit=OP_LIMITS[kind];
 // Conditional UPSERT is one atomic statement. Rejected operations do not increment counters.
 const result=await db.prepare(`INSERT INTO storage_operations(kind,month_key,day_key,month_count,day_count) VALUES (?,?,?,1,1)
 ON CONFLICT(kind) DO UPDATE SET month_key=excluded.month_key,day_key=excluded.day_key,
 month_count=CASE WHEN storage_operations.month_key=excluded.month_key THEN storage_operations.month_count+1 ELSE 1 END,
 day_count=CASE WHEN storage_operations.day_key=excluded.day_key THEN storage_operations.day_count+1 ELSE 1 END
 WHERE storage_operations.month_key<=excluded.month_key AND storage_operations.day_key<=excluded.day_key
 AND (storage_operations.month_key<>excluded.month_key OR storage_operations.month_count<?)
 AND (storage_operations.day_key<>excluded.day_key OR storage_operations.day_count<?)
 RETURNING kind`).bind(kind,month,day,limit.month,limit.day).first<{kind:string}>();
 return !!result;
}
export async function quota(db:D1Database){return db.prepare('SELECT used_bytes,max_bytes,warning_bytes FROM storage_quota WHERE id=1').first<StorageQuota>();}
export type AttachmentListRow=Pick<Attachment,'id'|'name'|'bytes'|'image_mime'|'description'|'download_count'>;
export const attachmentListSql="SELECT id,name,bytes,image_mime,description,download_count FROM attachments WHERE post_id=? AND state='active' AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l WHERE l.attachment_id=attachments.id) ORDER BY id LIMIT 10";
export async function attachmentList(db:D1Database,post:number){return (await db.prepare(attachmentListSql).bind(post).all<AttachmentListRow>()).results;}
export async function reserveAttachment(db:D1Database,post:number,uid:number,key:string,name:string,bytes:number,mime?:string){
 if(mime)return db.prepare('INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,image_mime) VALUES (?,?,?,?,?,?) RETURNING id').bind(post,uid,key,name,bytes,mime).first<{id:number}>();
 return db.prepare('INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes) VALUES (?,?,?,?,?) RETURNING id').bind(post,uid,key,name,bytes).first<{id:number}>();
}
export async function activateAttachment(db:D1Database,id:number){
 return !!await db.prepare("UPDATE attachments SET state='active',updated_at=unixepoch() WHERE id=? AND state='pending' AND EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=attachments.uploader_id WHERE p.id=attachments.post_id AND p.deleted=0 AND "+groupGate('b.group_id','u.id',"u.role='admin'")+") RETURNING id").bind(id).first<{id:number}>();
}
export async function deleteAttachment(db:D1Database,bucket:R2Bucket,id:number,key:string){
 // Only release reserved capacity after successful object deletion; retries are idempotent.
 await bucket.delete(key);
 await db.prepare("DELETE FROM attachments WHERE id=? AND object_key=? AND state='deleting'").bind(id,key).run();
}
export async function maintainStorage(db:D1Database,bucket:R2Bucket,ts:number){
 // Active objects in trash stay reserved until the restoration window expires.
 await db.prepare("UPDATE attachments SET state='deleting',updated_at=? WHERE id IN (SELECT id FROM attachments WHERE state='active' AND purge_after IS NOT NULL AND purge_after<=? ORDER BY purge_after,id LIMIT 20)").bind(ts,ts).run();
 // A day-long grace period exceeds the bounded upload window; no capacity is released before delete.
 await db.prepare("UPDATE attachments SET state='deleting',updated_at=? WHERE id IN (SELECT id FROM attachments WHERE state='pending' AND updated_at<? ORDER BY updated_at LIMIT 20)").bind(ts,ts-86400).run();
 const rows=(await db.prepare("SELECT id,object_key FROM attachments WHERE state='deleting' ORDER BY updated_at,id LIMIT 20").all<Pick<Attachment,'id'|'object_key'>>()).results;
 if(!rows.length)return 0;
 await bucket.delete(rows.map(r=>r.object_key));
 // D1 batch is atomic. A failure leaves reservations intact and the next run can retry.
 await db.batch(rows.map(r=>db.prepare("DELETE FROM attachments WHERE id=? AND state='deleting'").bind(r.id)));
 return rows.length;
}
export function storageLimitMessage(err:unknown){
 const msg=err instanceof Error?err.message:String(err);
 if(msg.includes('attachment_storage_limit'))return '저장 용량 한도에 도달했습니다.';
 if(msg.includes('attachment_count_limit'))return '게시글당 첨부파일은 10개까지 등록할 수 있습니다.';
 if(msg.includes('attachment_board_limit'))return '게시판의 첨부 권한, 개수 또는 용량 한도를 확인하세요.';
 if(msg.includes('attachment_post_unavailable'))return '게시글을 사용할 수 없습니다.';
 return null;
}
