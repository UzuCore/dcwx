import {groupGate} from './group-access.ts';
export type AccessKind='read'|'download';
export const accessKey=(kind:AccessKind,uid:number,post:number)=>'access:'+kind+':'+uid+':'+post;
// SQL aliases are fixed by the caller. Only internal enum values are interpolated.
export function accessGate(kind:AccessKind,uid='actor.uid',admin='actor.admin=1',post='p'){
 const cost=kind==='read'?'read_cost':'download_cost';
 return '('+admin+' OR '+post+'.author_id='+uid+' OR b.'+cost+"=0 OR (SELECT value FROM settings WHERE key='points_enabled')<>'1' OR EXISTS(SELECT 1 FROM point_ledger l WHERE l.event_key='access:"+kind+":'||CAST("+uid+" AS INTEGER)||':'||"+post+".id AND l.user_id="+uid+'))';
}
export function accessPrice(value:string){
 if(!/^[1-9]\d{0,3}$/.test(value))return 0;
 const n=Number(value);return n<=1000?n:0;
}
export async function purchaseAccess(db:D1Database,kind:AccessKind,uid:number,post:number,board:number,price:number){
 if(!Number.isInteger(price)||price<1||price>1000)return false;
 const cost=kind==='read'?'read_cost':'download_cost';
 const key=accessKey(kind,uid,post);
 // One INSERT SELECT checks current price, account, policy, existing access, and charges atomically.
 // Existing point ledger triggers apply the balance or abort the entire statement.
 const download=kind==='download'?' AND u.level>=b.download_level AND '+accessGate('read','u.id',"u.role='admin'")+" AND EXISTS(SELECT 1 FROM attachments a WHERE a.post_id=p.id AND a.state='active')":'';
 const row=await db.prepare("INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after) SELECT u.id,?,'adjustment',-b."+cost+",?,u.point_balance-b."+cost+" FROM users u JOIN posts p ON p.id=? JOIN boards b ON b.id=p.board_id WHERE u.id=? AND u.active=1 AND u.role='member' AND p.board_id=? AND p.deleted=0 AND p.author_id<>u.id AND p.secret=0 AND b.enabled=1 AND "+groupGate('b.group_id','u.id',"u.role='admin'")+" AND u.level>=b.list_level AND u.level>=b.read_level AND b."+cost+"=? AND (SELECT value FROM settings WHERE key='points_enabled')='1' AND NOT EXISTS(SELECT 1 FROM point_ledger WHERE event_key=?)"+download+" RETURNING id").bind(key,(kind==='read'?'게시글 열람 #':'첨부파일 이용 #')+post,post,uid,board,price,key).first<{id:number}>();
 return !!row;
}
