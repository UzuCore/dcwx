// Cloudflare project names can change without changing the canonical pages.dev hostname.
import {spawnSync} from 'node:child_process';
export const PAGES_HOST='dcwxx.pages.dev',LOCAL_PAGES_NAME='dcwxx';
export function projectForHost(projects,host=PAGES_HOST){
 if(!Array.isArray(projects))throw Error('Unexpected Pages project list');
 const matches=projects.filter(p=>typeof p?.['Project Domains']==='string'&&p['Project Domains'].split(/[,\s]+/).includes(host));
 if(matches.length!==1||!/^[a-z0-9-]{1,58}$/.test(matches[0]['Project Name']||''))throw Error('Exactly one existing Pages project must own '+host);
 return matches[0]['Project Name'];
}
export function resolvePagesProject(cli){
 const r=spawnSync(process.execPath,[cli,'pages','project','list','--json'],{encoding:'utf8',windowsHide:true,timeout:20000});
 if(r.status!==0)throw Error('Could not verify live Pages project identity');
 return projectForHost(JSON.parse(r.stdout));
}
