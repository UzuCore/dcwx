// Explicit offline project-owner maintenance, dry run by default.
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {handoverSql} from './admin-handover-sql.mjs';
import {oauthEntries,googleConfig} from '../src/oauth-config.ts';
import {socialClientHash,adminGoogleEmailHash} from '../src/social-login.ts';
const username=process.argv[2],apply=process.argv.includes('--apply'),source='dcwx-org-selected',sourceId='root',base='https://dcwxx.pages.dev';
if(!/^[-_a-zA-Z0-9]{3,24}$/.test(username||'')||process.argv.slice(3).some(a=>a!=='--apply'))throw Error('Usage: node --experimental-strip-types scripts/replace-bootstrap-admin.mjs <username> [--apply]');
const wrangler=resolve('node_modules/wrangler/bin/wrangler.js'),args=[wrangler,'d1','execute','cloudboard-db','--remote','--config','wrangler.preview.jsonc'];
function run(exe,a,input){
 const r=spawnSync(exe,a,{input,encoding:'utf8',timeout:90000,windowsHide:true,maxBuffer:8*1024*1024});
 if(r.status!==0||r.error)throw Error('Maintenance subprocess failed: '+(r.error?.code||r.status));return r.stdout;
}
const query=sql=>{const x=JSON.parse(run(process.execPath,[...args,'--command',sql,'--json']));if(!Array.isArray(x)||x.some(r=>!r.success))throw Error('Database query failed');return x.flatMap(r=>r.results||[]);};
const hash=v=>createHash('sha256').update(v).digest('hex');
const php="<?php ini_set('display_errors','0');error_reporting(0);mysqli_report(MYSQLI_REPORT_OFF);define('_GNUBOARD_',true);require '/var/www/dcwx/data/dbconfig.php';$db=new mysqli(G5_MYSQL_HOST,G5_MYSQL_USER,G5_MYSQL_PASSWORD,G5_MYSQL_DB);if($db->connect_errno||!$db->set_charset('utf8mb4'))exit(1);$r=$db->query(\"SELECT m.mb_nick,m.mb_email,m.mb_open,s.identifier FROM g5_member m JOIN g5_member_social_profiles s ON s.mb_id=m.mb_id AND s.provider='google' WHERE m.mb_id='root' AND m.mb_leave_date='' AND m.mb_intercept_date=''\");if(!$r||$r->num_rows!==1)exit(2);echo json_encode($r->fetch_assoc(),JSON_THROW_ON_ERROR);$db->close();";
const original=JSON.parse(run('wsl.exe',['-d','Ubuntu','--','php'],php));
if(!original||!original.mb_nick||!['0','1'].includes(String(original.mb_open))||!/^\d{10,30}$/.test(original.identifier))throw Error('Original member identity invalid');
const rows=query("SELECT u.id,u.username,u.email,u.display_name,s.subject_hash,s.client_hash,s.created_at,s.admin_email_hash,json_extract(m.profile_json,'$.source_display_name') AS source_nick,(SELECT COUNT(*) FROM profile_photos WHERE user_id=u.id) AS has_photo FROM legacy_content_claims c JOIN legacy_archived_members m ON m.source=c.source AND m.source_id=c.source_id JOIN users u ON u.id=c.user_id JOIN social_accounts s ON s.user_id=u.id WHERE c.source='dcwx-org-selected' AND c.source_id='root' AND u.role='member' AND u.active=1 AND u.withdrawn_at IS NULL AND u.email_verified_at IS NOT NULL");
const old=query("SELECT id,username FROM users WHERE role='admin' AND active=1 AND withdrawn_at IS NULL");
if(rows.length!==1||old.length!==1||old[0].username!=='admin')throw Error('Expected unique verified claimant and bootstrap administrator');
const u=rows[0];
if(u.email.toLowerCase()!==original.mb_email.toLowerCase()||u.email.split('@')[0].toLowerCase()!==username.toLowerCase()||u.subject_hash!==hash('google-sub:'+original.identifier)||u.source_nick!==original.mb_nick||u.admin_email_hash!==null||u.has_photo!==1)throw Error('Source identity or photo mismatch');
// Validate the existing binding against the current encrypted provider
// configuration. Use the same local DPAPI recovery mechanism as roster review.
const key=run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $p=Join-Path $env:LOCALAPPDATA 'CloudBoard\\oauth-key-recovery\\dcwx-oauth-config-key.dpapi'; $k=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($p),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Write([BitConverter]::ToString($k).Replace('-','').ToLowerInvariant()); [Array]::Clear($k,0,$k.Length)"]);
if(!/^[a-f0-9]{64}$/.test(key))throw Error('Local configuration key unavailable');
const configRows=query("SELECT key,value FROM settings WHERE key='oauth_config_google'");
const google=(await oauthEntries({OAUTH_CONFIG_KEY:key},base,configRows)).find(x=>x.provider==='google');
if(google?.mode!=='ready'||!google.config||await socialClientHash(googleConfig(google.config))!==u.client_hash||!google.stored)throw Error('Google login configuration does not match current binding');
const sql=handoverSql({old_id:old[0].id,new_id:u.id,old_username:old[0].username,expected_username:u.username,email:u.email,new_username:username,nickname:original.mb_nick,public_profile:Number(original.mb_open),source,source_id:sourceId,subject_hash:u.subject_hash,client_hash:u.client_hash,admin_email_hash:await adminGoogleEmailHash(u.email),linked_at:u.created_at,config_revision:google.stored});
console.log(JSON.stringify({mode:apply?'apply':'dry-run',source_identity_verified:true,provider_binding_verified:true,profile_present:true,source_profile_public:Number(original.mb_open),old_id:old[0].id,new_id:u.id}));
if(apply){
 const temp=mkdtempSync(join(tmpdir(),'cb-admin-handover-'));
 try{const file=join(temp,'handover.sql');writeFileSync(file,sql,{encoding:'utf8',flag:'wx'});run(process.execPath,[...args,'--file',file,'--yes']);}
 finally{rmSync(temp,{recursive:true,force:true});}
 const result=query("SELECT id,username,display_name,role,level,active,profile_public,recovery_blocked,(SELECT COUNT(*) FROM social_accounts s WHERE s.user_id=users.id AND s.admin_email_hash IS NOT NULL) AS admin_google,(SELECT COUNT(*) FROM sessions s WHERE s.user_id=users.id) AS sessions FROM users WHERE id IN("+old[0].id+","+u.id+") ORDER BY id");
 if(result.length!==2||result[0].id!==old[0].id||result[0].active!==0||result[0].recovery_blocked!==1||result[1].id!==u.id||result[1].role!=='admin'||result[1].admin_google!==1||result[1].username!==username)throw Error('Handover verification failed');
 console.log(JSON.stringify({retired_login:true,new_admin:true,google_binding_preserved:true,profile_public:result[1].profile_public}));
}
