import {digest} from './security.ts';

export const PRESENCE_SECONDS=300,PRESENCE_INTERVAL=60,PRESENCE_CAP=32,PRESENCE_LIMIT=PRESENCE_CAP*2;
// Use the address supplied by Cloudflare, not a user-controlled forwarded list.
export function presenceIp(raw:string){
 if(raw.length>45)return null;
 if(/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(raw)){
  const parts=raw.split('.').map(Number);return parts.every(n=>n<=255)?parts.join('.'):null;
 }
 if(!raw.includes(':')||!/^[0-9a-f:.]+$/i.test(raw))return null;
 try{return new URL('http://['+raw+']/').hostname.slice(1,-1);}catch{return null;}
}
export function presencePage(method:string,path:string,status:number,prefetch:string,member:boolean){
 if(method!=='GET'||status!==200||/prefetch|prerender/i.test(prefetch))return null;
 if(path.length>120)return null;
 if(/^(?:\/|\/search|\/latest|\/latest-comments|\/faq|\/online|\/polls(?:\/[1-9]\d{0,15})?|\/content(?:\/[a-z][a-z0-9-]{1,79})?|\/member\/[1-9]\d{0,15}|\/board\/[a-z][a-z0-9-]{1,39}(?:\/post\/[1-9]\d{0,15}|\/write|\/post\/[1-9]\d{0,15}\/edit)?)$/.test(path))return path;
 // No message IDs, private account URLs, OAuth tokens, or admin query details.
 if(member&&/^\/account(?:\/|$)/.test(path))return '/account';
 if(member&&/^\/(?:admin|staff)(?:\/|$)/.test(path))return path.startsWith('/admin')?'/admin':'/staff';
 return null;
}
export type PresenceEvent={visitorKey:string;userId:number|null;ip:string;pagePath:string;ts:number};
export function presenceEvent(method:string,path:string,status:number,prefetch:string,rawIp:string,userId:number|null,ts:number):PresenceEvent|null{
 const pagePath=presencePage(method,path,status,prefetch,userId!==null),ip=presenceIp(rawIp);
 if(!pagePath||!ip||!Number.isSafeInteger(ts)||ts<0||(userId!==null&&(!Number.isSafeInteger(userId)||userId<=0)))return null;
 return {visitorKey:userId===null?'g:'+ip:'m:'+userId,userId,ip,pagePath,ts};
}
// Short-lived per-page dedup cookie. No persistent browser identifier.
export async function presenceStamp(event:PresenceEvent,previous:string){
 const tag=await digest(event.visitorKey+'|'+event.ip+'|'+event.pagePath),last=/^(\d{1,12})\.([a-f0-9]{64})$/.exec(previous);
 if(last&&last[2]===tag&&Number(last[1])<=event.ts&&event.ts-Number(last[1])<PRESENCE_INTERVAL)return null;
 return event.ts+'.'+tag;
}
export const presenceSql="INSERT INTO online_presence(visitor_key,user_id,ip,page_path,last_seen) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM settings WHERE key='visit_stats_enabled' AND value='1') AND EXISTS (SELECT 1 FROM online_presence_budget WHERE id=1 AND (bucket<? OR (bucket=? AND writes<"+PRESENCE_CAP+"))) AND (? IS NULL OR EXISTS (SELECT 1 FROM users WHERE id=? AND active=1)) ON CONFLICT(visitor_key) DO UPDATE SET ip=excluded.ip,page_path=excluded.page_path,last_seen=excluded.last_seen WHERE excluded.last_seen>=online_presence.last_seen AND (excluded.ip<>online_presence.ip OR excluded.page_path<>online_presence.page_path OR excluded.last_seen>=online_presence.last_seen+"+PRESENCE_INTERVAL+")";
export async function recordPresence(db:D1Database,event:PresenceEvent){
 const bucket=Math.floor(event.ts/PRESENCE_SECONDS);
 await db.prepare(presenceSql).bind(event.visitorKey,event.userId,event.ip,event.pagePath,event.ts,bucket,bucket,event.userId,event.userId).run();
}
export const presenceListSql="SELECT p.user_id,u.display_name,p.ip,p.page_path,p.last_seen FROM online_presence p LEFT JOIN users u ON u.id=p.user_id WHERE p.last_seen>? AND p.last_seen<=? AND (p.user_id IS NULL OR u.active=1) ORDER BY p.last_seen DESC,p.visitor_key LIMIT "+PRESENCE_LIMIT;
export type PresenceRow={user_id:number|null;display_name:string|null;ip:string;page_path:string;last_seen:number};
export async function loadPresence(db:D1Database,ts:number){
 const r=await db.prepare(presenceListSql).bind(ts-PRESENCE_SECONDS,ts).all<PresenceRow>();
 return r.results;
}
export const prunePresence=(db:D1Database,ts:number)=>db.prepare('DELETE FROM online_presence WHERE last_seen<=?').bind(ts-PRESENCE_SECONDS).run();
