// Wrangler Pages needs a standalone config root, not the parent Workers project.
import {cpSync,copyFileSync,existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {PAGES_HOST,LOCAL_PAGES_NAME,resolvePagesProject} from './pages-target.mjs';
const mode=process.argv[2],e2e=process.argv.includes('--e2e'),live=mode==='deploy',personal=process.argv.includes('--private-editor');
const oauthFixture=process.argv.includes('--oauth-fixture');
if(oauthFixture&&(mode!=='dev'||!e2e))throw Error('OAuth fixture requires isolated e2e server');
if(!['dev','deploy'].includes(mode)||(live&&!process.argv.includes('--live')))throw Error('Usage: pages-run.mjs dev [--e2e] | deploy --live');
const repo=process.cwd(),source=resolve('.wrangler',live?'pages-live':personal?'pages-private-editor':'pages-editor');
if(!existsSync(join(source,'.cloudboard-pages-build')))throw Error('Build Pages first');
const config=JSON.parse(readFileSync(join(source,'wrangler.jsonc'),'utf8'));
const cli=resolve('node_modules/wrangler/bin/wrangler.js'),project=live?resolvePagesProject(cli):LOCAL_PAGES_NAME;
const vendor=existsSync(join(source,'dist/vendor')),privateMode=config.vars?.EDITOR_PRIVATE==='1'&&config.vars?.EDITOR_GPL==='1';
const routes=JSON.parse(readFileSync(join(source,'dist/_routes.json'),'utf8'));
if(config.name!==project||config.vars?.DEVELOPMENT_PREVIEW!=='1'||routes.include?.length!==1||routes.include[0]!=='/*'||(live&&(config.vars.PAGES_CANONICAL_HOST!==PAGES_HOST||!vendor||privateMode||config.vars.EDITOR_GPL!=='1'||!routes.exclude.includes('/vendor/*')||!['/open-source','/open-source.html','/LICENSE.txt','/THIRD-PARTY.txt'].every(path=>routes.exclude.includes(path))))||((privateMode||personal)&&(!vendor||!privateMode||routes.exclude.includes('/vendor/*'))))throw Error('Unexpected deployment configuration');
const dir=mkdtempSync(join(tmpdir(),'cloudboard-pages-'));
copyFileSync(join(source,'wrangler.jsonc'),join(dir,'wrangler.jsonc'));cpSync(join(source,'dist'),join(dir,'dist'),{recursive:true});
const args=live?['pages','deploy','dist','--project-name',project,'--no-bundle']:['pages','dev','dist','--ip','127.0.0.1','--port',e2e?'8794':'8787','--persist-to',resolve(e2e?'.wrangler/e2e':'.wrangler/state'),'--binding','EDITOR_GPL=1'];
if(!live&&personal)args.push('--binding','EDITOR_PRIVATE=1');
if(oauthFixture)args.push('--binding','OAUTH_CONFIG_KEY='+randomBytes(32).toString('hex'));
if(live){
 const git=spawnSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'});
 if(git.status===0&&/^[a-f0-9]{40}$/.test(git.stdout.trim()))args.push('--commit-hash',git.stdout.trim());
}
let result=1;
const child=spawn(process.execPath,[cli,...args],{cwd:dir,stdio:'inherit',windowsHide:true});
const stop=()=>{if(child.exitCode===null)child.kill('SIGTERM');};
process.on('SIGINT',stop);process.on('SIGTERM',stop);
try{result=await new Promise((ok,no)=>{child.once('error',no);child.once('exit',code=>ok(code??1));});}finally{rmSync(dir,{recursive:true,force:true});}
process.exitCode=result;
