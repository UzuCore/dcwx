// Private one-time roster reconciliation and full-cohort rehearsal.
// Raw source emails/Google identifiers never enter stdout, SQL artifacts,
// checked-in files or the remote database. The SQL output has only HMAC keys.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {checkCurrentSchema} from './legacy-import.mjs';
import {legacyRecoveryKey,normalizeRecoveryEmail,recoverLegacyMember} from '../src/legacy-member-recovery.ts';
const root=process.env.CB_RECOVERY_ROOT||'',source='dcwx-org-selected';
assert.match(root,/CloudBoard-recovery-v42-[a-f0-9]{32}$/);
const sha=x=>createHash('sha256').update(x).digest('hex');
const sourceResult=spawnSync('wsl.exe',['-e','php','/mnt/d/DCWX/engine/scripts/legacy-member-roster.php'],{encoding:'utf8',windowsHide:true,timeout:20000,maxBuffer:1024*1024});
if(sourceResult.status!==0)throw Error('Original roster read failed');
const raw=JSON.parse(sourceResult.stdout);
sourceResult.stdout='';
const keyResult=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',String.raw`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $p=Join-Path $env:LOCALAPPDATA 'CloudBoard\oauth-key-recovery\dcwx-oauth-config-key.dpapi'; $k=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($p),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Write([BitConverter]::ToString($k).Replace('-','').ToLowerInvariant()); [Array]::Clear($k,0,$k.Length)`],{encoding:'utf8',windowsHide:true,timeout:10000});
const secret=keyResult.stdout;keyResult.stdout='';
if(keyResult.status!==0||!/^[a-f0-9]{64}$/.test(secret))throw Error('Protected recovery key unavailable');
const {db}=restoreTrustedDump(join(root,'review.sql'));
const quote=v=>v===null?'NULL':"'"+String(v).replaceAll("'","''")+"'";
try{
 checkCurrentSchema(db,'0044_legacy_content_ownership.sql');verifyDatabase(db);
 const members=db.prepare('SELECT source_id,source_no,user_id FROM legacy_archived_members WHERE source=?').all(source);
 const byId=new Map(members.map(r=>[r.source_id,r]));
 assert.equal(raw.members.length,members.length);
 assert.equal(new Set(raw.members.map(r=>r.source_id)).size,members.length);
 const google=new Map(),subjects=new Set();
 for(const row of raw.google){
  assert.ok(byId.has(row.source_id)&&typeof row.identifier==='string'&&/^\d{10,30}$/.test(row.identifier)&&!google.has(row.source_id)&&!subjects.has(row.identifier),'Invalid or duplicate original Google identity');
  google.set(row.source_id,sha('google-sub:'+row.identifier));subjects.add(row.identifier);
 }
 const entries=[],emails=new Set();
 for(const m of raw.members){
  assert.equal(byId.get(m.source_id)?.source_no,Number(m.source_no),'Original roster identity mismatch');
  const inactive=Number(m.inactive)===1;
  const email=!inactive&&Number(m.certified)===1?normalizeRecoveryEmail(m.email):null;
  const sub=!inactive?google.get(m.source_id)||null:null;
  assert.ok(!email||!emails.has(email),'Duplicate certified email');
  if(email)emails.add(email);
  const emailKey=email?await legacyRecoveryKey(secret,'email',email):null;
  const googleKey=sub?await legacyRecoveryKey(secret,'google',sub):null;
  const state=inactive?'inactive':emailKey||googleKey?'ready':'unavailable';
  entries.push({source_id:m.source_id,emailKey,googleKey,state,email,sub});
 }
 db.exec('PRAGMA foreign_keys=ON;BEGIN IMMEDIATE');
 db.exec(readFileSync(new URL('../migrations/0045_legacy_member_auto_recovery.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0046_board_chronological_index.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0047_community_drafts.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0048_legacy_service_files.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0049_thread_privacy.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0050_visit_details_post_links.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0051_guest_writing.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0052_mail_announcement_delivery.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0053_signup_email.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0054_compose_uploads.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0055_compose_upload_expiry.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0056_profile_photo_recovery.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0057_gallery_thumbnails.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0058_legacy_live_post_moves.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0059_legacy_live_post_returns.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0060_post_privacy_edit.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0061_bulk_post_move.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0062_bulk_full_page.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0063_chronological_covering_index.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0064_online_presence.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0065_board_counts_nickname.sql',import.meta.url),'utf8'));
 const insert=db.prepare('INSERT INTO legacy_member_recovery_keys(source,source_id,email_key,google_key,state) VALUES(?,?,?,?,?)');
 for(const e of entries)insert.run(source,e.source_id,e.emailKey,e.googleKey,e.state);
 checkCurrentSchema(db);verifyDatabase(db);
 const count=(sql,...args)=>db.prepare(sql).get(...args).n;
 const originalClaims=count('SELECT count(*) n FROM legacy_content_claims');
 const originalData=()=>sha(JSON.stringify(db.prepare('SELECT * FROM legacy_complete_records ORDER BY kind,target_id').all()));
 const before=originalData();
 const adapter={prepare(sql){const bind=(...args)=>({async first(){return db.prepare(sql).get(...args)??null},async all(){return {results:db.prepare(sql).all(...args)}}});return {...bind(),bind}}};
 const env={DB:adapter,OAUTH_CONFIG_KEY:secret};
 db.exec('SAVEPOINT cohort');
 const newUser=db.prepare("INSERT INTO users(username,email,display_name,password_hash,role,level,email_verified_at) VALUES(?,?, 'Fixture recovery','!fixture','member',2,unixepoch()) RETURNING id");
 const connect=db.prepare("INSERT INTO social_accounts(user_id,subject_hash,client_hash) VALUES(?,?,?)");
 let recovered=0,already=0,googleTest=0,emailTest=0;
 for(const e of entries.filter(x=>x.state==='ready')){
  const claim=db.prepare('SELECT user_id FROM legacy_content_claims WHERE source=? AND source_id=?').get(source,e.source_id);
  if(claim){already++;continue}
  assert.ok(e.email,'Missing eligible verified email');
  let mail=e.email;
  // Also prove stable Google subject recovery with a changed email.
  if(e.sub&&googleTest===0)mail='fixture-changed-google@invalid.test';
  const uid=newUser.get('fixture_'+String(recovered).padStart(8,'0'),mail).id;
  if(e.sub){
   connect.run(uid,e.sub,'a'.repeat(64));
   assert.equal(await recoverLegacyMember(env,uid,{provider:'google',subjectHash:'b'.repeat(64)}),0,'Mismatched Google identity claimed');
  }
  assert.equal(await recoverLegacyMember(env,uid,e.sub?{provider:'google',subjectHash:e.sub}:undefined),1,'Automatic claim missing');
  assert.equal(await recoverLegacyMember(env,uid,e.sub?{provider:'google',subjectHash:e.sub}:undefined),0,'Duplicate recovery');
  assert.equal(db.prepare('SELECT user_id FROM legacy_content_claims WHERE source=? AND source_id=?').get(source,e.source_id).user_id,uid);
  if(e.sub)googleTest++;else emailTest++;
  recovered++;
 }
 const ready=entries.filter(e=>e.state==='ready').length;
 assert.equal(recovered+already,ready);
 assert.equal(count('SELECT count(*) n FROM legacy_content_claims'),originalClaims+recovered);
 const unmatched=count("SELECT count(*) n FROM legacy_complete_records r JOIN legacy_member_recovery_keys k ON k.source=r.source AND k.source_id=r.source_author AND k.state='ready' LEFT JOIN legacy_content_claims c ON c.source=r.source AND c.source_id=r.source_author WHERE c.user_id IS NULL");
 assert.equal(unmatched,0);
 verifyDatabase(db);assert.equal(originalData(),before);
 db.exec('ROLLBACK TO cohort; RELEASE cohort; COMMIT');verifyDatabase(db);
 const sql=entries.map(e=>'INSERT INTO legacy_member_recovery_keys(source,source_id,email_key,google_key,state) VALUES('+[source,e.source_id,e.emailKey,e.googleKey,e.state].map(quote).join(',')+');').join('\n')+'\n';
 writeFileSync(join(root,'recovery-keys.sql'),sql,{flag:'wx'});
 const summary={roster:entries.length,ready,inactive:entries.filter(e=>e.state==='inactive').length,unavailable:entries.filter(e=>e.state==='unavailable').length,google:entries.filter(e=>e.googleKey).length,email:entries.filter(e=>e.emailKey).length,already,recovered,googleTest,emailTest,allEligibleRecordsClaimed:true,sourcePreserved:true,sqlSha256:sha(sql)};
 writeFileSync(join(root,'summary.json'),JSON.stringify(summary),{flag:'wx'});
 console.log(JSON.stringify(summary));
}finally{db.close()}
