// Operator-only transfer using existing Wrangler authorization. No credential
// extraction, public bucket change, or automatic overwrites/deletes.
import {DatabaseSync} from 'node:sqlite';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,createReadStream,lstatSync,writeFileSync,appendFileSync,existsSync,unlinkSync,statSync,mkdirSync} from 'node:fs';
import {join,resolve,isAbsolute} from 'node:path';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
const check=(ok,e)=>{if(!ok)throw Error(e)};
const hash=b=>createHash('sha256').update(b).digest('hex');
const shaFile=async p=>{const h=createHash('sha256');for await(const b of createReadStream(p))h.update(b);return h.digest('hex')};
const [root,archive,archiveSha,bundle,imageDir,source,confirm]=process.argv.slice(2);
const config='wrangler.preview.jsonc',cli=resolve('node_modules/wrangler/bin/wrangler.js'),bucket='cloudboard-files';
function wrangler(args,timeout=180000){
 return new Promise((resolvePromise,reject)=>{
  const p=spawn(process.execPath,[cli,...args,'--config',config],{windowsHide:true,env:{...process.env,WRANGLER_SEND_METRICS:'false'},stdio:['ignore','pipe','pipe']});let output='',size=0,timed=false;
  const timer=setTimeout(()=>{timed=true;p.kill()},timeout);
  for(const s of [p.stdout,p.stderr])s.on('data',d=>{size+=d.length;if(size<=65536)output+=d.toString()});
  p.on('error',e=>{clearTimeout(timer);reject(e)});
  p.on('close',code=>{clearTimeout(timer);resolvePromise({ok:code===0&&!timed,output})});
 });
}
async function main(){
 check(['transfer-verified-private-r2','finalize-verified-journal'].includes(confirm)&&[root,archive,bundle,imageDir].every(isAbsolute)&&hash(readFileSync(archive))===archiveSha,'transfer_confirmation');
 const c=JSON.parse(readFileSync(config,'utf8'));check(c.r2_buckets?.length===1&&c.r2_buckets[0].bucket_name===bucket&&c.name==='dcwx','transfer_target');
 const db=new DatabaseSync(archive,{readOnly:true,allowExtension:false});let rows;
 try{
  verifyDatabase(db);check(db.prepare('SELECT 1 FROM legacy_import_batches WHERE source=? AND complete_archive=1').get(source),'transfer_source');
  rows=[...db.prepare("SELECT object_key,sha256,bytes,'application/octet-stream' mime,'file' kind FROM legacy_attachment_intake WHERE source=? AND state='verified'").all(source),...db.prepare("SELECT a.object_key,q.sha256,a.bytes,a.image_mime mime,'image' kind FROM legacy_service_image_bindings l JOIN legacy_service_image_requirements q ON q.source=l.source AND q.source_post=l.source_post AND q.ordinal=l.ordinal JOIN attachments a ON a.id=l.attachment_id WHERE l.source=? AND a.state='active'").all(source),...db.prepare("SELECT object_key,sha256,bytes,'application/octet-stream' mime,'extra' kind FROM legacy_complete_objects WHERE source=?").all(source)];
 }finally{db.close()}
 check(rows.length>0&&rows.length<=2100&&new Set(rows.map(r=>r.object_key)).size===rows.length,'transfer_key_scope');
 for(const r of rows){
  check(/^legacy(?:-image|-complete)?\/[a-f0-9]{64}$/.test(r.object_key)&&/^[a-f0-9]{64}$/.test(r.sha256)&&r.bytes<=268435456&&r.bytes>0,'transfer_row');
  r.path=r.kind==='file'?join(bundle,'attachment-objects',r.object_key.slice(7)+'.blob'):r.kind==='extra'?join(bundle,'archive-objects',r.sha256+'.blob'):join(imageDir,r.sha256+'.blob');
  const s=lstatSync(r.path);check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size===r.bytes&&await shaFile(r.path)===r.sha256,'transfer_local_hash');
 }
 const total=rows.reduce((n,r)=>n+r.bytes,0),{db:before}=restoreTrustedDump(join(root,'live-before.sql'));
 let existing;try{existing=before.prepare('SELECT object_key,bytes FROM attachments').all()}finally{before.close()}
 check(existing.length===1&&rows.every(r=>r.object_key!==existing[0].object_key)&&total+existing[0].bytes<9000000000,'transfer_existing_scope');
 const work=join(root,'downloads');mkdirSync(work,{recursive:true,mode:0o700});
 const journal=join(root,'r2-verified.jsonl'),done=new Map(),resume=existsSync(journal);
 if(existsSync(journal))for(const line of readFileSync(journal,'utf8').split('\n').filter(Boolean)){const r=JSON.parse(line);done.set(r.object_key,r)}
 function seal(reportedCount){
  check(done.size===rows.length&&rows.every(r=>{const j=done.get(r.object_key);return j&&j.sha256===r.sha256&&j.bytes===r.bytes&&j.mime===r.mime}),'transfer_journal_incomplete');
  const receipt={format:'cloudboard-remote-r2-v1',source,archive_sha256:archiveSha,bucket,objects:rows.length,bytes:total,existing_objects:existing.length,verified:rows.length,remote_verified:true,journal_sha256:hash(readFileSync(journal)),reported_bucket_count:reportedCount,bucket_analytics_current:reportedCount===existing.length+rows.length};
  writeFileSync(join(root,'r2-complete.json'),JSON.stringify(receipt)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(receipt));
 }
 if(confirm==='finalize-verified-journal'){
  // R2 bucket info reports delayed analytics, not a strongly consistent list.
  // Recover the completion receipt only from a complete per-key GET/hash journal.
  const info=await wrangler(['r2','bucket','info',bucket]);check(info.ok,'transfer_bucket_info');
  const count=Number(info.output.match(/object_count:\s+(\d+)/)?.[1]);check(Number.isSafeInteger(count)&&count>=existing.length&&count<=existing.length+rows.length,'transfer_bucket_count');
  seal(count);return;
 }
 const initial=await wrangler(['r2','bucket','info',bucket]);check(initial.ok,'transfer_bucket_info');
 const count=Number(initial.output.match(/object_count:\s+(\d+)/)?.[1]);check(Number.isSafeInteger(count)&&count>=existing.length&&count<=existing.length+rows.length,'transfer_bucket_count');
 const originalPath=join(work,'existing.bin');
 if(existsSync(originalPath))unlinkSync(originalPath);
 const prior=await wrangler(['r2','object','get',bucket+'/'+existing[0].object_key,'--remote','--file',originalPath]);
 check(prior.ok&&statSync(originalPath).size===existing[0].bytes,'transfer_existing_object');unlinkSync(originalPath);
 // On a clean destination, its sole object is proven to be the prior file.
 // On resume, GET first; any unexpected existing bytes abort without overwrite.
 check(count===existing.length||existsSync(journal),'transfer_unexpected_objects');
 let next=0,verified=0,failed=null,transferred=0;
 rows.sort((a,b)=>b.bytes-a.bytes);
 async function worker(){
  while(!failed&&next<rows.length){
   const r=rows[next++],path=join(work,r.object_key.replace('/','-')+'.bin');
   try{
    if(existsSync(path))unlinkSync(path);
    const get=()=>wrangler(['r2','object','get',bucket+'/'+r.object_key,'--remote','--file',path]);
    let already=false;
    if(resume||count>existing.length||done.has(r.object_key)){
     const probe=await get();
     if(probe.ok){check(statSync(path).size===r.bytes&&await shaFile(path)===r.sha256,'transfer_remote_collision');already=true}
     else check(/not found|does not exist|404|10007/i.test(probe.output),'transfer_probe_failed');
    }
    if(!already){
     const put=await wrangler(['r2','object','put',bucket+'/'+r.object_key,'--remote','--file',r.path,'--content-type',r.mime,'--storage-class','Standard']);
     check(put.ok,'transfer_put_failed');transferred++;
     const fetched=await get();check(fetched.ok&&statSync(path).size===r.bytes&&await shaFile(path)===r.sha256,'transfer_remote_hash');
    }
    appendFileSync(journal,JSON.stringify({object_key:r.object_key,sha256:r.sha256,bytes:r.bytes,mime:r.mime})+'\n',{mode:0o600});
    done.set(r.object_key,{sha256:r.sha256,bytes:r.bytes,mime:r.mime});
    verified++;if(verified%10===0||verified===rows.length)console.log(JSON.stringify({verified,total:rows.length,transferred}));
   }catch(e){failed=e;console.error(JSON.stringify({failed:e.message,kind:r.kind,bytes:r.bytes,verified}))}
   finally{if(existsSync(path))unlinkSync(path)}
  }
 }
 await Promise.all(Array.from({length:8},worker));if(failed)throw failed;
 const end=await wrangler(['r2','bucket','info',bucket]);check(end.ok,'transfer_bucket_info');
 const countAfter=Number(end.output.match(/object_count:\s+(\d+)/)?.[1]);check(Number.isSafeInteger(countAfter)&&countAfter>=existing.length&&countAfter<=existing.length+rows.length,'transfer_final_count');
 seal(countAfter);
}
main().catch(e=>{console.error('Remote R2 transfer refused: '+e.message);process.exitCode=1});
