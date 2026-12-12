// Gnuboard5 -> CloudBoard public-text staging input. Offline only.
import {readFileSync,statSync,mkdirSync,writeFileSync,rmSync,existsSync,openSync,closeSync,rmdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {readMysqlDump} from './gnuboard5-sql.mjs';
import {normalizeImport} from './legacy-import.mjs';
import {legacyRich,legacyRichPresentation} from './legacy-rich.mjs';
const MAX_DUMP=64*1024*1024,MAX_JSON=16*1024*1024;
const check=(ok,code)=>{if(!ok)throw Error(code)};
const key=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,20}$/.test(v);
const boardKey=v=>typeof v==='string'&&/^[A-Za-z0-9_]{1,20}$/.test(v);
const slug=v=>typeof v==='string'&&/^[a-z][a-z0-9-]{1,39}$/.test(v);
const unique=(rows,field)=>{const m=new Map();for(const row of rows){check(!m.has(row[field]),'duplicate_source_row');m.set(row[field],row)}return m};
const exact=(o,fields)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k));
const integer=v=>typeof v==='string'&&/^(?:0|[1-9]\d{0,9})$/.test(v)&&Number(v)<=2147483647?Number(v):null;
const text=(v,max)=>typeof v==='string'&&v.length<=max&&v.trim().length>0&&!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v)&&!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v);
const extra=Array.from({length:10},(_,i)=>'wr_'+(i+1));
export const boardCols=['bo_table','gr_id','bo_subject','bo_device','bo_list_level','bo_read_level','bo_read_point','bo_use_secret','bo_use_cert','bo_notice','bo_count_write','bo_count_comment'];
export const groupCols=['gr_id','gr_device','gr_use_access'];
const fileCols=['bo_table','wr_id'];
const optionalFileCols=['bf_file','bf_source','bf_filesize','bf_fileurl','bf_thumburl','bf_storage'];
const writeCols=['wr_id','wr_num','wr_reply','wr_parent','wr_is_comment','wr_comment','wr_comment_reply','wr_option','wr_subject','wr_content','mb_id','wr_datetime','wr_file','wr_link1','wr_link2',...extra];
export function configCheck(c){
 check(exact(c,['format','source','prefix','timezone_offset_minutes','boards',...(c&&Object.hasOwn(c,'html_mode')?['html_mode']:[]),...(c&&Object.hasOwn(c,'notice_mode')?['notice_mode']:[])])&&(c.html_mode===undefined||c.html_mode==='safe')&&(c.notice_mode===undefined||c.notice_mode==='preserve')&&c.format==='cloudboard-gnuboard5-v1'&&typeof c.source==='string'&&/^[a-z][a-z0-9-]{1,29}$/.test(c.source)&&typeof c.prefix==='string'&&/^[A-Za-z0-9_]{1,20}_$/.test(c.prefix)&&Number.isInteger(c.timezone_offset_minutes)&&Math.abs(c.timezone_offset_minutes)<=840&&Array.isArray(c.boards)&&c.boards.length>=1&&c.boards.length<=20,'converter_config');
 for(const b of c.boards)check(exact(b,['table','slug',...(b&&Object.hasOwn(b,'name')?['name']:[])])&&boardKey(b.table)&&slug(b.slug)&&(b.name===undefined||text(b.name,80)&&b.name===b.name.trim()&&!/[\r\n\t]/.test(b.name)),'converter_board_config');
 check(new Set(c.boards.map(b=>b.table.toLowerCase())).size===c.boards.length&&new Set(c.boards.map(b=>b.slug)).size===c.boards.length,'converter_board_duplicate');
 return c;
}
export function sourceTime(value,offset,now){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value))return null;
 const iso=value.replace(' ','T')+'Z',ms=Date.parse(iso);
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==iso.slice(0,19))return null;
 const ts=ms/1000-offset*60;
 return Number.isSafeInteger(ts)&&ts>=0&&ts<=now?ts:null;
}
export function discoverGnuboard5(dump,prefix){
 check(typeof prefix==='string'&&/^[A-Za-z0-9_]{1,20}_$/.test(prefix),'converter_prefix');
 const {tables}=readMysqlDump(dump,new Map([[prefix+'board',boardCols],[prefix+'group',groupCols]]));
 const groups=unique(tables.get(prefix+'group'),'gr_id');
 const boards=unique(tables.get(prefix+'board'),'bo_table');
 return {format:'cloudboard-gnuboard5-catalog-v1',prefix,boards:[...boards.values()].map(b=>{
  const reason=!boardKey(b.bo_table)?'unsupported_board_id':boardReason(b,groups.get(b.gr_id));
  return {table:b.bo_table,group:b.gr_id,posts:integer(b.bo_count_write),comments:integer(b.bo_count_comment),candidate:reason===null,reason};
 })};
}
export function boardReason(b,g){
 if(!g||g.gr_device!=='both'||g.gr_use_access!=='0')return 'restricted_group';
 if(b.bo_device!=='both'||!['0','1'].includes(b.bo_list_level)||!['0','1'].includes(b.bo_read_level)||b.bo_use_cert!==''||b.bo_read_point!=='0'||!['0','1'].includes(b.bo_use_secret))return 'restricted_board';
 if(!text(b.bo_subject,80))return 'unsupported_board_name';
 return null;
}
function htmlOption(option){
 if(!['html1','html2','html1,mail','html2,mail','mail,html1','mail,html2'].includes(option))return null;
 return option.includes('html2')?'html2':'html1';
}
function rowReason(r,post,attached,notices,offset,now,richEnabled=false,preserveNotice=false,reviewedAttachment=false){
 const html=post&&richEnabled&&htmlOption(r.wr_option);
 if(!['','mail'].includes(r.wr_option)&&!html)return typeof r.wr_option==='string'&&r.wr_option.split(',').includes('secret')?'secret_content':'html_or_unknown_option';
 if((attached.has(r.wr_id)||r.wr_file!=='0')&&!reviewedAttachment)return 'attachment';
 if(!key(r.mb_id))return 'anonymous_or_unsupported_author';
 if(r.wr_link1!==''||r.wr_link2!=='')return 'external_link_field';
 if(extra.some(k=>r[k]!==''))return 'custom_field';
 if(r.wr_reply!=='')return 'post_reply_tree';
 if(post&&notices.has(r.wr_id)&&!preserveNotice)return 'pinned_post';
 if(!text(r.wr_content,html?50000:post?20000:4000)||post&&!text(r.wr_subject,150))return 'unsupported_text';
 if(/\{이미지\s*:/i.test(r.wr_content))return 'inline_attachment';
 if(sourceTime(r.wr_datetime,offset,now)===null)return 'invalid_datetime';
 return null;
}
export function convertGnuboard5(dump,config,now=Math.floor(Date.now()/1000),reviewed=null){
 check(reviewed===null||reviewed.attachmentPosts instanceof Set&&typeof reviewed.presentation==='boolean','reviewed_converter_options');
 const c=configCheck(config),p=c.prefix;
 const selection=new Map([[p+'board',boardCols],[p+'group',groupCols],[p+'board_file',{required:fileCols,optional:optionalFileCols}],...c.boards.map(b=>[p+'write_'+b.table,writeCols])]);
 const {tables,retained,statements,schemas}=readMysqlDump(dump,selection),boards=unique(tables.get(p+'board'),'bo_table'),groups=unique(tables.get(p+'group'),'gr_id');
 const chosen=new Set(c.boards.map(b=>b.table)),files=new Map(),fileReferences=new Map();
 for(const f of tables.get(p+'board_file')){
  if(!chosen.has(f.bo_table))continue;
  check(integer(f.wr_id)>0,'invalid_file_reference');
  if(!fileReferences.has(f.bo_table))fileReferences.set(f.bo_table,new Set());
  fileReferences.get(f.bo_table).add(f.wr_id);
  // Only a fully described, empty local placeholder can be ignored. A
  // missing filename column or external reference still withholds the post.
  if(schemas.has(p+'board_file')&&f.bf_file===''&&f.bf_source===''&&f.bf_filesize==='0'&&['bf_fileurl','bf_thumburl','bf_storage'].every(k=>f[k]===undefined||f[k]===''))continue;
  if(!files.has(f.bo_table))files.set(f.bo_table,new Set());
  files.get(f.bo_table).add(f.wr_id);
 }
 const legacy={format:'cloudboard-public-text-v1',source:c.source,boards:[],posts:[],comments:[]};
 const report={format:'cloudboard-gnuboard5-report-v1',source:c.source,decoded_utf8_sha256:createHash('sha256').update(dump).digest('hex'),timezone_offset_minutes:c.timezone_offset_minutes,retained_source_rows:retained,sql_statements:statements,boards:[],included:{boards:0,posts:0,comments:0,authors:0},held:{boards:0,posts:0,comments:0},reasons:{},held_records:[],notes:['Original group layout, categories, counters, reactions, account credentials, points, custom settings and files are not migrated.','wr_datetime is preserved; wr_last is activity, not an edit timestamp. updated_at equals created_at.','Public access and ownership require original-site and custom-plugin review.']};
 const authors=new Set();let richPosts=0,pinnedPosts=0;
 if(reviewed){report.reviewed_attachment_posts=[];report.presentation_normalizations=[];report.reviewed_inline_posts=[]}
 for(const b of c.boards){
  const info=boards.get(b.table);check(info,'missing_board_metadata');
  const rows=tables.get(p+'write_'+b.table),indexed=unique(rows,'wr_id'),posts=[],comments=[],byPost=new Map(),families=new Map(),attached=files.get(b.table)||new Set();
  const summary={table:b.table,slug:b.slug,posts:0,comments:0,included_posts:0,included_comments:0,reasons:{}};
  const reason=(r,id,children)=>{summary.reasons[r]=(summary.reasons[r]||0)+1;report.reasons[r]=(report.reasons[r]||0)+1;report.held_records.push({board:b.table,post_id:id,comments:children,reason:r})};
  for(const r of rows){
   check(integer(r.wr_id)>0&&integer(r.wr_parent)>0&&typeof r.wr_num==='string'&&/^-\d{1,10}$/.test(r.wr_num)&&['0','1'].includes(r.wr_is_comment),'invalid_write_row');
   if(r.wr_is_comment==='0'){
    check(r.wr_parent===r.wr_id,'invalid_post_parent');posts.push(r);
    if(!families.has(r.wr_num))families.set(r.wr_num,[]);families.get(r.wr_num).push(r);
   }else{
    comments.push(r);if(!byPost.has(r.wr_parent))byPost.set(r.wr_parent,[]);byPost.get(r.wr_parent).push(r);
   }
  }
  summary.posts=posts.length;summary.comments=comments.length;
  const group=groups.get(info.gr_id);
  const memberOnly=reviewed?.memberBoards===true&&info.bo_list_level==='2'&&info.bo_read_level==='2'&&boardReason({...info,bo_list_level:'1',bo_read_level:'1'},group)===null;
  const visibility=memberOnly?'member-only':'public';
  const deny=memberOnly?null:boardReason(info,group);
  check(integer(info.bo_count_write)===posts.length&&integer(info.bo_count_comment)===comments.length,'source_board_count_mismatch');
  for(const r of comments)check(indexed.get(r.wr_parent)?.wr_is_comment==='0','orphan_comment');
  for(const id of fileReferences.get(b.table)||[])check(indexed.has(id),'orphan_file');
  const noticeList=typeof info.bo_notice==='string'?info.bo_notice.split(',').map(s=>s.trim()).filter(Boolean):null;
  check(noticeList&&noticeList.every(n=>integer(n)>0&&indexed.get(n)?.wr_is_comment==='0'),'invalid_notice_metadata');
  const notices=new Set(noticeList);
  if(deny){
   reason(deny,null,comments.length);report.held.boards++;report.held.posts+=posts.length;report.held.comments+=comments.length;
   report.boards.push(summary);continue;
  }
  // Withhold the entire post thread if any row is unsupported.
  const external=id=>b.table+'-'+id;
  for(const post of posts){
   const children=byPost.get(post.wr_id)||[];
   const reviewedAttachment=!memberOnly&&!!reviewed?.attachmentPosts.has(external(post.wr_id))&&attached.has(post.wr_id)&&post.wr_file!=='0';
   let hold=rowReason(post,true,attached,notices,c.timezone_offset_minutes,now,c.html_mode==='safe',c.notice_mode==='preserve',reviewedAttachment),rich=null;
   const html=c.html_mode==='safe'&&htmlOption(post.wr_option);
   if(!hold&&html){rich=legacyRich(post.wr_content,{autoBreak:html==='html2'});if(!rich&&reviewed?.inlineRich)rich=reviewed.inlineRich(external(post.wr_id),post.wr_content,{autoBreak:html==='html2',presentation:reviewed.presentation});if(!rich&&reviewed?.presentation)rich=legacyRichPresentation(post.wr_content,{autoBreak:html==='html2'});if(!rich)hold='unsupported_html';}
   if(!hold&&(families.get(post.wr_num).length!==1||post.wr_reply!==''))hold='post_reply_tree';
   if(!hold&&integer(post.wr_comment)!==children.length)hold='post_comment_count_mismatch';
   const roots=new Map(),positions=new Map();
   if(!hold){
    for(const r of children){
     const cr=rowReason(r,false,attached,notices,c.timezone_offset_minutes,now);
     if(cr){hold=cr;break}
     if(r.wr_num!==post.wr_num||integer(r.wr_comment)===null||Number(r.wr_comment)<1||typeof r.wr_comment_reply!=='string'||!(reviewed?.deepComments?/^[A-Z]{0,10}$/:/^[A-Z]{0,1}$/).test(r.wr_comment_reply)){hold='unsupported_comment_tree';break}
     const k=r.wr_comment+':'+r.wr_comment_reply;
     if(positions.has(k)){hold='duplicate_comment_position';break}positions.set(k,r);
     if(!r.wr_comment_reply)roots.set(r.wr_comment,r);
    }
   }
   const created=sourceTime(post.wr_datetime,c.timezone_offset_minutes,now);
   if(!hold)for(const r of children){
    const ts=sourceTime(r.wr_datetime,c.timezone_offset_minutes,now),root=roots.get(r.wr_comment);
    const parent=r.wr_comment_reply?positions.get(r.wr_comment+':'+r.wr_comment_reply.slice(0,-1)):root;
    if(ts<created||!root||!parent||sourceTime(parent.wr_datetime,c.timezone_offset_minutes,now)>ts){hold='invalid_comment_relation';break}
   }
   if(hold){reason(hold,post.wr_id,children.length);report.held.posts++;report.held.comments+=children.length;continue}
   const pinned=c.notice_mode==='preserve'&&notices.has(post.wr_id);
   if(reviewedAttachment)report.reviewed_attachment_posts.push(external(post.wr_id));
   if(rich?.requirements?.length)report.reviewed_inline_posts.push({post_id:external(post.wr_id),count:rich.requirements.length,bytes:rich.requirements.reduce((n,r)=>n+r.bytes,0)});
   if(rich?.changes?.length)report.presentation_normalizations.push({post_id:external(post.wr_id),changes:rich.changes});
   legacy.posts.push({id:external(post.wr_id),board_id:b.table,author:post.mb_id,title:post.wr_subject,body:rich?rich.text:post.wr_content,created_at:created,updated_at:created,visibility,format:rich?'html':'text',attachment_count:0,pinned,...(rich?{body_html:rich.html}:{})});
   if(rich)richPosts++;
   if(pinned)pinnedPosts++;
   authors.add(post.mb_id);summary.included_posts++;
   for(const r of children){
    legacy.comments.push({id:external(r.wr_id),post_id:external(post.wr_id),author:r.mb_id,body:r.wr_content,created_at:sourceTime(r.wr_datetime,c.timezone_offset_minutes,now),parent_id:r.wr_comment_reply?external(positions.get(r.wr_comment+':'+r.wr_comment_reply.slice(0,-1)).wr_id):null,visibility,format:'text'});
    authors.add(r.mb_id);summary.included_comments++;
   }
  }
  if(summary.included_posts)legacy.boards.push({id:b.table,slug:b.slug,name:b.name??info.bo_subject,visibility});
  else {report.held.boards++;if(!posts.length)reason('empty_board',null,0)}
  report.boards.push(summary);
 }
 const ordered=[...authors].sort();
 const mapping={format:'cloudboard-author-map-v1',source:c.source,authors:ordered.map(source_id=>({source_id,user_id:null}))};
 report.included={boards:legacy.boards.length,posts:legacy.posts.length,comments:legacy.comments.length,authors:ordered.length};
 if(legacy.boards.some(b=>b.visibility==='member-only'))legacy.format='cloudboard-private-reviewed-v1';
 else if(pinnedPosts)legacy.format='cloudboard-public-notices-v1';
 else if(richPosts)legacy.format='cloudboard-public-rich-v1';
 if(c.html_mode==='safe')report.rich_posts=richPosts;
 if(c.notice_mode==='preserve')report.pinned_posts=pinnedPosts;
 report.complete=report.held.boards===0&&report.held.posts===0&&report.held.comments===0;
 report.exportable=legacy.posts.length>0&&legacy.posts.length<=5000&&legacy.comments.length<=15000&&ordered.length<=5000&&Buffer.byteLength(JSON.stringify(legacy))<MAX_JSON;
 if(report.exportable){
  // Synthetic IDs validate only the format. Never output an invented author mapping.
  normalizeImport(legacy,{...mapping,authors:ordered.map((source_id,i)=>({source_id,user_id:i+1}))},now,{deepComments:reviewed?.deepComments===true,memberBoards:reviewed?.memberBoards===true});
 }
 return {legacy,mapping,report};
}
export function readText(path,limit){
 const st=statSync(path);check(st.isFile()&&st.size>0&&st.size<=limit,'input_size');
 const bytes=readFileSync(path);check(bytes.length<=limit,'input_size');
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{throw Error('invalid_utf8')}
}
export function runConverter({dump,config,output,confirm}){
 const raw=readText(dump,MAX_DUMP);
 let settings;try{settings=JSON.parse(readText(config,65536))}catch{throw Error('invalid_config_json')}
 const result=convertGnuboard5(raw,settings);
 if(!output)return {...result.report,output_written:false};
 check(confirm==='reviewed-public'||confirm==='reviewed-public-subset','conversion_confirmation_required');
 check(result.report.exportable,'conversion_not_exportable');
 check(result.report.complete||confirm==='reviewed-public-subset','held_records_require_review');
 const dir=resolve(output);check(!existsSync(dir),'output_must_be_new_directory');
 mkdirSync(dir,{mode:0o700});
 const written=[];
 try{
  for(const [name,value] of [['legacy.json',result.legacy],['author-map.json',result.mapping],['report.json',result.report]]){
   const data=JSON.stringify(value)+'\n';check(Buffer.byteLength(data)<=MAX_JSON,'output_size');
   const file=join(dir,name),fd=openSync(file,'wx',0o600);written.push(file);
   try{writeFileSync(fd,data)}finally{closeSync(fd)}
  }
 }catch(err){for(const file of written)rmSync(file,{force:true});try{rmdirSync(dir)}catch{}throw err}
 return {...result.report,output_written:true};
}
function args(argv){
 const flags=new Map();
 for(const arg of argv){
  const pos=arg.indexOf('=');check(pos>2,'invalid_argument');
  const k=arg.slice(0,pos),v=arg.slice(pos+1);
  check(['--dump','--config','--prefix','--output','--confirm'].includes(k)&&v&&!flags.has(k),'invalid_argument');flags.set(k,v);
 }
 check(flags.has('--dump')&&flags.has('--config')!==flags.has('--prefix')&&flags.has('--output')===flags.has('--confirm')&&(!flags.has('--prefix')||!flags.has('--output')),'missing_argument');
 return Object.fromEntries([...flags].map(([k,v])=>[k.slice(2),v]));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.argv.length===3&&process.argv[2]==='--help')console.log('Catalog: pnpm convert:gnuboard5 --dump=gnuboard.sql --prefix=g5_\nScan: pnpm convert:gnuboard5 --dump=gnuboard.sql --config=conversion.json\nExport: add --output=NEW_LOCAL_DIR --confirm=reviewed-public (or reviewed-public-subset after reviewing held records)\nSee docs/gnuboard5-converter.md. No SQL execution or remote operations.');
  else{const a=args(process.argv.slice(2));console.log(JSON.stringify(a.prefix?discoverGnuboard5(readText(a.dump,MAX_DUMP),a.prefix):runConverter(a)))}
 }catch(err){
  const msg=String(err.message||'');console.error('Gnuboard5 conversion refused: '+(/^[a-z_]{3,100}$/.test(msg)?msg:'validation_or_io_failure'));process.exitCode=1;
 }
}
