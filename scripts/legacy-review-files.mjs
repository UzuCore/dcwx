// The reviewed immutable source rows describe file dependencies; they are not
// permission to upload an arbitrary file or to publish a private thread.
import {createHash} from 'node:crypto';
import {safeFileName} from '../src/storage.ts';
const check=(ok,code)=>{if(!ok)throw Error(code)};
const hash=x=>createHash('sha256').update(x).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
export function publicFilePolicy(p){
 return p&&[0,1].includes(p.bo_list_level)&&[0,1].includes(p.bo_read_level)&&[0,1].includes(p.bo_download_level)&&p.bo_read_point===0&&p.bo_download_point===0&&[0,1].includes(p.bo_use_secret)&&p.bo_device==='both'&&p.bo_use_cert===''&&p.gr_use_access===0&&p.gr_device==='both';
}
const optionPublic=s=>typeof s==='string'&&s.split(',').every(v=>['','mail','html1','html2'].includes(v))&&!s.includes('secret');
const key=(board,post,slot,sha,source,manifest)=>'legacy/'+hash(JSON.stringify([source,manifest,board,post,slot,sha]));
const order=(a,b)=>a.source_post<b.source_post?-1:a.source_post>b.source_post?1:a.source_slot-b.source_slot;
export function fileRequirementDigest(rows){
 return hash(JSON.stringify([...rows].sort(order).map(f=>[f.source_board,f.source_post,f.source_slot,f.manifest_sha256,f.sha256,f.object_key,f.name,f.bytes])));
}
export function reviewFileGroups(db,source){
 const batch=db.prepare('SELECT attachment_manifest_sha256 FROM legacy_review_batches WHERE source=?').get(source);
 check(batch&&hex(batch.attachment_manifest_sha256),'review_file_batch');
 const manifest=batch.attachment_manifest_sha256,groups=new Map();
 const rows=db.prepare('SELECT f.*,p.external_id,p.secret,p.preview_json,b.source_id AS source_board,b.policy_json FROM legacy_review_files f JOIN legacy_review_posts p ON p.source=f.source AND p.id=f.post_id JOIN legacy_review_boards b ON b.source=p.source AND b.board_id=p.board_id WHERE f.source=? ORDER BY p.id,f.slot').all(source);
 check(rows.length<=100,'review_file_limit');
 const comments=db.prepare('SELECT post_id,secret,review_json FROM legacy_review_comments WHERE source=?').all(source),denied=new Set();
 for(const c of comments){const m=JSON.parse(c.review_json);if(c.secret||!optionPublic(m.source_fields?.wr_option))denied.add(c.post_id)}
 for(const r of rows){
  if(!groups.has(r.external_id)){
   const p=JSON.parse(r.preview_json),board=JSON.parse(r.policy_json),prefix=r.source_board+'-';
   const id=Number(r.external_id.slice(prefix.length));
   check(r.external_id.startsWith(prefix)&&int(id,1,2147483647)&&r.external_id===prefix+id&&p.source_fields?.wr_id===id&&p.source_fields.wr_parent===id,'review_file_post_identity');
   groups.set(r.external_id,{postId:r.post_id,board:r.source_board,id,manifest,expectedCount:p.source_fields.wr_file,eligible:!r.secret&&!denied.has(r.post_id)&&optionPublic(p.source_fields.wr_option)&&publicFilePolicy(board),files:[]});
  }
  const g=groups.get(r.external_id),ref=JSON.parse(r.reference_json);
  check(ref.source_board===r.source_board&&ref.source_id===r.source_write&&ref.source_post_id===r.external_id&&ref.slot===r.slot&&ref.bytes===r.bytes&&ref.sha256===r.sha256&&ref.blob==='objects/'+r.sha256+'.blob'&&ref.target_attachment_id===null&&ref.publication==='held_private_review'&&hex(r.sha256)&&int(r.bytes,1,268435456)&&int(r.slot,0,2147483647)&&typeof ref.original_name==='string'&&ref.original_name.trim()&&ref.original_name.length<=255,'review_file_reference');
  if(ref.source_kind!=='post'||r.source_write!==r.external_id)g.eligible=false;
  g.files.push({source_board:r.source_board,source_post:r.external_id,source_slot:r.slot,manifest_sha256:manifest,sha256:r.sha256,object_key:key(r.source_board,g.id,r.slot,r.sha256,source,manifest),name:safeFileName(ref.original_name),bytes:r.bytes});
 }
 for(const g of groups.values()){
  if(g.files.length!==g.expectedCount||g.files.length>10||new Set(g.files.map(f=>f.source_slot)).size!==g.files.length)g.eligible=false;
 }
 return groups;
}
export function requiredReviewFiles(db,source,posts,allow=false){
 const groups=reviewFileGroups(db,source),rows=[];
 const sourcePost=db.prepare('SELECT p.secret,p.source_author,p.preview_json,b.source_id AS source_board FROM legacy_review_posts p JOIN legacy_review_boards b ON b.source=p.source AND b.board_id=p.board_id WHERE p.source=? AND p.external_id=?');
 for(const p of posts){
  const origin=sourcePost.get(source,p.id);
  check(origin&&origin.secret===0&&origin.source_author===p.author&&origin.source_board===p.board_id,'review_file_post_identity');
  const originalCount=JSON.parse(origin.preview_json).source_fields?.wr_file;
  const g=groups.get(p.id);
  if(!g){check(originalCount===0,'reviewed_attachment_required');continue}
  check(allow&&g.eligible&&g.board===p.board_id,'reviewed_attachment_required');
  rows.push(...g.files);
 }
 rows.sort(order);
 const bytes=rows.reduce((n,r)=>n+r.bytes,0);
 check(rows.length<=100&&bytes<=3*1024**3,'review_file_limit');
 return {rows,receipt:{expected_files:rows.length,expected_bytes:bytes,file_manifest_sha256:rows.length?rows[0].manifest_sha256:null,file_requirements_sha256:rows.length?fileRequirementDigest(rows):null}};
}
