// Operator-only read-only production snapshot verification. No remote writes
// and no output of member identifiers, content, keys or secrets.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs';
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
 console.log(JSON.stringify({verified:true,remoteWrites:0,sqlBytes:restored.bytes,dbBytes:info.database_size,counts:restored.counts,records,missingRecordTargets:orphans,media,capacity,excludedSlugMatches:excluded,foreignKeys:0,integrity:'ok'},null,2));
}finally{db?.close();rmSync(scratch,{recursive:true,force:true})}
