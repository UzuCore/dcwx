// Explicit opt-in, idempotent source photo migration. Dry-run is read-only.
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {decodePhoto} from '../src/profile-photo.ts';
const config='wrangler.preview.jsonc',source='dcwx-org-selected',apply=process.argv.includes('--apply');
if(process.argv.slice(2).some(x=>x!=='--apply'))throw Error('Usage: node --experimental-strip-types scripts/restore-legacy-photos.mjs [--apply]');
const wrangler=resolve('node_modules/wrangler/bin/wrangler.js');
function run(exe,args,input){
 const r=spawnSync(exe,args,{encoding:'utf8',input,maxBuffer:64*1024*1024,timeout:120000,windowsHide:true});
 if(r.status!==0||r.error)throw Error('Photo migration subprocess failed: '+(r.error?.code||r.status));
 return r.stdout;
}
function d1(args){const result=JSON.parse(run(process.execPath,[wrangler,'d1','execute','cloudboard-db','--remote','--config',config,'--json',...args]));if(!Array.isArray(result)||result.some(r=>!r.success))throw Error('D1 operation failed');return result.flatMap(r=>r.results||[]);}
const roster=d1(['--command',"SELECT m.user_id,m.source_id FROM legacy_archived_members m JOIN legacy_member_recovery_keys k ON k.source=m.source AND k.source_id=m.source_id JOIN legacy_live_releases r ON r.source=m.source WHERE m.source='"+source+"' AND k.state='ready' ORDER BY m.user_id"]);
if(roster.length===0||roster.length>5000)throw Error('No verified released member roster');
const py=run('wsl.exe',['-d','Ubuntu','--','wslpath','-a',resolve('scripts/restore-legacy-photos.py').replaceAll('\\','/')]).trim();
const result=JSON.parse(run('wsl.exe',['-d','Ubuntu','--','python3',py],JSON.stringify(roster)));
const allowed=new Set(roster.map(x=>x.user_id)),seen=new Set();
for(const row of result.rows){
 if(!allowed.has(row.user_id)||seen.has(row.user_id))throw Error('Unmatched photo');
 seen.add(row.user_id);
 for(const item of [row.full,row.icon].filter(Boolean)){const data=decodePhoto(item.data);if(!data||data.length!==item.bytes)throw Error('Invalid derivative');}
}
console.log(JSON.stringify({...result.counts,mode:apply?'apply':'dry-run'}));
if(!apply)process.exit(0);
const root=mkdtempSync(join(tmpdir(),'cb-photo-import-'));
try{
 // Small D1 batches; immutable source evidence and existing photos preserved.
 // Each batch is independently idempotent and only targets exact mapped rows.
 const existing=new Set(d1(['--command','SELECT user_id FROM legacy_profile_photos']).map(r=>r.user_id));
 const pending=result.rows.filter(r=>!existing.has(r.user_id));
 for(let i=0;i<pending.length;i+=50){
  const sql=pending.slice(i,i+50).map(r=>"INSERT INTO legacy_profile_photos(user_id,data_base64,bytes,icon_base64,icon_bytes) SELECT "+r.user_id+",'"+r.full.data+"',"+r.full.bytes+","+(r.icon?"'"+r.icon.data+"',"+r.icon.bytes:"NULL,NULL")+" WHERE EXISTS(SELECT 1 FROM legacy_archived_members m JOIN legacy_member_recovery_keys k ON k.source=m.source AND k.source_id=m.source_id JOIN legacy_live_releases l ON l.source=m.source WHERE m.user_id="+r.user_id+" AND m.source='"+source+"' AND k.state='ready') ON CONFLICT(user_id) DO NOTHING;").join('\n');
  const file=join(root,'batch.sql');writeFileSync(file,sql,'utf8');
  // Wrangler file uploads print transfer progress even with --json.
  run(process.execPath,[wrangler,'d1','execute','cloudboard-db','--remote','--config',config,'--file',file,'--yes']);
 }
 const restored=new Set(d1(['--command','SELECT user_id FROM legacy_profile_photos']).map(r=>r.user_id));
 if(result.rows.some(r=>!restored.has(r.user_id)))throw Error('Incomplete legacy photo restoration');
 const counts=d1(['--command',"SELECT (SELECT COUNT(*) FROM legacy_profile_photos) AS archived_photos,(SELECT COUNT(*) FROM public_author_photos WHERE kind=2) AS visible_historical_icons,(SELECT COUNT(*) FROM profile_photos) AS active_photos,(SELECT photo_count FROM profile_photo_quota WHERE id=1) AS quota,(SELECT COUNT(*) FROM legacy_profile_photos p JOIN legacy_archived_members m ON m.user_id=p.user_id JOIN legacy_content_claims c ON c.source=m.source AND c.source_id=m.source_id) AS claimed_photos"]);
 if(counts.length!==1||counts[0].quota!==counts[0].active_photos)throw Error('Photo quota mismatch');
 console.log(JSON.stringify(counts[0]));
}finally{rmSync(root,{recursive:true,force:true});}
