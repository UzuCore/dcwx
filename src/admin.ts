export const auditAction=(raw:string)=>/^[a-z][a-z0-9_.-]{0,63}$/.test(raw)?raw:'';
export const displayCount=(n:number)=>n>1000?'1,000+':n.toLocaleString('ko-KR');
export const countSql="SELECT (SELECT COUNT(*) FROM (SELECT id FROM users WHERE id>0 LIMIT 1001)) AS users,(SELECT COUNT(*) FROM (SELECT id FROM boards LIMIT 1001)) AS boards,(SELECT COUNT(*) FROM (SELECT id FROM posts LIMIT 1001)) AS posts,(SELECT COUNT(*) FROM (SELECT id FROM comments LIMIT 1001)) AS comments";
export const auditSelect="SELECT a.id,a.action,a.target,a.created_at,u.display_name FROM audit_log a JOIN users u ON u.id=a.actor_id";
export type AuditRow={id:number;action:string;target:string;created_at:number;display_name:string};
export function auditQuery(action:string,before:number,after:number,take=101){
 return {sql:auditSelect+" WHERE 1=1"+(action?" AND a.action=?":"")+(before?" AND a.id<?":after?" AND a.id>?":"")+" ORDER BY a.id "+(after&&!before?"ASC":"DESC")+" LIMIT "+Math.min(101,Math.max(1,take)),args:[...(action?[action]:[]),...(before||after?[before||after]:[])]};
}
