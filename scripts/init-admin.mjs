import {mkdirSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {randomBytes,pbkdf2Sync} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
const args=process.argv.slice(2);
const remote=args.includes('--remote-preview');
if(args.includes('--remote')){console.error('Use the explicit --remote-preview mode for the development site only.');process.exit(1);}
const persist=args.find(x=>x.startsWith('--persist-to='))?.slice(13);
if(remote&&persist){console.error('Remote preview and local persistence are mutually exclusive.');process.exit(1);}
const dir=persist?resolve(persist,'private'):resolve('.cloudboard-local',remote?'preview':'');
mkdirSync(dir,{recursive:true});
const credentials=resolve(dir,'initial-admin.json');
if(existsSync(credentials)){console.log('Initial administrator file already exists. Not replaced.');process.exit(0);}
const username='admin',email='admin@cloudboard.invalid',password=randomBytes(24).toString('base64url'),salt=randomBytes(16).toString('hex');
const hash='pbkdf2-sha256$100000$'+salt+'$'+pbkdf2Sync(password,salt,100000,32,'sha256').toString('hex');
const cli=resolve('node_modules/wrangler/bin/wrangler.js');
function execute(extra){const result=spawnSync(process.execPath,[cli,'d1','execute','cloudboard-db',...(remote?['--remote','--config','wrangler.preview.jsonc']:['--local']),...(persist?['--persist-to',persist]:[]),...extra],{encoding:'utf8'});if(result.status!==0)throw new Error('D1 initialization failed');return result.stdout;}
const existing=JSON.parse(execute(['--command',"SELECT COUNT(*) AS n FROM users WHERE role='admin' OR username='admin' OR email='admin@cloudboard.invalid'",'--json']));
if(existing[0].results[0].n!==0){console.error('Administrator or reserved account already exists. No change.');process.exit(1);}
const sqlFile=resolve(dir,'init-admin.sql');
try {
 writeFileSync(sqlFile,"INSERT INTO users(username,email,display_name,password_hash,role,level) SELECT 'admin','admin@cloudboard.invalid','최고관리자','"+hash+"','admin',10 WHERE NOT EXISTS (SELECT 1 FROM users WHERE role='admin' OR username='admin' OR email='admin@cloudboard.invalid');", {flag:'wx'});
 writeFileSync(credentials,JSON.stringify({username,email,password},null,2),{flag:'wx',mode:0o600});
 execute(['--file',sqlFile,'--json']);
 const inserted=JSON.parse(execute(['--command',"SELECT COUNT(*) AS n FROM users WHERE username='admin' AND role='admin' AND level=10",'--json']));
 if(inserted[0].results[0].n!==1)throw new Error('No administrator inserted; preserve the credential file until local database state is checked.');
 console.log((remote?'Development website':'Local')+' administrator initialized. Credentials saved only in ignored local directory.');
} finally {if(existsSync(sqlFile))unlinkSync(sqlFile);}
