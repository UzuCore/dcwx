// Operator-only read-only production snapshot verification. No remote writes
// and no output of member identifiers, content, keys or secrets.
import assert from 'node:assert/strict';
import {spawnSync,spawn} from 'node:child_process';
import {readFileSync,mkdirSync,mkdtempSync,rmSync,createReadStream,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {restoreTrustedDump,MAX_DUMP_BYTES} from './backup-verify.mjs';
import {checkCurrentSchema} from './legacy-import.mjs';

if(process.platform!=='win32'||!process.env.LOCALAPPDATA||process.argv[2]!=='--remote-preview-read-only')throw Error('Explicit Windows read-only audit flag required');
const config='wrangler.preview.jsonc',target=JSON.parse(readFileSync(config,'utf8')),binding=target.d1_databases?.[0];
assert.ok(target.name==='dcwx'&&target.vars?.DEVELOPMENT_PREVIEW==='1'&&target.d1_databases.length===1&&binding.binding==='DB'&&binding.database_name==='cloudboard-db'&&binding.database_id==='b8fecdd3-a452-4b4f-93c3-659436308711','Wrong audit target');
const cli=resolve('node_modules/wrangler/bin/wrangler.js');
function wrangler(args){
 const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:1024*1024});
 if(r.status!==0)throw Error('Read-only D1 audit command failed; inspect local CLI diagnostics privately');
 return r.stdout;
}
const info=JSON.parse(wrangler(['d1','info',binding.database_name,'--config',config,'--json']));
assert.equal(info.uuid,binding.database_id);
assert.ok(Number.isFinite(info.database_size)&&info.database_size<=MAX_DUMP_BYTES,'Database exceeds verifier limit');
const root=join(process.env.LOCALAPPDATA,'CloudBoard','backups');
mkdirSync(root,{recursive:true});
const scratch=mkdtempSync(join(root,'audit-stage-')),dump=join(scratch,'review.sql');
let db;
try{
 wrangler(['d1','export',binding.database_name,'--remote','--config',config,'--output',dump,'--skip-confirmation']);
 const restored=restoreTrustedDump(dump);db=restored.db;
 checkCurrentSchema(db);
 const scalar=sql=>db.prepare(sql).get().n;
 const records=db.prepare("SELECT kind,COUNT(*) AS n FROM legacy_complete_records GROUP BY kind ORDER BY kind").all();
 const orphans=scalar("SELECT COUNT(*) n FROM legacy_complete_records r LEFT JOIN posts p ON p.id=r.post_id LEFT JOIN comments c ON r.kind='comment' AND c.id=r.target_id WHERE p.id IS NULL OR (r.kind='post' AND r.target_id<>r.post_id) OR (r.kind='comment' AND (c.id IS NULL OR c.post_id<>r.post_id))");
 assert.equal(orphans,0,'Legacy record ownership/target mismatch');
 const media=db.prepare("SELECT kind,status,COUNT(*) n,SUM(CASE WHEN object_key IS NOT NULL THEN 1 ELSE 0 END) AS available FROM legacy_complete_media GROUP BY kind,status ORDER BY kind,status").all();
 const capacity=db.prepare('SELECT used_bytes,max_bytes,warning_bytes FROM storage_quota WHERE id=1').get();
 const excluded=scalar("SELECT COUNT(*) n FROM boards WHERE slug IN('rom','roms','onlineplay','translation-review')");
 let objectAudit=null;
 const fullAudit=process.argv.includes('--all-r2');
 if(fullAudit||process.argv.includes('--sample-r2')){
  assert.equal(target.r2_buckets?.length,1);
  assert.equal(target.r2_buckets[0].bucket_name,'cloudboard-files');
  const inventory=db.prepare("SELECT object_key,sha256,bytes,'file' kind FROM legacy_attachment_intake WHERE state='verified' UNION ALL SELECT a.object_key,q.sha256,a.bytes,'image' kind FROM legacy_service_image_bindings l JOIN legacy_service_image_requirements q ON q.source=l.source AND q.source_post=l.source_post AND q.ordinal=l.ordinal JOIN attachments a ON a.id=l.attachment_id WHERE a.state='active' UNION ALL SELECT object_key,sha256,bytes,'extra' kind FROM legacy_complete_objects").all();
  const unique=new Map();
  for(const r of inventory){
   assert.ok(/^legacy(?:-image|-complete)?\/[a-f0-9]{64}$/.test(r.object_key)&&/^[a-f0-9]{64}$/.test(r.sha256)&&r.bytes>0&&r.bytes<=268435456);
   if(unique.has(r.object_key)){const prior=unique.get(r.object_key);assert.equal(prior.sha256,r.sha256);assert.equal(prior.bytes,r.bytes)}
   unique.set(r.object_key,r);
  }
  // Stratified sample: smallest, quartiles, and largest bounded objects.
  // Cap total download at 64 MiB, no upload/delete, no logged object names.
  const selected=[],seen=new Set();let selectedBytes=0;
  for(const kind of ['file','image','extra']){
   const rows=[...unique.values()].filter(r=>r.kind===kind&&r.bytes<=16*1024*1024).sort((a,b)=>a.bytes-b.bytes||a.object_key.localeCompare(b.object_key));
   for(const p of [0,.33,.66,1]){
    if(!rows.length)continue;
    const r=rows[Math.floor(p*(rows.length-1))];
    if(seen.has(r.object_key)||selectedBytes+r.bytes>64*1024*1024)continue;
    selected.push(r);seen.add(r.object_key);selectedBytes+=r.bytes;
   }
  }
  if(fullAudit){
   // Include active ordinary uploads that lack a historical digest. Their
   // existence/length is checked separately; do not imply hash verification.
   for(const r of db.prepare("SELECT object_key,bytes FROM attachments WHERE state='active' UNION ALL SELECT object_key,bytes FROM compose_uploads WHERE state='ready'").all()){
    if(unique.has(r.object_key)){assert.equal(unique.get(r.object_key).bytes,r.bytes);continue}
    assert.match(r.object_key,/^files\/[a-f0-9]{64}$/);assert.ok(r.bytes>0&&r.bytes<=20000000);
    unique.set(r.object_key,{...r,sha256:null,kind:'ordinary'});
   }
   selected.splice(0,selected.length,...unique.values());
   selected.sort((a,b)=>b.bytes-a.bytes);
   selectedBytes=selected.reduce((n,r)=>n+r.bytes,0);
   assert.ok(selected.length<=2100&&selectedBytes<=capacity.max_bytes&&selectedBytes<=9000000000,'Audit exceeds known storage bounds');
  }
  assert.ok(selected.length>=3,'Insufficient audit selection');
  let verified=0,hashVerified=0,bytes=0,next=0,failed=null;
  const download=(key,file)=>new Promise((ok,no)=>{
   const child=spawn(process.execPath,[cli,'r2','object','get','cloudboard-files/'+key,'--remote','--config',config,'--file',file],{windowsHide:true,env:{...process.env,WRANGLER_SEND_METRICS:'false'},stdio:'ignore'});
   let expired=false;const timer=setTimeout(()=>{expired=true;child.kill()},120000);
   child.once('error',e=>{clearTimeout(timer);no(Error('Read-only R2 command failed'))});
   child.once('close',code=>{clearTimeout(timer);code===0&&!expired?ok():no(Error('Read-only R2 download failed'))});
  });
  console.log(JSON.stringify({auditStarted:true,objects:selected.length,bytes:selectedBytes,workers:fullAudit?6:1}));
  async function worker(){
   while(!failed&&next<selected.length){
    const i=next++,r=selected[i],file=join(scratch,'object-'+i+'.bin');
    try{
     await download(r.object_key,file);
     assert.equal(statSync(file).size,r.bytes,'Remote object length differs');
     if(r.sha256){const h=createHash('sha256');for await(const chunk of createReadStream(file))h.update(chunk);assert.equal(h.digest('hex'),r.sha256,'Remote object digest differs');hashVerified++}
     verified++;bytes+=r.bytes;
     if(verified%25===0||verified===selected.length)console.log(JSON.stringify({verified,total:selected.length,hashVerified,bytes}));
    }catch(e){failed=e}
    finally{rmSync(file,{force:true})}
   }
  }
  await Promise.all(Array.from({length:fullAudit?6:1},worker));
  if(failed){console.log(JSON.stringify({verified,hashVerified,bytes,expected:selected.length,failed:true}));throw failed}
  objectAudit={inventory:unique.size,verified,hashVerified,lengthOnly:verified-hashVerified,bytes,sampleOnly:!fullAudit,remoteWrites:0};
 }
 console.log(JSON.stringify({verified:true,remoteWrites:0,sqlBytes:restored.bytes,dbBytes:info.database_size,counts:restored.counts,records,missingRecordTargets:orphans,media,capacity,excludedSlugMatches:excluded,foreignKeys:0,integrity:'ok',objectAudit},null,2));
}finally{db?.close();rmSync(scratch,{recursive:true,force:true})}
