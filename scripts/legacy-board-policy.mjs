// Reviewed, offline board policy classification and immutable provenance.
import {createHash} from 'node:crypto';
const check=(ok,code)=>{if(!ok)throw Error(code)};
const levels=['bo_list_level','bo_read_level','bo_write_level','bo_comment_level','bo_download_level','bo_upload_level'];
const points=['bo_read_point','bo_download_point','bo_write_point','bo_comment_point'];
const fields=[...levels,...points,'bo_device','bo_use_cert','bo_use_secret','gr_use_access','gr_device'];
export function sourceBoardVisibility(p,allowMembers=false){
 if(!p||Object.keys(p).length!==fields.length||!fields.every(k=>Object.hasOwn(p,k))||
 !levels.every(k=>Number.isInteger(p[k])&&p[k]>=0&&p[k]<=10)||
 !points.every(k=>Number.isInteger(p[k])&&Math.abs(p[k])<=1000000000)||
 p.bo_device!=='both'||p.gr_device!=='both'||p.gr_use_access!==0||p.bo_use_cert!==''||p.bo_read_point!==0||![0,1].includes(p.bo_use_secret))return null;
 if([0,1].includes(p.bo_list_level)&&[0,1].includes(p.bo_read_level))return 'public';
 if(allowMembers&&p.bo_list_level===2&&p.bo_read_level===2)return 'member-only';
 return null;
}
export function boardPolicyDigest(rows){
 return createHash('sha256').update(JSON.stringify([...rows].sort((a,b)=>a.source_board<b.source_board?-1:a.source_board>b.source_board?1:0).map(r=>[r.source_board,r.slug,r.name,r.visibility,r.policy_json,r.notice_json]))).digest('hex');
}
export function validateBoardPolicyRow(row){
 check(sourceBoardVisibility(JSON.parse(row.policy_json),true)===row.visibility,'reviewed_board_policy');
 const notices=JSON.parse(row.notice_json);
 check(Array.isArray(notices)&&notices.length<=5000&&new Set(notices).size===notices.length&&notices.every(n=>typeof n==='string'&&n.startsWith(row.source_board+'-')&&/^[1-9]\d{0,9}$/.test(n.slice(row.source_board.length+1))),'reviewed_board_notices');
}
export function reviewedBoardPolicies(db,plan,allowMembers=false){
 const lookup=db.prepare('SELECT r.source_id AS source_board,r.policy_json,r.notice_json,b.slug,b.name FROM legacy_review_boards r JOIN boards b ON b.id=r.board_id WHERE r.source=? AND r.source_id=?');
 const rows=[];
 for(const b of plan.boards){
  const r=lookup.get(plan.source,b.id),visibility=r&&sourceBoardVisibility(JSON.parse(r.policy_json),allowMembers);
  check(r&&visibility&&visibility===b.visibility&&r.slug===b.slug&&r.name===b.name,'reviewed_board_policy');
  const row={...r,visibility};validateBoardPolicyRow(row);rows.push(row);
 }
 return rows;
}
