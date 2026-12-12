// Verify local editor objects against the immutable review and the actual
// CloudBoard raster inspector. No network, URL fetching, or ordinary uploads.
import {createHash} from 'node:crypto';
import {constants,openSync,closeSync,readFileSync,lstatSync,fstatSync,realpathSync,readdirSync} from 'node:fs';
import {resolve,join,isAbsolute} from 'node:path';
import {parseFragment,serialize} from 'parse5';
import {inspectRaster,MAX_IMAGE_BYTES} from '../src/images.ts';
import {sanitizeRich,MAX_RICH_LENGTH} from '../src/editor.ts';
import {escapeHtml as esc} from '../src/security.ts';
import {legacyRich,legacyRichPresentation} from './legacy-rich.mjs';
const check=(ok,code)=>{if(!ok)throw Error(code)};
const hash=v=>createHash('sha256').update(v).digest('hex');
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const int=(n,a,b)=>Number.isSafeInteger(n)&&n>=a&&n<=b;
const ns='http://www.w3.org/1999/xhtml';
const controls=/[\u0000-\u001f\u007f]/;
const unicode=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const markerPrefix='[Legacy image pending ';
const unavailablePrefix='[Legacy image unavailable ';
const loadedPackages=new WeakMap();
const allowedTags=new Set('p br div strong b em i u s del sub sup blockquote pre code h1 h2 h3 h4 ul ol li table thead tbody tfoot tr th td a hr span img'.split(' '));
function privatePath(p,dir=false){
 check(isAbsolute(p)&&!/^[/\\]{2}/.test(p),'editor_package_path');
 const path=resolve(p),s=lstatSync(path);
 check(same(realpathSync.native(path),path)&&!s.isSymbolicLink()&&(dir?s.isDirectory():s.isFile()&&s.nlink===1),'editor_package_path');
 if(process.platform!=='win32')check(s.uid===process.getuid()&&(s.mode&0o777)===(dir?0o700:0o600),'editor_package_mode');
 return {path,s}
}
function read(p,limit,expectedSize){
 const {path,s}=privatePath(p);
 check(int(s.size,1,limit)&&(expectedSize===undefined||expectedSize===s.size),'editor_package_size');
 const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
 const unchanged=t=>t.isFile()&&t.nlink===1&&t.dev===s.dev&&t.ino===s.ino&&t.size===s.size&&t.mtimeMs===s.mtimeMs&&t.ctimeMs===s.ctimeMs;
 try{
  check(unchanged(fstatSync(fd)),'editor_package_changed');
  const b=readFileSync(fd);
  check(b.length===s.size&&unchanged(fstatSync(fd))&&unchanged(lstatSync(path))&&same(realpathSync.native(path),path),'editor_package_changed');
  return b
 }finally{closeSync(fd)}
}
const json=b=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
const mimeFor={png:'image/png',jpeg:'image/jpeg',webp:'image/webp'};
const rowOrder=(a,b)=>a.source_post.localeCompare(b.source_post,'en')||a.ordinal-b.ordinal;
export function imageRequirementDigest(rows){
 return hash(JSON.stringify([...rows].sort(rowOrder).map(r=>[r.source_post,r.ordinal,r.manifest_sha256,r.source_url_sha256,r.sha256,r.bytes,r.mime,r.width,r.height,r.alt,r.marker])));
}
export function imageReviewRows(db,source){
 const b=db.prepare('SELECT snapshot_sha256,review_sha256,image_manifest_sha256 FROM legacy_review_batches WHERE source=?').get(source);
 check(b&&hex(b.image_manifest_sha256),'editor_review_batch');
 const rows=db.prepare('SELECT i.*,p.external_id FROM legacy_review_images i JOIN legacy_review_posts p ON p.id=i.post_id AND p.source=i.source WHERE i.source=? ORDER BY i.post_id,i.ordinal LIMIT 2001').all(source);
 check(rows.length<=2000,'editor_reference_limit');
 const groups=new Map(),paths=new Map();
 for(const r of rows){
  const ref=JSON.parse(r.reference_json);
  check(ref.source_post_id===r.external_id&&ref.ordinal===r.ordinal&&ref.status===r.status&&ref.sha256===r.sha256&&ref.bytes===r.bytes&&ref.target_attachment_id===null&&hex(ref.source_url_sha256),'editor_reference_mismatch');
  const list=groups.get(r.external_id)||[];
  check(r.ordinal===list.length+1,'editor_reference_order');
  const f={source_post:r.external_id,ordinal:r.ordinal,source_url_sha256:ref.source_url_sha256,sha256:r.sha256,bytes:r.bytes,kind:ref.kind,path:ref.path,status:r.status,alt:ref.alt,signature:ref.signature,blob:ref.blob};
  check(f.alt===null||typeof f.alt==='string'&&f.alt.length<=500,'editor_alt');
  if(f.status==='copied_hash_verified')check(f.kind==='local_editor'&&typeof f.path==='string'&&hex(f.sha256)&&int(f.bytes,1,20000000)&&f.blob==='objects/'+f.sha256+'.blob','editor_reference_object');
  else check(f.sha256===null&&f.bytes===null,'editor_reference_status');
  if(f.kind==='local_editor'){
   check(typeof f.path==='string'&&f.path.length<=301,'editor_reference_path');
   const prior=paths.get(f.path);
   if(prior)check(prior.status===f.status&&prior.sha256===f.sha256&&prior.bytes===f.bytes&&prior.signature===f.signature,'editor_reference_path_conflict');
   else paths.set(f.path,{...f,references:0});
   paths.get(f.path).references++;
  }else check(f.kind==='unresolved_image'&&f.path===null&&f.status==='unresolved_image','editor_reference_kind');
  list.push(f);groups.set(r.external_id,list);
 }
 return {batch:b,groups,paths};
}
// Exact original package identity; inspect each unique object once, bounded
// one-file reads. Missing/unresolved/unsupported content is never substituted.
export function loadReviewedImages(db,source,packagePath,manifestSha){
 const {batch,groups,paths}=imageReviewRows(db,source);
 check(hex(manifestSha)&&manifestSha===batch.image_manifest_sha256,'editor_manifest_identity');
 const root=privatePath(packagePath,true).path;
 check(readdirSync(root).sort().join(',')==='complete.json,manifest.json,objects','editor_package_entries');
 const raw=read(join(root,'manifest.json'),8*1024**2);check(hash(raw)===manifestSha,'editor_manifest_hash');
 const m=json(raw),c=json(read(join(root,'complete.json'),4096));
 check(m.format==='cloudboard-private-editor-image-package-v1'&&m.public===false&&m.snapshot_sha256===batch.snapshot_sha256&&m.review_sha256===batch.review_sha256&&Array.isArray(m.files)&&m.files.length===paths.size&&c.manifest_sha256===manifestSha&&c.local_package_verified===true,'editor_package_identity');
 const objects=new Map(),seen=new Set();
 let verifiedBytes=0;
 for(const f of m.files){
  const r=paths.get(f.path);check(r&&!seen.has(f.path)&&r.references===f.references&&r.status===f.status,'editor_package_reference');seen.add(f.path);
  if(f.status==='copied_hash_verified'){
   check(r.sha256===f.sha256&&r.bytes===f.bytes&&r.blob===f.blob&&r.signature===f.signature&&(!objects.has(f.sha256)||objects.get(f.sha256).bytes===f.bytes&&objects.get(f.sha256).signature===f.signature),'editor_package_object');
   objects.set(f.sha256,{bytes:f.bytes,signature:f.signature});verifiedBytes+=f.bytes;
  }
 }
 const total=[...objects.values()].reduce((n,f)=>n+f.bytes,0);
 check(total<=512*1024**2&&verifiedBytes<=512*1024**2&&m.summary?.unique_objects===objects.size&&m.summary.unique_bytes===total&&m.summary.verified_bytes===verifiedBytes&&m.summary.remote_uploaded===false,'editor_package_totals');
 const dir=privatePath(join(root,'objects'),true).path;
 check(JSON.stringify(readdirSync(dir).sort())===JSON.stringify([...objects.keys()].map(s=>s+'.blob').sort()),'editor_object_entries');
 const verified=new Map(),unsupported=new Set();
 for(const [sha,obj] of objects){
  const b=read(join(dir,sha+'.blob'),20000000,obj.bytes);
  check(hash(b)===sha,'editor_object_hash');
  const info=b.length<=MAX_IMAGE_BYTES?inspectRaster(b):null;
  if(info&&info.mime===mimeFor[obj.signature])verified.set(sha,{...info,bytes:b.length});else unsupported.add(sha);
 }
 const handle=Object.freeze({source,manifestSha,summary:Object.freeze({objects:objects.size,verified_objects:verified.size,unsupported_objects:unsupported.size,bytes:total})});
 loadedPackages.set(handle,{db,source,groups,verified,manifestSha,root});
 return handle;
}
export function reviewedImageBytes(db,source,handle,requirement){
 const p=loadedPackages.get(handle);
 check(p&&p.db===db&&p.source===source&&p.manifestSha===requirement.manifest_sha256,'editor_package_context');
 const ref=p.groups.get(requirement.source_post)?.[requirement.ordinal-1],info=p.verified.get(requirement.sha256);
 check(ref&&ref.ordinal===requirement.ordinal&&ref.sha256===requirement.sha256&&ref.source_url_sha256===requirement.source_url_sha256&&ref.bytes===requirement.bytes&&ref.alt===requirement.alt&&info&&info.mime===requirement.mime&&info.width===requirement.width&&info.height===requirement.height,'editor_image_requirement');
 const b=read(join(p.root,'objects',ref.sha256+'.blob'),MAX_IMAGE_BYTES,ref.bytes);
 check(hash(b)===ref.sha256,'editor_object_hash');
 return b;
}
export function imageObjectIdentity(source,r){
 const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[r.mime];
 check(ext&&hex(r.manifest_sha256)&&hex(r.sha256)&&int(r.ordinal,1,10),'editor_object_identity');
 return {object_key:'legacy-image/'+hash(JSON.stringify([source,r.source_post,r.ordinal,r.manifest_sha256,r.sha256])),name:'legacy-image-'+r.ordinal+'.'+ext};
}
export function reviewedInlineRich(db,source,handle,postId,raw,options){
 const p=loadedPackages.get(handle);
 check(p&&p.db===db&&p.source===source,'editor_package_context');
 const refs=p.groups.get(postId);
 return refs?convertInlineImages(raw,refs,p.verified,p.manifestSha,options):null;
}
export function convertInlineImages(raw,refs,verified,manifestSha,{autoBreak=false,presentation=false,unavailableImages=false}={}){
 if(typeof raw!=='string'||raw.length>MAX_RICH_LENGTH||!Array.isArray(refs)||refs.length<1||refs.length>10||!hex(manifestSha)||raw.includes(markerPrefix)||raw.includes(unavailablePrefix)||/<!|<\?|<\/?(?:html|head|body)\b/i.test(raw))return null;
 if(autoBreak&&/[\r\n]/.test(raw))return null;
 for(const m of raw.matchAll(/<\/?([A-Za-z][A-Za-z0-9:_-]*)\b/g))if(!allowedTags.has(m[1].toLowerCase()))return null;
 let failed=false,count=0,ordinal=0;
 const tree=parseFragment(raw,{scriptingEnabled:true,onParseError:()=>{failed=true}}),requirements=[],unavailable=[],changes=new Set();
 function walk(n,depth){
  if(failed||++count>4000||depth>48){failed=true;return}
  if(n.nodeName==='#text'){
   if(n.value.includes(markerPrefix)||n.value.includes(unavailablePrefix)||unicode.test(n.value)){failed=true;return}
   return
  }
  if(!n.tagName||n.namespaceURI!==ns||!allowedTags.has(n.tagName)){failed=true;return}
  if(n.tagName==='img'){
   const ref=refs[ordinal++],a=Object.fromEntries(n.attrs.map(x=>[x.name,x.value]));
   if(!ref||ref.ordinal!==ordinal||typeof a.src!=='string'||hash(a.src)!==ref.source_url_sha256||typeof ref.alt!=='string'||(a.alt||'')!==ref.alt||ref.alt.length>160||controls.test(ref.alt)||unicode.test(ref.alt)){failed=true;return}
   const local=ref.status==='copied_hash_verified'&&ref.kind==='local_editor';
   const info=local?verified.get(ref.sha256):null;
   const missing=unavailableImages&&presentation&&((ref.status==='missing'&&ref.kind==='local_editor')||(ref.status==='unresolved_image'&&ref.kind==='unresolved_image'));
   if(local?(!info||info.bytes!==ref.bytes):!missing){failed=true;return}
   for(const attr of n.attrs){
    if(attr.namespace||!['src','alt','width','height','loading','decoding'].includes(attr.name)||controls.test(attr.value)||unicode.test(attr.value)){failed=true;return}
    if(['width','height'].includes(attr.name)){
     if(!presentation||!/^[1-9]\d{0,4}$/.test(attr.value)||Number(attr.value)>16384){failed=true;return}
     changes.add('image-display-dimensions');
    }
    if(attr.name==='loading'&&attr.value!=='lazy'||attr.name==='decoding'&&attr.value!=='async'){failed=true;return}
   }
   const marker=(missing?unavailablePrefix:markerPrefix)+hash(JSON.stringify([ref.source_post,ordinal,ref.source_url_sha256,ref.sha256])).slice(0,32)+']';
   const replacement={nodeName:'span',tagName:'span',attrs:[],namespaceURI:ns,childNodes:[],parentNode:n.parentNode};
   replacement.childNodes.push({nodeName:'#text',value:marker+(missing&&ref.alt?' '+ref.alt:''),parentNode:replacement});
   const siblings=n.parentNode.childNodes; siblings[siblings.indexOf(n)]=replacement;
   if(missing){changes.add('inline-image-unavailable-placeholder');unavailable.push({ordinal,status:ref.status,source_url_sha256:ref.source_url_sha256})}
   else{changes.add('inline-image-local-mapping');requirements.push({source_post:ref.source_post,ordinal,manifest_sha256:manifestSha,source_url_sha256:ref.source_url_sha256,sha256:ref.sha256,bytes:ref.bytes,...info,alt:ref.alt,marker})}
   return;
  }
  for(const c of [...(n.childNodes||[])])walk(c,depth+1);
 }
 for(const n of [...tree.childNodes])walk(n,0);
 if(failed||ordinal!==refs.length)return null;
 const html=serialize(tree);
 let safe=legacyRich(html,{autoBreak});
 if(!safe&&presentation)safe=legacyRichPresentation(html,{autoBreak});
 if(!safe)return null;
 for(const r of requirements)if(safe.html.split('<span>'+r.marker+'</span>').length!==2)return null;
 // Detect an unrenderable replacement before counting a thread as compatible.
 if(requirements.length)try{renderImageRehearsal(safe.html,requirements,1,new Map(requirements.map(r=>[r.ordinal,r.ordinal])))}catch{return null}
 if((safe.html.match(/\[Legacy image unavailable /g)||[]).length!==unavailable.length)return null;
 for(const c of safe.changes||[])changes.add(c);
 return {...safe,changes:[...changes].sort(),requirements,unavailable};
}
// Offline-only rendering rehearsal for a verified, explicitly supplied set of
// real target attachment IDs. No database rows or runtime media scope created.
export function renderImageRehearsal(html,requirements,postId,ids){
 check(int(postId,1,Number.MAX_SAFE_INTEGER)&&requirements.length>=1&&requirements.length<=10&&ids instanceof Map&&ids.size===requirements.length,'image_render_scope');
 check(legacyRich(html)?.html===html,'image_render_template');
 let out=html;const scope=new Set();
 let previous=0;
 for(const r of requirements){
  const id=ids.get(r.ordinal);
  check(int(r.ordinal,previous+1,10)&&typeof r.alt==='string'&&r.alt.length<=160&&!controls.test(r.alt)&&!unicode.test(r.alt)&&typeof r.marker==='string'&&/^\[Legacy image pending [0-9a-f]{32}\]$/.test(r.marker)&&int(id,1,Number.MAX_SAFE_INTEGER)&&!scope.has(id)&&out.split('<span>'+r.marker+'</span>').length===2,'image_render_mapping');
  previous=r.ordinal;
  scope.add(id);out=out.replace('<span>'+r.marker+'</span>','<img src="/media/'+postId+'/'+id+'" alt="'+esc(r.alt)+'">');
 }
 const safe=sanitizeRich(out,{postId,ids:scope});
 check(safe&&(safe.html.match(/<img /g)||[]).length===requirements.length&&!safe.html.includes(markerPrefix),'image_render_invalid');
 return safe;
}
