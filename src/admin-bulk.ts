import {hex,equal} from './security.ts';
// Match the maximum board page size and the administrator list size.
export const BULK_LIMIT=50,BULK_SNAPSHOT_BYTES=8192,BULK_TTL=600,BULK_RETENTION=86400;
export const BULK_ACTIONS=['trash','restore','pin','unpin','move'] as const;
export type BulkAction=typeof BULK_ACTIONS[number];
export type BulkSnapshot=[number,number,number,number,number,number,number,number];
export type BulkRow={id:number;board_id:number;board_name:string;title:string;deleted:number;pinned:number;trashed_at:number|null;updated_at:number;secret:number;bulk_revision:number};
export const bulkAction=(raw:string):BulkAction|null=>BULK_ACTIONS.includes(raw as BulkAction)?raw as BulkAction:null;
const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const nonnegative=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
export function selectedPosts(fields:Record<string,string>){
 const ids:number[]=[];
 for(const [key,value] of Object.entries(fields)){
  if(!key.startsWith('bulk_'))continue;
  if(!/^bulk_[1-9]\d{0,15}$/.test(key)||value!=='1')return null;
  const id=Number(key.slice(5));if(!positive(id))return null;
  ids.push(id);if(ids.length>BULK_LIMIT)return null;
 }
 return ids.length?ids.sort((a,b)=>a-b):null;
}
export function decodeSnapshot(raw:string):BulkSnapshot[]|null{
 if(raw.length>BULK_SNAPSHOT_BYTES)return null;
 let a:unknown;try{a=JSON.parse(raw);}catch{return null;}
 if(!Array.isArray(a)||a.length<1||a.length>BULK_LIMIT)return null;
 const ids=new Set<number>();
 for(const x of a){
  if(!Array.isArray(x)||x.length!==8||!positive(x[0])||!positive(x[1])||![0,1].includes(x[2])||![0,1].includes(x[3])||!nonnegative(x[4])||!nonnegative(x[5])||![0,1].includes(x[6])||!nonnegative(x[7])||ids.has(x[0]))return null;
  ids.add(x[0]);
 }
 return a as BulkSnapshot[];
}
export const snapshotRow=(r:BulkRow):BulkSnapshot=>[r.id,r.board_id,r.deleted,r.pinned,r.trashed_at??0,r.updated_at,r.secret,r.bulk_revision];
const tokenFormat=/^[a-f0-9]{64}$/;
export async function signBulkReview(session:string,actor:number,action:BulkAction,snapshot:BulkSnapshot[],issued:number,request:string,target=0){
 if((action==='move'?!positive(target):target!==0)||!tokenFormat.test(session)||!positive(actor)||!bulkAction(action)||!positive(issued)||!tokenFormat.test(request)||!decodeSnapshot(JSON.stringify(snapshot)))return '';
 const bytes=new TextEncoder(),key=await crypto.subtle.importKey('raw',bytes.encode(session),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(new Uint8Array(await crypto.subtle.sign('HMAC',key,bytes.encode(JSON.stringify(['cloudboard.bulk.v1',actor,action,snapshot,issued,request,...(action==='move'?[target]:[])])))));
}
export async function validBulkReview(session:string,actor:number,action:BulkAction,snapshot:BulkSnapshot[],issued:number,request:string,mac:string,ts:number,target=0){
 if(!tokenFormat.test(mac)||issued<=ts-BULK_TTL||issued>ts+5)return false;
 const expected=await signBulkReview(session,actor,action,snapshot,issued,request,target);
 return expected.length===64&&equal(expected,mac);
}
export function eligibleBulk(r:BulkRow,action:BulkAction,ts:number){
 switch(action){
  case 'move':
  case 'trash':return r.deleted===0;
  case 'restore':return r.deleted===1&&r.trashed_at!==null&&r.trashed_at+604800>ts;
  case 'pin':return r.deleted===0&&r.pinned===0&&r.secret===0;
  case 'unpin':return r.deleted===0&&r.pinned===1;
 }
}
export async function previewBulk(db:D1Database,ids:number[],action:BulkAction,ts:number){
 if(!ids.length||ids.length>BULK_LIMIT||new Set(ids).size!==ids.length||!ids.every(positive))return null;
 const sql='SELECT p.id,p.board_id,b.name AS board_name,p.title,p.deleted,p.pinned,p.trashed_at,p.updated_at,p.secret,p.bulk_revision'+(action==='move'?',(SELECT COUNT(*) FROM (SELECT 1 FROM boards WHERE enabled=1 LIMIT 50)) AS candidate_count':'')+' FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.id IN ('+ids.map(()=>'?').join(',')+') ORDER BY p.id';
 const {results}=await db.prepare(sql).bind(...ids).all<BulkRow & {candidate_count?:number}>();
 if(results.length!==ids.length||results.some(r=>!eligibleBulk(r,action,ts)))return null;
 return {rows:results,snapshot:results.map(snapshotRow),candidateCount:results[0]?.candidate_count??0};
}
// Preview candidates under the same policy as the database move triggers.
export async function bulkDestinations(db:D1Database,ids:number[],candidateCount=0){
 if(!ids.length||ids.length>BULK_LIMIT||!ids.every(positive))return [];
 // The preview already measures the (capped) candidate count. Avoid CTE
 // setup for small selections/sites; large previews reuse source-side facts.
 const materialize=candidateCount>=50||(candidateCount>=10&&ids.length>=10);
 const source="posts p JOIN boards src ON src.id=p.board_id JOIN board_groups sg ON sg.id=src.group_id WHERE p.id IN ("+ids.map(()=>'?').join(',')+")";
 const held="EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.kind='post' AND i.target_id=p.id AND NOT EXISTS(SELECT 1 FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.source=i.source AND r.kind='post' AND r.target_id=p.id AND r.post_id=p.id))";
 const rules=(p:string,src:string,sg:string)=>`${p}.deleted<>0 OR ${p}.board_id=dst.id OR dst.list_level<${src}.list_level OR dst.read_level<${src}.read_level OR dst.download_level<${src}.download_level OR dst.read_cost<${src}.read_cost OR dst.download_cost<${src}.download_cost OR ${src}.enabled=0 OR (${src}.group_id<>dst.group_id AND (${sg}.members_only=1 OR dg.members_only=1)) OR (dst.secret_mode<>1 AND dst.secret_mode<>CASE WHEN ${p}.secret=1 THEN 2 ELSE 0 END)`;
 const cte=materialize?"WITH selected AS MATERIALIZED (SELECT p.id,p.deleted,p.board_id,p.secret,src.list_level,src.read_level,src.download_level,src.read_cost,src.download_cost,src.enabled,src.group_id,sg.members_only,EXISTS(SELECT 1 FROM attachments a WHERE a.post_id=p.id AND a.state='pending') AS pending,(SELECT COUNT(*) FROM attachments a WHERE a.post_id=p.id AND a.state='active') AS file_count,COALESCE((SELECT MAX(a.bytes) FROM attachments a WHERE a.post_id=p.id AND a.state='active'),0) AS max_file_bytes,"+held+" AS held FROM "+source+") ":"";
 const blocked=materialize?"SELECT 1 FROM selected s WHERE "+rules('s','s','s')+" OR s.pending OR s.max_file_bytes>dst.upload_bytes OR s.file_count>dst.upload_count OR s.held":"SELECT 1 FROM "+source+" AND ("+rules('p','src','sg')+" OR EXISTS(SELECT 1 FROM attachments a WHERE a.post_id=p.id AND (a.state='pending' OR (a.state='active' AND a.bytes>dst.upload_bytes))) OR (SELECT COUNT(*) FROM attachments a WHERE a.post_id=p.id AND a.state='active')>dst.upload_count OR "+held+")";
 const query=cte+"SELECT dst.id,dst.name,dst.slug FROM boards dst JOIN board_groups dg ON dg.id=dst.group_id WHERE dst.enabled=1 AND NOT EXISTS("+blocked+") AND NOT EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_review_service_stages st ON st.source=x.source WHERE x.group_id=dst.group_id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source)) ORDER BY dst.sort_order,dst.id LIMIT 100";
 const {results}=await db.prepare(query).bind(...ids).all<{id:number;name:string;slug:string}>();
 return results;
}
export async function executeBulk(db:D1Database,actor:number,action:BulkAction,snapshot:BulkSnapshot[],issued:number,request:string,target=0){
 if((action==='move'?!positive(target):target!==0)||!positive(actor)||!positive(issued)||!bulkAction(action)||!decodeSnapshot(JSON.stringify(snapshot))||!/^[a-f0-9]{64}$/.test(request))return false;
 const row=await db.prepare('INSERT INTO post_bulk_jobs(request_id,actor_id,action,snapshot,issued_at,target_board_id) VALUES(?,?,?,?,?,?) RETURNING request_id').bind(request,actor,action,JSON.stringify(snapshot),issued,target||null).first<{request_id:string}>();
 return !!row;
}
export const bulkFailure=(err:unknown)=>/bulk_(unavailable|snapshot|stale|immutable)|trash_expired|post_move_(policy|pending|files)|legacy_review_private_hold|legacy_bulk_move_denied/.test(String(err));
export const pruneBulk=(db:D1Database,ts:number)=>db.prepare('DELETE FROM post_bulk_jobs WHERE request_id IN (SELECT request_id FROM post_bulk_jobs WHERE created_at<=? ORDER BY created_at,request_id LIMIT 200)').bind(ts-BULK_RETENTION).run();
export type PermissionBoard={id:number;name:string;enabled:number;list_level:number;read_level:number;write_level:number;comment_level:number;download_level:number;upload_level:number;upload_count:number;comments_enabled:number;secret_mode:number;read_cost:number;download_cost:number};
export const permissionLevel=(raw:string|undefined)=>raw!==undefined&&/^(?:[0-9]|10)$/.test(raw)?Number(raw):2;
export function boardPermissions(b:PermissionBoard,level:number){
 const admin=level===10,member=level>=1&&level<=9,valid=member||level===0||admin;
 const list=valid&&(admin||b.enabled===1&&level>=b.list_level),read=list&&(admin||level>=b.read_level);
 const write=read&&(admin||member&&level>=b.write_level);
 const comment=read&&b.comments_enabled===1&&(admin||member&&level>=b.comment_level);
 const download=read&&(admin||level>=b.download_level),upload=write&&b.upload_count>0&&(admin||member&&level>=b.upload_level);
 return {list,read,write,comment,download,upload};
}
