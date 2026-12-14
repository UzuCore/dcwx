import {escapeHtml as e} from './security.ts';
export const COMPOSE_TTL=86400;
export const composeId=(s:string)=>/^[a-f0-9]{32}$/.test(s)?s:null;
export function composeFileIds(raw:string):number[]|null{
 if(!raw)return [];
 if(raw.length>256)return null;
 try{const a:unknown=JSON.parse(raw);return Array.isArray(a)&&a.length<=10&&a.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0)&&new Set(a).size===a.length?a:null;}catch{return null;}
}
export type ComposeUpload={id:number;name:string;bytes:number;image_mime:string|null;object_key:string};
export async function composeUploads(db:D1Database,uid:number,board:number,id:string){
 return (await db.prepare("SELECT id,name,bytes,image_mime,object_key FROM compose_uploads WHERE user_id=? AND board_id=? AND compose_id=? AND state='ready' AND updated_at>unixepoch()-? ORDER BY id LIMIT 10").bind(uid,board,id,COMPOSE_TTL).all<ComposeUpload>()).results;
}
export const composeMediaPath=(id:number)=>'/compose-media/'+id;
export async function removeComposeUpload(db:D1Database,bucket:R2Bucket,id:number,key:string){
 await bucket.delete(key);
 await db.prepare("DELETE FROM compose_uploads WHERE id=? AND object_key=? AND state='deleting'").bind(id,key).run();
}
export async function maintainComposeUploads(db:D1Database,bucket:R2Bucket,ts:number){
 const rows=await db.batch([
  db.prepare("UPDATE compose_uploads SET state='deleting',updated_at=? WHERE id IN (SELECT id FROM compose_uploads WHERE state='pending' AND updated_at<=? ORDER BY updated_at,id LIMIT 20)").bind(ts,ts-COMPOSE_TTL),
  db.prepare("UPDATE compose_uploads SET state='deleting',updated_at=? WHERE id IN (SELECT id FROM compose_uploads WHERE state='ready' AND updated_at<=? ORDER BY updated_at,id LIMIT 20)").bind(ts,ts-COMPOSE_TTL),
  db.prepare("SELECT id,object_key FROM compose_uploads WHERE state='deleting' ORDER BY updated_at,id LIMIT 20")
 ]);
 const files=rows[2].results as Pick<ComposeUpload,'id'|'object_key'>[];
 if(!files.length)return 0;
 await bucket.delete(files.map(f=>f.object_key));
 await db.prepare("DELETE FROM compose_uploads WHERE state='deleting' AND id IN ("+files.map(()=>'?').join(',')+")").bind(...files.map(f=>f.id)).run();
 return files.length;
}
export type ComposePanel={url:string;composeId?:string;count:number;bytes:number;gallery?:boolean;images?:boolean;items?:{id:number;name:string;bytes:number;image_mime?:string|null}[]};
export function composePanel(p:ComposePanel){
 return '<section class="compose-attachments" data-compose-panel data-config="'+e(JSON.stringify(p))+'"><h2>첨부파일</h2>'+(p.composeId?'<input type="hidden" name="compose_id" value="'+e(p.composeId)+'"><input type="hidden" name="compose_files" value="[]">':'')+'<label>파일 선택<input type="file" multiple data-compose-file></label><p class="muted">파일당 '+e((p.bytes/1000000).toFixed(2))+' MB, 최대 '+p.count+'개'+(p.composeId?' · 글 저장 전까지 작성자만 열람 가능 · 임시글 포함 24시간 후 자동 삭제':' · 이 글의 첨부는 즉시 등록됩니다.')+'</p><ul data-compose-list></ul><p role="status" class="muted" data-compose-status></p></section><script src="/compose-files.js?v=3" defer></script>';
}
