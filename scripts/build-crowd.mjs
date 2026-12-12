// Bundle the exact pinned Three.js release into one same-origin, lazy module.
// Reuse Wrangler's existing esbuild installation; do not add a second bundler.
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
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
 console.log('Three.js crowd '+packageInfo.version+': '+bytes.length+' bytes / '+gzipSync(bytes).length+' gzip');
}
