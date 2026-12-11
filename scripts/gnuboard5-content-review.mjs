// Private normalized content review, not a public import format.
// Original bodies remain in the trusted snapshot. Never fetch source URLs.
import {parseFragment} from 'parse5';
import {createHash} from 'node:crypto';
import {sanitizeRich} from '../src/editor.ts';
import {escapeHtml as esc} from '../src/security.ts';
import {sourceTime} from './gnuboard5-convert.mjs';
import {readFileSync,writeFileSync,statSync,openSync,closeSync,unlinkSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const check=(v,c)=>{if(!v)throw Error(c)};
const int=(v,a=0,b=2147483647)=>Number.isSafeInteger(v)&&v>=a&&v<=b;
const str=(v,max)=>typeof v==='string'&&v.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)&&!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_]{1,20}$/.test(v);
const slug=v=>typeof v==='string'&&/^[a-z][a-z0-9-]{1,39}$/.test(v);
const sha=v=>createHash('sha256').update(v).digest('hex');
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const tags=new Set('p br div strong b em i u s del sub sup blockquote pre code h1 h2 h3 h4 ul ol li table thead tbody tfoot tr th td a hr span time'.split(' '));
const voidTags=new Set(['br','hr']);
const presentation=/^(?:class|style|id|dir|role|tabindex|aria-[a-z-]+|data-[a-z0-9_-]+|datetime)$/;
const htmlNamespace='http://www.w3.org/1999/xhtml';
const options=new Set(['','mail','html1','html2','secret']);
const unique=(rows,key)=>{const m=new Map();for(const r of rows){const k=key(r);check(!m.has(k),'duplicate_source_record');m.set(k,r)}return m};
function editorPath(src,origins){
 if(typeof src!=='string'||src.length>4096||/[\u0000-\u0020\u007f\\]/.test(src))return null;
 let path;
 if(src.startsWith('/data/editor/'))path=src;
 else{
  const match=/^(https?:\/\/[^/?#]+)(\/data\/editor\/[^?#]+)$/.exec(src);
  if(!match||!origins.has(match[1]))return null;
  path=match[2];
 }
 if(/[?#]/.test(path))return null;
 const parts=path.slice('/data/editor/'.length).split('/');
 if(parts.length!==2)return null;
 let dir,file;
 try{[dir,file]=parts.map(decodeURIComponent)}catch{return null}
 if(!/^[A-Za-z0-9_-]{1,60}$/.test(dir)||!str(file,240)||!file||file!==file.trim()||file.startsWith('.')||/[<>:"/\\|?*]/.test(file)||file.endsWith('.'))return null;
 return dir+'/'+file;
}
function inspectHtml(body,mode,origins){
 const flags=new Set(),images=[],attributes=new Map(),unsupported=new Set();
 const count=(tag,key)=>{const k=tag+':'+key;attributes.set(k,(attributes.get(k)||0)+1)};
 if(!str(body,250000)){flags.add('unsupported_source_text');return {preview:null,images,flags:[...flags],attribute_changes:{},unsupported_tags:[]}}
 if(mode==='html2'&&body.includes('\n'))flags.add('html2_whitespace_review');
 let parseError=false;
 const root=parseFragment(body,{scriptingEnabled:true,onParseError:()=>{parseError=true}});
 if(parseError)flags.add('html_parse_review');
 if(/<!|<\?|<\/?(?:html|head|body)\b/i.test(body))flags.add('document_markup_review');
 let nodes=0,failed=false;
 const out=[];
 function walk(n,depth){
  if(++nodes>12000||depth>64){failed=true;return}
  if(n.nodeName==='#text'){
   if(!str(n.value,250000)){flags.add('unsupported_source_text');failed=true;return}
   if(/\{\s*\uC774\uBBF8\uC9C0\s*:/.test(n.value))flags.add('inline_attachment_token');
   out.push(esc(n.value));return
  }
  if(n.nodeName==='#comment'){flags.add('html_comment_omitted');return}
  const tag=n.tagName;
  if(n.namespaceURI!==htmlNamespace||!tag){flags.add('unsupported_markup');return}
  if(tag==='img'){
   const src=n.attrs.find(a=>!a.namespace&&a.name==='src')?.value??'',path=editorPath(src,origins);
   const alt=n.attrs.find(a=>!a.namespace&&a.name==='alt')?.value??'';
   const ref={ordinal:images.length+1,kind:path?'local_editor':'unresolved_image',path,source_url_sha256:sha(src),alt:str(alt,500)?alt:null};
   images.push(ref);
   flags.add(path?'editor_image_mapping_required':'unresolved_image');
   for(const a of n.attrs)if(!['src','alt'].includes(a.name)||a.namespace){count(tag,a.name);if(!['width','height','class','style','loading','decoding','title'].includes(a.name)||a.namespace)flags.add('unsupported_attribute')}
   // Never place an external or source URL into the preview.
   out.push('<span>'+esc('[Image '+ref.ordinal+' pending review]')+'</span>');
   return
  }
  if(!tags.has(tag)){unsupported.add(tag);flags.add('unsupported_markup');return}
  const target=tag==='h1'?'h2':tag==='time'?'span':tag;
  if(target!==tag)flags.add('presentation_review');
  let attrs='';
  for(const a of n.attrs){
   if(a.namespace||!str(a.value,4096)){count(tag,a.name);flags.add('unsupported_attribute');continue}
   if(tag==='a'&&a.name==='href'){
    try{const u=new URL(a.value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||a.value!==a.value.trim()||/[\u0000-\u0020\u007f\\]/.test(a.value)||u.href.length>2048)throw Error('link');
     attrs+=' href="'+esc(u.href)+'"';flags.add('link_destination_review');
    }catch{count(tag,a.name);flags.add('unsupported_link')}
   }else if(tag==='a'&&['rel','target','title'].includes(a.name)){count(tag,a.name);flags.add('presentation_review')}
   else if(['td','th'].includes(tag)&&['colspan','rowspan'].includes(a.name)&&/^[1-9]\d?$/.test(a.value)&&Number(a.value)<=20)attrs+=' '+a.name+'="'+a.value+'"';
   else if(presentation.test(a.name)){count(tag,a.name);flags.add('presentation_review')}
   else{count(tag,a.name);flags.add('unsupported_attribute')}
  }
  out.push('<'+target+attrs+'>');
  if(!voidTags.has(target)){for(const child of n.childNodes){if(failed)break;walk(child,depth+1)}out.push('</'+target+'>')}
 }
 for(const child of root.childNodes){if(failed)break;walk(child,0)}
 const candidate=failed?null:sanitizeRich(out.join(''));
 if(!candidate)flags.add('preview_size_or_empty');
 return {preview:candidate,images,flags:[...flags].sort(),attribute_changes:Object.fromEntries([...attributes].sort()),unsupported_tags:[...unsupported].sort()};
}
function visibility(b,g){
 const restricted=b.bo_list_level>1||b.bo_read_level>1||b.bo_read_point!==0||b.bo_device!=='both'||b.bo_use_cert!==''||g.gr_use_access!==0||g.gr_device!=='both';
 return restricted?'restricted':'public_candidate';
}
export function reviewContent(raw,now=Math.floor(Date.now()/1000)){
 check(raw?.format==='cloudboard-gnuboard5-content-review-input-v1'&&typeof raw.source==='string'&&/^[a-z][a-z0-9-]{1,29}$/.test(raw.source)&&hex(raw.snapshot_sha256)&&int(raw.timezone_offset_minutes,-840,840)&&Array.isArray(raw.origins)&&raw.origins.length<=5&&raw.origins.every(x=>typeof x==='string'&&/^https?:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?$/.test(x)),'review_input');
 check(Array.isArray(raw.boards)&&raw.boards.length>=1&&raw.boards.length<=20&&Array.isArray(raw.groups)&&raw.groups.length<=100&&Array.isArray(raw.writes)&&raw.writes.length<=20000&&Array.isArray(raw.attachments)&&raw.attachments.length<=20000&&Array.isArray(raw.member_ids)&&raw.member_ids.length<=5000,'review_input_bounds');
 const origins=new Set(raw.origins),groups=unique(raw.groups,g=>g.gr_id),boards=unique(raw.boards,b=>b.source_id),members=new Set(raw.member_ids);
 check(members.size===raw.member_ids.length&&raw.member_ids.every(x=>typeof x==='string'&&x.length>0&&x.length<=80),'invalid_member_ids');
 const outBoards=[],posts=[],comments=[],images=[],fileRefs=[],report={boards:0,posts:0,comments:0,authors:0,attachments:0,local_image_references:0,unresolved_image_references:0,unique_local_images:0,deep_replies:0,secret_posts:0,secret_comments:0,restricted_board_posts:0,preview_posts:0,posts_without_review_flags:0,held_posts:0,flags:{}};
 const authorSet=new Set(),flagCount=f=>{report.flags[f]=(report.flags[f]||0)+1};
 const files=unique(raw.attachments,a=>a.source_board+':'+a.source_id+':'+a.slot);
 const byWrite=new Map();
 for(const a of files.values()){
  check(boards.has(a.source_board)&&int(a.source_id,1)&&int(a.slot)&&['verified_local','empty_slot'].includes(a.status),'invalid_file_ref');
  if(a.status==='verified_local')check(hex(a.sha256)&&int(a.bytes,1,268435456),'invalid_file_ref');
  else check(a.sha256===null&&a.bytes===null,'invalid_empty_slot');
  const k=a.source_board+':'+a.source_id;
  if(!byWrite.has(k))byWrite.set(k,[]);
  byWrite.get(k).push(a);
 }
 const indexed=unique(raw.writes,w=>w.source_board+':'+w.row?.wr_id);
 for(const a of files.values())check(indexed.has(a.source_board+':'+a.source_id),'orphan_file');
 const imagePaths=new Set();
 for(const [bid,entry] of boards){
  const b=entry.row,g=groups.get(b?.gr_id);
  check(id(bid)&&slug(entry.target_slug)&&str(entry.target_name,80)&&entry.target_name.trim()&&b.bo_table===bid&&g&&int(b.bo_count_write,0,5000)&&int(b.bo_count_comment,0,15000),'invalid_board');
  for(const k of ['bo_list_level','bo_read_level','bo_write_level','bo_comment_level','bo_download_level','bo_upload_level'])check(int(b[k],0,10),'invalid_board_policy');
  for(const k of ['bo_read_point','bo_download_point','bo_write_point','bo_comment_point'])check(int(b[k],-1000000000,1000000000),'invalid_board_policy');
  check(['both','pc','mobile'].includes(b.bo_device)&&str(b.bo_use_cert,80)&&int(b.bo_use_secret,0,2)&&int(g.gr_use_access,0,1)&&['both','pc','mobile'].includes(g.gr_device)&&typeof b.bo_notice==='string','invalid_board_policy');
  const boardVisibility=visibility(b,g);
  const all=raw.writes.filter(w=>w.source_board===bid).map(w=>w.row),byId=unique(all,r=>r.wr_id);
  const boardPosts=all.filter(r=>r.wr_is_comment===0),boardComments=all.filter(r=>r.wr_is_comment===1);
  check(boardPosts.length+boardComments.length===all.length&&boardPosts.length===b.bo_count_write&&boardComments.length===b.bo_count_comment,'board_count_mismatch');
  const notices=String(b.bo_notice).split(',').map(s=>s.trim()).filter(Boolean).map(Number);
  check(notices.every(n=>int(n,1)&&byId.get(n)?.wr_is_comment===0)&&new Set(notices).size===notices.length,'notice_reference');
  const policy={};for(const k of ['bo_list_level','bo_read_level','bo_write_level','bo_comment_level','bo_download_level','bo_upload_level','bo_read_point','bo_download_point','bo_write_point','bo_comment_point','bo_device','bo_use_cert','bo_use_secret'])policy[k]=b[k];
  policy.gr_use_access=g.gr_use_access;policy.gr_device=g.gr_device;
  outBoards.push({source_id:bid,target_slug:entry.target_slug,target_name:entry.target_name,source_group:b.gr_id,source_policy:policy,visibility:boardVisibility,notice_order:notices.map(n=>bid+'-'+n),posts:boardPosts.length,comments:boardComments.length,publication:'held_private_review'});
  const threads=new Map(),positions=new Map();
  for(const r of all){
   check(int(r.wr_id,1)&&int(r.wr_parent,1)&&int(r.wr_file,0,20000)&&typeof r.wr_option==='string'&&r.wr_option.length<=120&&str(r.mb_id,80)&&members.has(r.mb_id)&&typeof r.wr_content==='string'&&r.wr_content.length<=250000,'invalid_source_write');
   authorSet.add(r.mb_id);
   if(r.wr_is_comment===0)check(r.wr_parent===r.wr_id,'invalid_post_parent');
   else{
    check(byId.get(r.wr_parent)?.wr_is_comment===0&&int(r.wr_comment,1)&&typeof r.wr_comment_reply==='string'&&/^[A-Z]{0,10}$/.test(r.wr_comment_reply),'invalid_comment_relation');
    if(!threads.has(r.wr_parent))threads.set(r.wr_parent,[]);threads.get(r.wr_parent).push(r);
    const key=r.wr_parent+':'+r.wr_comment+':'+r.wr_comment_reply;check(!positions.has(key),'duplicate_comment_position');positions.set(key,r);
   }
  }
  function base(r){
   const tokens=r.wr_option.split(','),flags=new Set(),ts=sourceTime(r.wr_datetime,raw.timezone_offset_minutes,now);
   const secret=tokens.includes('secret');
   if(secret)flags.add('secret_content');if(boardVisibility==='restricted')flags.add('restricted_board');
   if(tokens.some(t=>!options.has(t))||tokens.includes('html1')&&tokens.includes('html2'))flags.add('unsupported_option');
   if(ts===null)flags.add('invalid_datetime');
   if(r.wr_link1||r.wr_link2)flags.add('source_link_fields');
   if(Array.from({length:20},(_,i)=>r['wr_'+(i+1)]).some(Boolean))flags.add('custom_fields');
   const attachments=byWrite.get(bid+':'+r.wr_id)||[],actual=attachments.filter(a=>a.status==='verified_local');
   if(actual.length)flags.add('attachment_mapping_required');
   if(r.wr_file!==actual.length&&r.wr_file!==attachments.length)flags.add('file_count_mismatch');
   for(const a of actual)fileRefs.push({source_board:bid,source_id:bid+'-'+r.wr_id,source_post_id:bid+'-'+r.wr_parent,slot:a.slot,bytes:a.bytes,sha256:a.sha256,target_attachment_id:null});
   return {flags,tokens,secret,created_at:ts,attachment_count:actual.length,source_body_sha256:sha(r.wr_content)};
  }
  for(const p of boardPosts){
   const x=base(p),children=threads.get(p.wr_id)||[],mode=x.tokens.includes('html2')?'html2':x.tokens.includes('html1')?'html1':'text';
   const preview=mode==='text'?{preview:str(p.wr_content,20000)&&p.wr_content.trim()?{html:null,text:p.wr_content}:null,images:[],flags:[],attribute_changes:{},unsupported_tags:[]}:inspectHtml(p.wr_content,mode,origins);
   for(const f of preview.flags)x.flags.add(f);
   if(!str(p.wr_subject,150)||!p.wr_subject.trim()||!preview.preview)x.flags.add('body_or_title_review');
   if(p.wr_reply)x.flags.add('post_reply_tree');
   if(children.length!==p.wr_comment)x.flags.add('comment_count_mismatch');
   if(b.bo_download_level>1||b.bo_download_point!==0)x.flags.add('download_policy_review');
   for(const img of preview.images){
    const item={source_board:bid,source_post_id:bid+'-'+p.wr_id,...img,target_attachment_id:null};images.push(item);
    if(img.path){imagePaths.add(img.path);report.local_image_references++}else report.unresolved_image_references++;
   }
   for(const c of children){
    const y=base(c),depth=c.wr_comment_reply.length;
    let parent=null;
    if(depth){const prior=positions.get(p.wr_id+':'+c.wr_comment+':'+c.wr_comment_reply.slice(0,-1));if(prior)parent=bid+'-'+prior.wr_id;else y.flags.add('missing_comment_parent')}
    if(depth>1){y.flags.add('deep_comment_reply');report.deep_replies++}
    if(y.tokens.includes('html1')||y.tokens.includes('html2'))y.flags.add('html_comment_review');
    if(!str(c.wr_content,4000)||!c.wr_content.trim())y.flags.add('comment_body_review');
    if(y.created_at===null||x.created_at===null||y.created_at<x.created_at)y.flags.add('comment_datetime_review');
    if(parent){const prior=byId.get(Number(parent.slice(bid.length+1)));if(sourceTime(prior.wr_datetime,raw.timezone_offset_minutes,now)>y.created_at)y.flags.add('comment_datetime_review')}
    if(y.secret)report.secret_comments++;
    if(y.flags.size)x.flags.add('comment_thread_review');
    const flags=[...y.flags].sort();flags.forEach(flagCount);
    comments.push({source_id:bid+'-'+c.wr_id,source_post_id:bid+'-'+p.wr_id,parent_id:parent,source_comment_number:c.wr_comment,source_reply_path:c.wr_comment_reply,depth,author:c.mb_id,target_user_id:null,created_at:y.created_at,secret:y.secret,body:!y.flags.has('html_comment_review')&&str(c.wr_content,4000)?c.wr_content:null,source_body_sha256:y.source_body_sha256,flags,publication:'held_private_review'});
   }
   if(x.secret)report.secret_posts++;
   if(boardVisibility==='restricted')report.restricted_board_posts++;
   if(preview.preview)report.preview_posts++;
   if(!x.flags.size)report.posts_without_review_flags++;else report.held_posts++;
   const flags=[...x.flags].sort();flags.forEach(flagCount);
   posts.push({source_id:bid+'-'+p.wr_id,source_board:bid,target_slug:entry.target_slug,author:p.mb_id,target_user_id:null,target_post_id:null,title:str(p.wr_subject,150)?p.wr_subject:null,created_at:x.created_at,updated_at:x.created_at,secret:x.secret,pinned:notices.includes(p.wr_id),source_thread_number:p.wr_num,source_reply_path:p.wr_reply,comment_count:children.length,attachment_count:x.attachment_count,source_body_sha256:x.source_body_sha256,preview_html:preview.preview?.html??null,preview_text:preview.preview?.text??null,source_format:mode,image_count:preview.images.length,attribute_changes:preview.attribute_changes,unsupported_tags:preview.unsupported_tags,flags,publication:'held_private_review'});
  }
 }
 check(raw.writes.every(w=>boards.has(w.source_board))&&posts.length<=5000&&comments.length<=15000&&images.length<=2000,'review_scope_or_limit');
 Object.assign(report,{boards:outBoards.length,posts:posts.length,comments:comments.length,authors:authorSet.size,attachments:fileRefs.length,unique_local_images:imagePaths.size});
 return {format:'cloudboard-gnuboard5-private-content-review-v1',source:raw.source,snapshot_sha256:raw.snapshot_sha256,policy:{public:false,target_db_written:false,original_body_retained_in_source_snapshot:true,preview_is_not_publishable:true,external_images_fetched:false},boards:outBoards,posts,comments,attachments:fileRefs,images,report};
}
export function runContentReview({input,output}){
 const st=statSync(input);check(st.isFile()&&st.size>0&&st.size<=32*1024**2,'input_size');
 const bytes=readFileSync(input);check(bytes.length<=32*1024**2,'input_size');
 const result=reviewContent(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
 if(output){const data=JSON.stringify(result)+'\n';check(Buffer.byteLength(data)<=32*1024**2,'output_size');const fd=openSync(output,'wx',0o600);try{try{writeFileSync(fd,data)}finally{closeSync(fd)}}catch(e){unlinkSync(output);throw e}}
 return result.report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{const args=new Map();for(const a of process.argv.slice(2)){const i=a.indexOf('=');check(i>2,'invalid_argument');const k=a.slice(0,i),v=a.slice(i+1);check(['--input','--output'].includes(k)&&v&&!args.has(k),'invalid_argument');args.set(k,v)}check(args.has('--input'),'missing_input');console.log(JSON.stringify(runContentReview({input:args.get('--input'),output:args.get('--output')})))}
 catch(e){console.error('Private content review refused: '+(/^[a-z_]{3,100}$/.test(String(e.message))?e.message:'validation_or_io_failure'));process.exitCode=1}
}
