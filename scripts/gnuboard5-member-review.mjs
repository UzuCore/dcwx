// Pure, offline intake of a deliberately non-credential-bearing G5 member roster.
// This is an identity reconciliation plan, not an account creation/claim tool.
import {readFileSync,statSync,openSync,writeFileSync,closeSync,unlinkSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {validUsername} from '../src/security.ts';
import {sourceTime} from './gnuboard5-convert.mjs';
const check=(ok,code)=>{if(!ok)throw Error(code)};
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const positive=v=>Number.isSafeInteger(v)&&v>0;
const natural=v=>Number.isSafeInteger(v)&&v>=0;
const sourceId=v=>typeof v==='string'&&v.length>=1&&v.length<=80&&!/[\u0000-\u001f\u007f]/.test(v)&&!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v);
const validName=v=>typeof v==='string'&&v.trim().length>0&&v.length<=40&&!/[\u0000-\u001f\u007f]/.test(v)&&!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v);
const dateText=v=>typeof v==='string'&&v.length<=32&&!/[\u0000-\u001f\u007f]/.test(v);
const nonemptyDate=v=>v!==''&&v!=='00000000'&&v!=='0000-00-00'&&v!=='0000-00-00 00:00:00';
const keys=['mb_no','mb_id','mb_nick','mb_level','mb_point','mb_datetime','mb_leave_date','mb_intercept_date','mb_email_certify'];
export function reviewLegacyMembers(raw,now=Math.floor(Date.now()/1000)){
 check(exact(raw,['format','source','timezone_offset_minutes','members','authorship'])&&raw.format==='cloudboard-gnuboard5-roster-v1'&&typeof raw.source==='string'&&/^[a-z][a-z0-9-]{1,29}$/.test(raw.source)&&Number.isInteger(raw.timezone_offset_minutes)&&Math.abs(raw.timezone_offset_minutes)<=840&&Array.isArray(raw.members)&&raw.members.length>=1&&raw.members.length<=5000&&Array.isArray(raw.authorship)&&raw.authorship.length<=20000,'roster_format');
 const ids=new Map(),numbers=new Set(),names=new Map();
 for(const m of raw.members){
  check(exact(m,keys)&&positive(m.mb_no)&&sourceId(m.mb_id)&&typeof m.mb_nick==='string'&&m.mb_nick.length<=512&&Number.isSafeInteger(m.mb_level)&&Number.isSafeInteger(m.mb_point)&&['mb_datetime','mb_leave_date','mb_intercept_date','mb_email_certify'].every(k=>dateText(m[k])),'roster_member');
  check(!ids.has(m.mb_id)&&!numbers.has(m.mb_no),'duplicate_member');
  ids.set(m.mb_id,m);numbers.add(m.mb_no);
  const name=m.mb_id.toLowerCase();names.set(name,(names.get(name)||0)+1);
 }
 const authors=new Map();
 let posts=0,comments=0;
 for(const a of raw.authorship){
  check(exact(a,['source_id','posts','comments'])&&sourceId(a.source_id)&&natural(a.posts)&&natural(a.comments)&&a.posts+a.comments>0&&!authors.has(a.source_id),'roster_authorship');
  posts+=a.posts;comments+=a.comments;check(posts<=5000&&comments<=15000,'roster_authorship_limit');authors.set(a.source_id,a);
 }
 const summary={members:ids.size,authors:authors.size,posts,comments,missing_source_authors:0,missing_author_posts:0,missing_author_comments:0,source_withdrawn:0,source_blocked:0,source_privileged:0,source_certification_recorded:0,ordinary_identity_review:0,manual_review:0,manual_author_count:0,manual_author_posts:0,manual_author_comments:0,source_points_total:0,levels:{},reason_counts:{},mapped_members:0,active_accounts_created:0};
 const members=[];
 for(const m of raw.members){
  const reasons=[],name=m.mb_id.toLowerCase(),a=authors.get(m.mb_id),withdrawn=nonemptyDate(m.mb_leave_date),blocked=nonemptyDate(m.mb_intercept_date),privileged=m.mb_level===10||['admin','root'].includes(name),cert=nonemptyDate(m.mb_email_certify);
  if(withdrawn){reasons.push('source_withdrawn');summary.source_withdrawn++}
  if(blocked){reasons.push('source_blocked');summary.source_blocked++}
  if(privileged){reasons.push('source_privileged');summary.source_privileged++}
  if(!validUsername(m.mb_id))reasons.push('username_invalid');
  if(names.get(name)>1)reasons.push('username_case_collision');
  if(!validName(m.mb_nick))reasons.push('display_name_invalid');
  if(m.mb_level<1||m.mb_level>10)reasons.push('source_level_invalid');
  if(m.mb_point<0||m.mb_point>1000000000)reasons.push('point_balance_out_of_range');
  const created=sourceTime(m.mb_datetime,raw.timezone_offset_minutes,now);
  if(created===null)reasons.push('invalid_join_datetime');
  summary.source_certification_recorded+=Number(cert);
  summary.source_points_total+=m.mb_point;check(Number.isSafeInteger(summary.source_points_total),'point_total_overflow');
  const level=String(m.mb_level);summary.levels[level]=(summary.levels[level]||0)+1;
  for(const reason of reasons)summary.reason_counts[reason]=(summary.reason_counts[reason]||0)+1;
  const state=reasons.length?'manual_review':'identity_verification_required';
  summary[reasons.length?'manual_review':'ordinary_identity_review']++;
  if(reasons.length&&a){summary.manual_author_count++;summary.manual_author_posts+=a.posts;summary.manual_author_comments+=a.comments}
  members.push({source_no:m.mb_no,source_id:m.mb_id,source_display_name:m.mb_nick,source_level:m.mb_level,source_points:m.mb_point,source_created_at:created,source_email_certification_recorded:cert,posts:a?.posts??0,comments:a?.comments??0,state,reasons,
   proposed_username:state==='identity_verification_required'?name:null,target_user_id:null,target_level:null,target_points:null,target_email_verified:false});
 }
 const missing=[];
 for(const [source_id,a] of authors)if(!ids.has(source_id)){missing.push({...a});summary.missing_source_authors++;summary.missing_author_posts+=a.posts;summary.missing_author_comments+=a.comments}
 members.sort((a,b)=>a.source_no-b.source_no);
 const authorMap={format:'cloudboard-author-map-v1',source:raw.source,authors:[...authors.keys()].sort().map(source_id=>({source_id,user_id:null}))};
 return {format:'cloudboard-gnuboard5-member-review-v1',source:raw.source,summary,members,missing_authors:missing,author_map:authorMap,policy:{account_creation:false,automatic_matching:false,source_password_import:false,source_email_import:false,source_email_certification_trusted:false,source_roles_auto_granted:false,source_points_auto_granted:false,all_target_ids_require_verified_identity:true}};
}
export function runMemberReview({input,output}){
 const st=statSync(input);check(st.isFile()&&st.size>0&&st.size<=8*1024*1024,'roster_input_size');
 const bytes=readFileSync(input);check(bytes.length>0&&bytes.length<=8*1024*1024,'roster_input_size');
 const result=reviewLegacyMembers(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
 if(output){
  check(extname(output).toLowerCase()==='.json','roster_output_json');
  const fd=openSync(resolve(output),'wx',0o600);
  try{try{writeFileSync(fd,JSON.stringify(result)+'\n')}finally{closeSync(fd)}}catch(e){unlinkSync(resolve(output));throw e}
 }
 return {source:result.source,...result.summary,output_written:!!output};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.argv.length===3&&process.argv[2]==='--help')console.log('pnpm review:gnuboard5-members --input=private-roster.json [--output=NEW_PRIVATE_REVIEW.json]\nNo password, email, identity linking or account creation. See docs/gnuboard5-converter.md.');
  else{
   const flags=new Map();
   for(const arg of process.argv.slice(2)){const i=arg.indexOf('=');check(i>2,'invalid_argument');const k=arg.slice(0,i),v=arg.slice(i+1);check(['--input','--output'].includes(k)&&v&&!flags.has(k),'invalid_argument');flags.set(k,v)}
   check(flags.has('--input'),'missing_input');
   console.log(JSON.stringify(runMemberReview({input:flags.get('--input'),output:flags.get('--output')})));
  }
 }catch(e){console.error('Member review refused: '+(/^[a-z_]{3,80}$/.test(String(e.message))?e.message:'validation_or_io_failure'));process.exitCode=1}
}
