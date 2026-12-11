// Operator-only D1 export. Windows DPAPI protects the file for this user/PC.
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,statSync,writeFileSync,readdirSync,rmSync,renameSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {verifyDump,MAX_DUMP_BYTES} from './backup-verify.mjs';
const [mode,...flags]=process.argv.slice(2);
if(!['create','verify','checkpoint'].includes(mode))throw Error('Usage: backup.mjs create --remote-preview | verify | checkpoint --remote-preview');
if(process.platform!=='win32'||!process.env.LOCALAPPDATA)throw Error('Windows operator PC is required for DPAPI backups');
const root=join(process.env.LOCALAPPDATA,'CloudBoard','backups'),cli=resolve('node_modules/wrangler/bin/wrangler.js');
const configPath='wrangler.preview.jsonc',name='cloudboard-db';
function wrangler(args){
 const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:1024*1024});
 if(r.status!==0)throw Error('Wrangler operation failed; inspect private CLI diagnostics separately');
 return r.stdout;
}
function remoteConfig(){
 if(!flags.includes('--remote-preview'))throw Error('Explicit --remote-preview is required');
 const c=JSON.parse(readFileSync(configPath,'utf8')),b=c.d1_databases;
 if(c.name!=='dcwx'||c.vars?.DEVELOPMENT_PREVIEW!=='1'||b?.length!==1||b[0].binding!=='DB'||b[0].database_name!==name||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(b[0].database_id)||b[0].database_id.startsWith('00000000-'))throw Error('Unexpected backup target');
 return b[0].database_id;
}
function checkpoint(){
 const data=JSON.parse(wrangler(['d1','time-travel','info',name,'--config',configPath,'--json']));
 if(!/^[a-f0-9-]{40,100}$/i.test(data.bookmark||''))throw Error('Invalid Time Travel response');
 return data.bookmark;
}
function dpapi(from,to,encrypt){
 const verb=encrypt?'Protect':'Unprotect';
 const code="$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $src=[IO.File]::ReadAllBytes($env:CB_BACKUP_INPUT); $dst=[Security.Cryptography.ProtectedData]::"+verb+"($src,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [IO.File]::WriteAllBytes($env:CB_BACKUP_OUTPUT,$dst)";
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',code],{encoding:'utf8',windowsHide:true,timeout:60000,env:{...process.env,CB_BACKUP_INPUT:from,CB_BACKUP_OUTPUT:to}});
 if(r.status!==0)throw Error('DPAPI operation failed');
}
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
mkdirSync(root,{recursive:true});
if(mode==='checkpoint'){
 remoteConfig();const data={created_at:new Date().toISOString(),bookmark:checkpoint()};
 const output=join(root,'checkpoint-'+Date.now()+'-'+randomUUID()+'.json');writeFileSync(output,JSON.stringify(data,null,2)+'\n',{flag:'wx'});console.log('D1 Time Travel checkpoint saved privately.');
}else{
 const stage=mkdtempSync(join(root,'stage-'));
 try{
  const sql=join(stage,'database.sql');
  if(mode==='create'){
   const id=remoteConfig(),info=JSON.parse(wrangler(['d1','info',name,'--config',configPath,'--json']));
   if(info.uuid!==id||!Number.isFinite(info.database_size)||info.database_size>MAX_DUMP_BYTES)throw Error('Database identity/size gate failed; use the official large export process');
   const bookmark=checkpoint();
   wrangler(['d1','export',name,'--remote','--config',configPath,'--output',sql,'--skip-confirmation']);
   const verified=verifyDump(sql),hash=digest(sql),stamp=Math.floor(Date.now()/1000);
   const encrypted=join(stage,'database.dpapi'),roundtrip=join(stage,'roundtrip.sql');
   dpapi(sql,encrypted,true);dpapi(encrypted,roundtrip,false);
   if(digest(roundtrip)!==hash)throw Error('Encrypted backup roundtrip mismatch');
   const second=verifyDump(roundtrip);if(JSON.stringify(second)!==JSON.stringify(verified))throw Error('Restore verification mismatch');
   const key='backup-'+stamp+'-'+randomUUID(),output=join(root,key+'.dpapi');
   renameSync(encrypted,output);
   writeFileSync(join(root,key+'.json'),JSON.stringify({created_at:new Date(stamp*1000).toISOString(),database:name,bookmark_before_export:bookmark,sha256:hash,...verified,encrypted_bytes:statSync(output).size},null,2)+'\n',{flag:'wx'});
   // Metadata only. Never send SQL dump, local paths or key material to the application.
   try{
    wrangler(['d1','execute',name,'--remote','--config',configPath,'--command','UPDATE operation_status SET backup_verified_at='+stamp+',backup_bytes='+verified.bytes+' WHERE id=1 AND backup_verified_at<='+stamp,'--json']);
   }catch{console.log('Backup verified; remote status recording failed. The encrypted backup remains available.');process.exitCode=1;}
   console.log('Encrypted D1 backup and isolated restore verified: '+verified.bytes+' SQL bytes. Stored in the current user backup directory.');
  }else{
   const names=readdirSync(root).filter(n=>/^backup-\d+-[a-f0-9-]{36}\.dpapi$/.test(n)).sort((a,b)=>Number(b.split('-')[1])-Number(a.split('-')[1]));
   if(!names.length)throw Error('No encrypted D1 backup found');
   const file=join(root,names[0]),manifest=file.replace(/\.dpapi$/,'.json');
   if(!existsSync(manifest)||statSync(file).size>MAX_DUMP_BYTES+1024*1024)throw Error('Backup metadata/size gate failed');
   const meta=JSON.parse(readFileSync(manifest,'utf8'));
   dpapi(file,sql,false);
   if(meta.sha256!==digest(sql))throw Error('Backup digest mismatch');
   const result=verifyDump(sql);
   console.log('Latest backup decrypted and restored in isolated SQLite: '+result.bytes+' SQL bytes.');
  }
 }finally{rmSync(stage,{recursive:true,force:true});}
}
