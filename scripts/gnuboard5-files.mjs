// Local attachment inventory for a Gnuboard5 backup. No file copies, DB writes,
// remote storage calls, executable files, or permission changes.
import {openSync,closeSync,lstatSync,fstatSync,readSync,realpathSync,constants,writeFileSync,unlinkSync} from 'node:fs';
import {isAbsolute,resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {readMysqlDump} from './gnuboard5-sql.mjs';
import {configCheck,boardReason,boardCols,groupCols,readText} from './gnuboard5-convert.mjs';
import {MAX_FILE_BYTES,safeFileName} from '../src/storage.ts';

const MAX_FILES=20000,MAX_TOTAL_BYTES=512*1024*1024,MAX_DUMP=64*1024*1024,MAX_REPORT=16*1024*1024;
const check=(ok,code)=>{if(!ok)throw Error(code)};
const int=v=>typeof v==='string'&&/^(?:0|[1-9]\d{0,9})$/.test(v)&&Number(v)<=2147483647?Number(v):null;
const unique=(rows,k)=>{const result=new Map();for(const row of rows){check(!result.has(row[k]),'duplicate_source_row');result.set(row[k],row)}return result};
const publicOption=v=>['','mail','html1','html2','html1,mail','html2,mail','mail,html1','mail,html2'].includes(v);
const optional=['bf_fileurl','bf_thumburl','bf_storage'];
const fileColumns=['bo_table','wr_id','bf_no','bf_source','bf_file','bf_filesize'];
const writeColumns=['wr_id','wr_parent','wr_is_comment','wr_option','wr_file'];
const remoteValue=v=>v!==undefined&&v!=='';
const reserved=/^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i;
export function safeSegment(value){
 return typeof value==='string'&&value.length>=1&&value.length<=240&&value===value.trim()&&!/[<>:"/\\|?*\u0000-\u001f\u007f]/.test(value)&&!/^[.]|[. ]$/.test(value)&&!reserved.test(value)&&!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value);
}
function canonicalPath(value){return process.platform==='win32'?value.toLowerCase():value}
function samePath(a,b){return canonicalPath(a)===canonicalPath(b)}
function rootPath(path){
 check(typeof path==='string'&&isAbsolute(path)&&!/^[/\\]{2}/.test(path),'files_root_must_be_local_absolute');
 const base=resolve(path),st=lstatSync(base);
 check(st.isDirectory()&&!st.isSymbolicLink(),'files_root_not_directory');
 const real=realpathSync.native(base);
 check(!/^[/\\]{2}/.test(real)&&samePath(real,base),'files_root_not_canonical');
 return real;
}
function errorStatus(err){
 return err?.code==='ENOENT'||err?.code==='ENOTDIR'?'missing_file':'file_io_error';
}
function localFile(root,board,file,expected,buffer){
 const dir=join(root,board),path=join(dir,file);
 let fd;
 try{
  const d=lstatSync(dir);
  if(!d.isDirectory()||d.isSymbolicLink()||!samePath(realpathSync.native(dir),dir))return {status:'unsafe_path'};
  const st=lstatSync(path);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||!samePath(realpathSync.native(path),path))return {status:'unsafe_path'};
  if(st.size!==expected)return {status:'size_mismatch',actual_bytes:st.size};
  // O_NOFOLLOW is unavailable on some Windows builds; canonical path,
  // link checks and opened-file identity are also verified.
  fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  const initial=fstatSync(fd);
  if(!initial.isFile()||initial.nlink!==1||initial.dev!==st.dev||initial.ino!==st.ino||initial.size!==expected)return {status:'file_changed'};
  const hash=createHash('sha256');let read=0;
  while(read<expected){
   const n=readSync(fd,buffer,0,Math.min(buffer.length,expected-read),null);
   if(!n)return {status:'file_changed'};
   hash.update(buffer.subarray(0,n));read+=n;
  }
  if(readSync(fd,buffer,0,1,null)!==0)return {status:'file_changed'};
  const after=fstatSync(fd),current=lstatSync(path);
  if(after.size!==expected||after.nlink!==1||after.mtimeMs!==initial.mtimeMs||after.ctimeMs!==initial.ctimeMs||current.dev!==initial.dev||current.ino!==initial.ino||current.nlink!==1||current.isSymbolicLink()||!samePath(realpathSync.native(path),path))return {status:'file_changed'};
  return {status:'verified_local',sha256:hash.digest('hex'),actual_bytes:read};
 }catch(err){return {status:errorStatus(err)}}finally{if(fd!==undefined)closeSync(fd)}
}
export function inventoryGnuboard5(dump,config,filesRoot){
 const c=configCheck(config),p=c.prefix,chosen=new Set(c.boards.map(b=>b.table));
 const selection=new Map([[p+'board',[...boardCols,'bo_download_level','bo_download_point']],[p+'group',groupCols],[p+'board_file',{required:fileColumns,optional}],...c.boards.map(b=>[p+'write_'+b.table,writeColumns])]);
 const {tables,schemas}=readMysqlDump(dump,selection),boards=unique(tables.get(p+'board'),'bo_table'),groups=unique(tables.get(p+'group'),'gr_id'),byBoard=new Map(),slots=new Set(),paths=new Map();
 // The complete table definition proves whether old releases lack storage
 // fields. Insert-only exports cannot prove that omitted storage fields are empty.
 const fileSchema=schemas.get(p+'board_file');
 check(!!fileSchema,'attachment_table_definition_required');
 for(const row of tables.get(p+'board_file')){
  if(!chosen.has(row.bo_table))continue;
  const post=int(row.wr_id),slot=int(row.bf_no);
  check(post>0&&slot!==null,'invalid_attachment_reference');
  const key=row.bo_table+':'+post+':'+slot;
  check(!slots.has(key),'duplicate_attachment_slot');slots.add(key);
  check(slots.size<=MAX_FILES,'attachment_inventory_limit');
  if(!byBoard.has(row.bo_table))byBoard.set(row.bo_table,[]);
  byBoard.get(row.bo_table).push(row);
  if(safeSegment(row.bf_file)){
   const storage=canonicalPath(row.bo_table+'/'+row.bf_file);
   paths.set(storage,(paths.get(storage)||0)+1);
  }
 }
 const root=filesRoot===undefined?null:rootPath(filesRoot),buffer=Buffer.allocUnsafe(65536);
 const report={format:'cloudboard-gnuboard5-attachment-inventory-v1',source:c.source,decoded_utf8_sha256:createHash('sha256').update(dump).digest('hex'),local_files_checked:root!==null,files:[],status_counts:{},empty_slots:0,declared_bytes:0,verified_bytes:0,hash_budget_bytes:MAX_TOTAL_BYTES,post_count_mismatches:[],complete:false};
 let attemptedBytes=0;
 const add=r=>{report.files.push(r);report.status_counts[r.status]=(report.status_counts[r.status]||0)+1};
 for(const cfg of c.boards){
  const board=boards.get(cfg.table);check(board,'missing_board_metadata');
  const rows=tables.get(p+'write_'+cfg.table),indexed=unique(rows,'wr_id'),restricted=new Set(),postCounts=new Map(),posts=[];
  let comments=0;
  for(const row of rows){
   check(int(row.wr_id)>0&&int(row.wr_parent)>0&&['0','1'].includes(row.wr_is_comment)&&int(row.wr_file)!==null,'invalid_write_row');
   if(row.wr_is_comment==='0'){check(row.wr_parent===row.wr_id,'invalid_post_parent');posts.push(row)}
   else {check(indexed.get(row.wr_parent)?.wr_is_comment==='0','orphan_comment');comments++}
   if(!publicOption(row.wr_option))restricted.add(row.wr_parent);
  }
  check(int(board.bo_count_write)===posts.length&&int(board.bo_count_comment)===comments,'source_board_count_mismatch');
  const policy=boardReason(board,groups.get(board.gr_id))||(!['0','1'].includes(board.bo_download_level)||board.bo_download_point!=='0'?'restricted_download':null);
  for(const row of byBoard.get(cfg.table)||[]){
   const post=indexed.get(row.wr_id);check(!!post,'orphan_file');
   // Empty historical placeholders are not file payloads.
   if(row.bf_file===''&&row.bf_source===''&&row.bf_filesize==='0'&&!optional.some(k=>remoteValue(row[k]))){report.empty_slots++;continue}
   postCounts.set(row.wr_id,(postCounts.get(row.wr_id)||0)+1);
  }
  const mismatches=new Set();
  for(const post of rows)if(int(post.wr_file)!==(postCounts.get(post.wr_id)||0)){
   mismatches.add(post.wr_id);
   report.post_count_mismatches.push({board:cfg.table,post_id:post.wr_id,declared:int(post.wr_file),observed:postCounts.get(post.wr_id)||0});
  }
  for(const row of byBoard.get(cfg.table)||[]){
   if(row.bf_file===''&&row.bf_source===''&&row.bf_filesize==='0'&&!optional.some(k=>remoteValue(row[k])))continue;
   const post=indexed.get(row.wr_id),bytes=int(row.bf_filesize);
   const item={board:cfg.table,post_id:row.wr_id,slot:int(row.bf_no),declared_bytes:bytes};
   if(bytes!==null)report.declared_bytes+=bytes;
   let status=policy?'held_'+policy:restricted.has(post.wr_parent)?'held_restricted_thread':post.wr_is_comment!=='0'?'held_comment_file':null;
   if(!status&&mismatches.has(row.wr_id))status='file_count_mismatch';
   if(!status&&(postCounts.get(row.wr_id)||0)>10)status='post_file_limit';
   if(!status&&optional.some(k=>remoteValue(row[k])))status='external_storage_unsupported';
   if(!status&&(!safeSegment(cfg.table)||!safeSegment(row.bf_file)))status='unsafe_path';
   if(!status&&paths.get(canonicalPath(cfg.table+'/'+row.bf_file))!==1)status='storage_path_collision';
   if(!status&&(bytes===null||bytes<1||bytes>MAX_FILE_BYTES))status='file_size_limit';
   if(!status&&(typeof row.bf_source!=='string'||!row.bf_source.trim()||row.bf_source.length>255||/[\u0000-\u001f\u007f]/.test(row.bf_source)))status='invalid_display_name';
   if(status){add({...item,status});continue}
   item.relative_path=cfg.table+'/'+row.bf_file;item.target_name=safeFileName(row.bf_source);
   if(!root){add({...item,status:'metadata_only'});continue}
   if(attemptedBytes+bytes>MAX_TOTAL_BYTES){add({...item,status:'hash_budget_exceeded'});continue}
   attemptedBytes+=bytes;
   const verified=localFile(root,cfg.table,row.bf_file,bytes,buffer);
   if(verified.status==='verified_local')report.verified_bytes+=verified.actual_bytes;
   add({...item,...verified});
  }
 }
 report.complete=root!==null&&report.files.every(f=>f.status==='verified_local')&&report.post_count_mismatches.length===0;
 check(Buffer.byteLength(JSON.stringify(report))<MAX_REPORT,'attachment_report_limit');
 return report;
}
export function runInventory({dump,config,filesRoot,output}){
 let c;try{c=JSON.parse(readText(config,65536))}catch{throw Error('invalid_config_json')}
 const report=inventoryGnuboard5(readText(dump,MAX_DUMP),c,filesRoot);
 if(output!==undefined){
  const path=resolve(output);check(path.toLowerCase().endsWith('.json'),'report_must_be_json');
  const fd=openSync(path,'wx',0o600);
  try{try{writeFileSync(fd,JSON.stringify(report)+'\n')}finally{closeSync(fd)}}catch(err){unlinkSync(path);throw err}
 }
 return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.argv.length===3&&process.argv[2]==='--help')console.log('pnpm inventory:gnuboard5 --dump=gnuboard.sql --config=conversion.json [--files-root=ABSOLUTE_LOCAL_DATA_FILE_DIR] [--output=NEW_REPORT.json]\nInventory only: no file copies or cloud writes.');
  else{
   const flags=new Map();
   for(const a of process.argv.slice(2)){const pos=a.indexOf('=');check(pos>2,'invalid_argument');const k=a.slice(0,pos),v=a.slice(pos+1);check(['--dump','--config','--files-root','--output'].includes(k)&&v&&!flags.has(k),'invalid_argument');flags.set(k,v)}
   check(flags.has('--dump')&&flags.has('--config'),'missing_argument');
   console.log(JSON.stringify(runInventory({dump:flags.get('--dump'),config:flags.get('--config'),filesRoot:flags.get('--files-root'),output:flags.get('--output')})));
  }
 }catch(err){const msg=String(err.message||'');console.error('Gnuboard5 inventory refused: '+(/^[a-z_]{3,100}$/.test(msg)?msg:'validation_or_io_failure'));process.exitCode=1}
}
