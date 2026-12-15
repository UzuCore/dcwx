// Build the same Hono engine for Cloudflare Pages without deploying or copying secrets.
import {copyFileSync,existsSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {PAGES_HOST,LOCAL_PAGES_NAME,resolvePagesProject} from './pages-target.mjs';
import {writeLicenseAssets} from './license-assets.mjs';
import {buildCrowd} from './build-crowd.mjs';
import {editorVersion,editorVendorFiles} from './editor-asset-manifest.mjs';
const live=process.argv.includes('--live'),personal=process.argv.includes('--private-editor'),editor=personal||process.argv.includes('--editor');
if(live&&(!editor||personal))throw Error('Live builds require the licensed public editor configuration');
const input=JSON.parse(readFileSync(live?'wrangler.preview.jsonc':'wrangler.jsonc','utf8'));
if(input.name!=='dcwx'||input.d1_databases?.length!==1||input.d1_databases[0].database_name!=='cloudboard-db'||input.d1_databases[0].binding!=='DB'||input.r2_buckets?.length!==1||input.r2_buckets[0].bucket_name!=='cloudboard-files'||input.r2_buckets[0].binding!=='FILES')throw Error('Unexpected source bindings');
if(live&&(!/^[a-f0-9-]{36}$/i.test(input.d1_databases[0].database_id)||input.d1_databases[0].database_id==='00000000-0000-0000-0000-000000000000'||input.vars?.DEVELOPMENT_PREVIEW!=='1'))throw Error('Expected existing development-site bindings');
const root=resolve('.wrangler',live?'pages-live':personal?'pages-private-editor':editor?'pages-editor':'pages-local'),out=join(root,'dist'),bundle=join(root,'bundle');
const marker=join(root,'.cloudboard-pages-build');
if(existsSync(root)&&!existsSync(marker))throw Error('Build directory is not owned by this script: '+root);
mkdirSync(root,{recursive:true});writeFileSync(marker,'CloudBoard generated build\n');
for(const dir of [out,bundle])if(existsSync(dir))rmSync(dir,{recursive:true});
mkdirSync(out);mkdirSync(bundle);
const bundler=resolve('node_modules/wrangler/bin/wrangler.js');
const project=live?resolvePagesProject(bundler):LOCAL_PAGES_NAME;
const config={name:project,compatibility_date:input.compatibility_date,pages_build_output_dir:'./dist',d1_databases:input.d1_databases.map(({binding,database_name,database_id})=>({binding,database_name,database_id})),r2_buckets:input.r2_buckets.map(({binding,bucket_name})=>({binding,bucket_name})),vars:{DEVELOPMENT_PREVIEW:'1',...(editor?{EDITOR_GPL:'1'}:{}),...(personal?{EDITOR_PRIVATE:'1'}:{}),...(live?{PAGES_CANONICAL_HOST:PAGES_HOST}:{})}};
writeFileSync(join(root,'wrangler.jsonc'),JSON.stringify(config,null,2)+'\n');
const r=spawnSync(process.execPath,[bundler,'deploy','src/pages.ts','--config','wrangler.jsonc','--dry-run','--outdir',bundle],{stdio:'inherit'});
if(r.status!==0)throw Error('Worker bundle failed');
const bundles=readdirSync(bundle).filter(f=>f.endsWith('.js'));
if(bundles.length!==1)throw Error('Unexpected bundled modules: '+bundles.join(','));
copyFileSync(join(bundle,bundles[0]),join(out,'_worker.js'));
const assets=['style.css','upload.js','editor.js','compose-files.js','site-popup.js','appearance.js','admin.css','profile-photo.js','raster-variant.js','drafts.js','share.js','crowd.js','board-bulk.js','dcwx-brand.svg','dcwx-brand-poster.svg','google-signin-g.png'];
for(const file of assets)copyFileSync(join('public',file),join(out,file));
const crowdAsset=await buildCrowd(out);
assets.push('crowd-3d.js',crowdAsset);
// Hash final bytes (including the rewritten crowd controller). Do not give
// immutable headers to mutable aliases or private editor files.
const pageAssetMap={};
for(const [key,file] of Object.entries({style:'style.css',admin:'admin.css',appearance:'appearance.js',brand:'dcwx-brand.svg',poster:'dcwx-brand-poster.svg',crowd:'crowd.js'})){
 const bytes=readFileSync(join(out,file)),hash=createHash('sha256').update(bytes).digest('hex').slice(0,24);
 const target='cb-static/'+file.replace(/\.(css|js|svg)$/,'-'+hash+'.$1');
 writeFileSync(join(out,target),bytes);assets.push(target);pageAssetMap[key]='/'+target;
}
config.vars.PAGES_ASSET_MAP=JSON.stringify(pageAssetMap);
writeFileSync(join(root,'wrangler.jsonc'),JSON.stringify(config,null,2)+'\n');
if(editor){
 const source=resolve('.wrangler/editor-assets/vendor','tinymce-'+editorVersion);
 if(!existsSync(source))throw Error('Run pnpm editor:prepare first');
 for(const file of editorVendorFiles){
  const dest=join(out,'vendor','tinymce-'+editorVersion,file);
  mkdirSync(dirname(dest),{recursive:true});copyFileSync(join(source,file),dest);
 }
 writeLicenseAssets(out,live);
}
const exclude=assets.map(file=>'/'+file);
if(editor)exclude.push('/open-source','/open-source.html','/LICENSE.txt','/THIRD-PARTY.txt');
if(editor&&!personal)exclude.push('/vendor/*');
writeFileSync(join(out,'_routes.json'),JSON.stringify({version:1,include:['/*'],exclude},null,2)+'\n');
writeFileSync(join(out,'_headers'),'/*\n  X-Content-Type-Options: nosniff\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: same-origin\n  X-Frame-Options: DENY\n'+readFileSync('public/_headers','utf8'));
const expected=new Set([...assets,'_worker.js','_routes.json','_headers',...(editor?['LICENSE.txt','THIRD-PARTY.txt','open-source.html',...editorVendorFiles.map(f=>'vendor/tinymce-'+editorVersion+'/'+f)]:[])]);
function verifyOutput(dir,prefix=''){
 for(const entry of readdirSync(dir,{withFileTypes:true})){
  const relative=prefix+entry.name;
  if(entry.isDirectory())verifyOutput(join(dir,entry.name),relative+'/');
  else if(!entry.isFile()||!expected.delete(relative))throw Error('Unexpected deployment asset: '+relative);
 }
}
verifyOutput(out);
if(expected.size)throw Error('Missing deployment assets: '+[...expected].join(','));
console.log('Pages bundle '+(live?'live':editor?'local editor':'local')+' ready: '+root);
