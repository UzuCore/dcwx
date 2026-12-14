// Bundle the exact pinned Three.js release into one same-origin, lazy module.
// Reuse Wrangler's existing esbuild installation; do not add a second bundler.
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync,readdirSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const req=createRequire(import.meta.url),wr=createRequire(req.resolve('wrangler/package.json'));
const {build}=wr('esbuild');
export async function buildCrowd(output){
 const packageInfo=JSON.parse(readFileSync('node_modules/three/package.json','utf8'));
 if(packageInfo.version!=='0.187.0'||packageInfo.license!=='MIT')throw Error('Unexpected Three.js package');
 mkdirSync(output,{recursive:true});
 const result=await build({entryPoints:['src/client/crowd-3d.js'],bundle:true,minify:true,format:'esm',target:'es2022',platform:'browser',write:false,legalComments:'inline',logLevel:'warning'});
 const js=result.outputFiles[0].text;
 const notice=readFileSync('node_modules/three/LICENSE','utf8');
 const bytes=Buffer.from('/*! Three.js '+packageInfo.version+'\n'+notice.replaceAll('*/','* /')+'\n*/\n'+js);
 if(bytes.length>900000||gzipSync(bytes).length>260000)throw Error('Three.js crowd bundle exceeded size budget');
 writeFileSync(join(output,'crowd-3d.js'),bytes);
 // Content-addressed static module; retain the stable alias for old pages.
 // Only the exact hashed bytes may have an immutable cache lifetime.
 const hash=createHash('sha256').update(bytes).digest('hex').slice(0,24);
 const directory=join(output,'cb-static'),name='crowd-3d-'+hash+'.js';
 mkdirSync(directory,{recursive:true});
 writeFileSync(join(directory,name),bytes);
 for(const f of readdirSync(directory))if(/^crowd-3d-[a-f0-9]{24}\.js$/.test(f)&&f!==name)unlinkSync(join(directory,f));
 const marker="const modulePath='/crowd-3d.js?v=9';";
 const asset='cb-static/'+name;
 for(const file of ['crowd.js','appearance.js']){
  const controller=join(output,file),source=readFileSync(controller,'utf8');
  if(source.split(marker).length!==2)throw Error('Shared Three.js immutable-module marker missing: '+file);
  writeFileSync(controller,source.replace(marker,"const modulePath='/"+asset+"';"));
 }
 console.log('Three.js shared crowd and brand '+packageInfo.version+': '+bytes.length+' bytes / '+gzipSync(bytes).length+' gzip');
 return asset;
}
