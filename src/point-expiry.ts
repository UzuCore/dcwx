import {escapeHtml as e} from './security.ts';
import {fmtDate} from './views.ts';
export const expiryDays=(raw:string)=>/^(0|[1-9]\d{0,2})$/.test(raw)&&Number(raw)<=365?Number(raw):null;
export type PointBalance={point_balance:number;due:number;timed:number;next_expiry:number|null};
export const balanceSql="SELECT u.point_balance,COALESCE((SELECT SUM(remaining) FROM point_expiry_lots WHERE user_id=u.id AND expires_at<=unixepoch()),0) AS due,COALESCE((SELECT SUM(remaining) FROM point_expiry_lots WHERE user_id=u.id AND expires_at>unixepoch()),0) AS timed,(SELECT MIN(expires_at) FROM point_expiry_lots WHERE user_id=u.id AND expires_at>unixepoch()) AS next_expiry FROM users u WHERE u.id=?";
export function balanceMarkup(b:PointBalance){
 const number=(n:number)=>e(n.toLocaleString('ko-KR'))+' P';
 return '<div class="metric">'+(b.due||b.timed?'사용 가능 포인트':'보유 포인트')+'<strong>'+number(Math.max(0,b.point_balance-b.due))+'</strong></div>'+(b.due||b.timed?'<p class="muted">장부 잔액 '+number(b.point_balance)+' · 만료 정산 대기 '+number(b.due)+' · 유효기간 있는 포인트 '+number(b.timed)+(b.next_expiry?' · 다음 만료 '+fmtDate(b.next_expiry):'')+'</p>':'');
}
// Select a bounded oldest-due window, one lot per member per run so ledger balance_after is consistent.
export const settleExpirySql="WITH due AS MATERIALIZED (SELECT id,user_id FROM point_expiry_lots INDEXED BY point_expiry_due_idx WHERE expires_at<=unixepoch() ORDER BY expires_at,id LIMIT 100), chosen AS MATERIALIZED (SELECT MIN(id) AS id FROM due GROUP BY user_id) INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after) SELECT u.id,'expire:'||l.id||':'||l.remaining,'adjustment',-MIN(l.remaining,1000000),'유효기간 만료',u.point_balance-MIN(l.remaining,1000000) FROM chosen c CROSS JOIN point_expiry_lots l ON l.id=c.id CROSS JOIN users u ON u.id=l.user_id WHERE l.remaining>0 AND l.expires_at<=unixepoch() AND u.role='member' RETURNING id";
export const settleExpiry=(db:D1Database)=>db.prepare(settleExpirySql).run();
