export const MESSAGE_LIMIT=500;
export const NOTIFICATION_LIMIT=200;
export const MESSAGE_RETENTION_DAYS=90;
export const NOTIFICATION_RETENTION_DAYS=30;
export type MailBox='inbox'|'sent';
export function mailBox(value:string|undefined):MailBox{return value==='sent'?'sent':'inbox';}
export function messageFailure(err:unknown){
 const msg=String(err);
 if(msg.includes('message_unavailable'))return '쪽지를 보낼 수 없거나 이미 처리된 요청입니다.';
 if(msg.includes('message_block_cap'))return '차단 목록은 최대 100명까지 등록할 수 있습니다.';
 return null;
}
export function mailCondition(box:MailBox){return box==='sent'?'sender_id=? AND sender_deleted=0':'recipient_id=? AND recipient_deleted=0';}
export async function maintainCommunications(db:D1Database,ts:number){
 const results=await db.batch([
  db.prepare('DELETE FROM messages WHERE id IN (SELECT id FROM messages WHERE expires_at<=? ORDER BY expires_at,id LIMIT 100)').bind(ts),
  db.prepare('DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE expires_at<=? ORDER BY expires_at,id LIMIT 200)').bind(ts)
 ]);
 return {messages:results[0].meta.changes,notifications:results[1].meta.changes};
}
