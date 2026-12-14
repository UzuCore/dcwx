// Read-only historical presentation. Ordinary editor limits and CSP do not change.
import {parseFragment,type DefaultTreeAdapterTypes as Tree} from 'parse5';
import {digest,escapeHtml as e} from './security.ts';
import {rasterMime} from './images.ts';
import type {ArchiveMediaRow} from './legacy-archive.ts';
import {legacyPresentationClass} from './post-typography.ts';
const namespace='http://www.w3.org/1999/xhtml';
const tags=new Set('p br div strong b em i u s del sub sup blockquote pre code h1 h2 h3 h4 ul ol li table thead tbody tfoot tr th td a hr span time'.split(' '));
const voidTags=new Set(['br','hr']);
const emptyImageWrappers=new Set('p div span a strong em u s sub sup'.split(' '));
const dropped=new Set('script style iframe object embed svg math template noscript title textarea select button input video audio picture source form link meta base'.split(' '));
// Fixed, measured source presentation vocabulary. Never emit source CSS,
// classes, DOM identifiers, event handlers or untrusted inline styles.
const styles:Readonly<Record<string,string>>=Object.freeze({
 'font-size:16pt':'legacy-size-16','font-size:14pt':'legacy-size-14','font-size:14.6667px':'legacy-size-11','font-size:18pt':'legacy-size-18','font-size:8pt':'legacy-size-8',
 'color:#f1c40f':'legacy-color-yellow','color:#ffffff':'legacy-color-white','color:#1807ff':'legacy-color-blue','color:#ff0000':'legacy-color-red',
 'background-color:#000000':'legacy-bg-black','text-decoration:underline':'legacy-underline',
 "font-family:'noto sans kr', sans-serif":'legacy-font-sans'
});
export type LegacySourceBody={source_body:string;source_format:string};
export function legacySourceLocation(path:string,query:URLSearchParams){
 if(path!=='/bbs/board.php')return null;
 if(query.getAll('bo_table').length!==1||query.getAll('wr_id').length>1)return null;
 const board=query.get('bo_table')??'',id=query.get('wr_id')??'';
 if(!/^[a-z][a-z0-9_]{1,39}$/.test(board)||id&&!/^[1-9]\d{0,9}$/.test(id))return null;
 return {board,id};
}
function safeHref(raw:string){
 const s=raw.trim();if(s.length>2048||/[\u0000-\u0020\u007f\\]/.test(s))return '';
 try{
  const u=new URL(s,'https://dcwx.org');
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password)return '';
  if(['dcwx.org','www.dcwx.org'].includes(u.hostname)&&!u.port){
   const old=legacySourceLocation(u.pathname,u.searchParams);
   if(old)return '/bbs/board.php?'+new URLSearchParams({bo_table:old.board,...(old.id?{wr_id:old.id}:{})});
   // Do not turn arbitrary historical local paths into current-site routes.
   return s.startsWith('http://')||s.startsWith('https://')?u.href:'';
  }
  return /^https?:\/\//i.test(s)?u.href:'';
 }catch{return ''}
}
function presentationAttrs(n:Tree.Element,inTable:boolean){
 const classes=new Set<string>();let attrs='';
 for(const a of n.attrs){
  if(a.namespace)continue;
  if(a.name==='style'&&a.value.length<=512)for(const item of a.value.split(';')){
   const i=item.indexOf(':');if(i<0)continue;
   const k=item.slice(0,i).trim().toLowerCase()+':'+item.slice(i+1).trim().toLowerCase(),c=styles[k];if(c&&legacyPresentationClass(c,inTable))classes.add(c);
  }
  if(a.name==='align'&&['left','center','right','justify'].includes(a.value))classes.add('legacy-align-'+a.value);
  if(a.name==='dir'&&['ltr','rtl','auto'].includes(a.value))attrs+=' dir="'+a.value+'"';
  if(n.tagName==='a'&&a.name==='href'){const href=safeHref(a.value);if(href)attrs+=' href="'+e(href)+'" rel="nofollow ugc noopener noreferrer"';}
  if(['td','th'].includes(n.tagName)&&['colspan','rowspan'].includes(a.name)&&/^[1-9]\d?$/.test(a.value)&&Number(a.value)<=20)attrs+=' '+a.name+'="'+a.value+'"';
  if(n.tagName==='ol'&&a.name==='start'&&/^[1-9]\d{0,3}$/.test(a.value))attrs+=' start="'+a.value+'"';
  if(n.tagName==='th'&&a.name==='scope'&&['row','col','rowgroup','colgroup'].includes(a.value))attrs+=' scope="'+a.value+'"';
 }
 return attrs+(classes.size?' class="'+[...classes].join(' ')+'"':'');
}
export async function restoreLegacyPresentation(postId:number,original:LegacySourceBody,rows:readonly ArchiveMediaRow[]):Promise<string|null>{
 const raw=original.source_body;
 if(typeof raw!=='string'||raw.length>131072||!['html1','html2','text'].includes(original.source_format))return null;
 const images=rows.filter(r=>r.kind==='image').sort((a,b)=>a.ordinal-b.ordinal);
 if(images.length>100||images.some((r,i)=>r.ordinal!==i+1))return null;
 if(original.source_format==='text')return images.length?null:e(raw);
 const tree=parseFragment(raw,{scriptingEnabled:true}),out:string[]=[],checks:{src:string;expected:string}[]=[];
 let nodes=0,ordinal=0,omitted=0,failed=false;
 function walk(n:Tree.Node,depth:number,inTable=false){
  if(failed||++nodes>4096||depth>48){failed=true;return}
  if(n.nodeName==='#text'&&'value'in n){out.push(e(n.value));return}
  if(!('tagName'in n)||n.namespaceURI!==namespace||dropped.has(n.tagName))return;
  if(n.tagName==='img'){
   const r=images[ordinal++],src=n.attrs.find(a=>a.name==='src'&&!a.namespace)?.value;
   if(!r||typeof src!=='string'||!r.source_url_sha256||!/^[a-f0-9]{64}$/.test(r.source_url_sha256)){failed=true;return}
   checks.push({src,expected:r.source_url_sha256});
   // Keep the original ordinal/hash check even when the image is omitted.
   // Never put a broken image, its alt text or a placeholder into the post.
   if(!r.available||!rasterMime(r.image_mime)){omitted++;return}
   const alt=e((r.alt||'본문 이미지').slice(0,160));
   const width=n.attrs.find(a=>a.name==='width'&&!a.namespace)?.value;
   const size=width&&/^[1-9]\d{0,4}$/.test(width)&&Number(width)<=16384?' width="'+width+'"':'';
   const path=r.inline_id!==null?'/media/'+postId+'/'+r.inline_id:'/archive-image/'+postId+'/'+r.id;
   out.push('<img src="'+path+'" alt="'+alt+'"'+size+' loading="lazy" decoding="async">');return;
  }
  const tag=n.tagName==='h1'?'h2':n.tagName==='b'?'strong':n.tagName==='i'?'em':n.tagName==='del'?'s':n.tagName;
  const tableContext=inTable||tag==='table';
  if(tags.has(n.tagName)){
   const start=out.length,priorOmitted=omitted;
   out.push('<'+tag+presentationAttrs(n,tableContext)+'>');if(voidTags.has(tag))return;
   for(const c of n.childNodes)walk(c,depth+1,tableContext);
   // Remove only wrappers emptied by omitted images; keep intentional
   // whitespace, content-bearing wrappers and structural list/table cells.
   if(omitted>priorOmitted&&emptyImageWrappers.has(tag)&&/^(?:\s|<br>)*$/.test(out.slice(start+1).join(''))){out.length=start;return}
   out.push('</'+tag+'>');
  }
  else for(const c of n.childNodes)walk(c,depth+1,tableContext);
 }
 for(const n of tree.childNodes)walk(n,0);
 if(failed||ordinal!==images.length)return null;
 // Exact source URL hash association is mandatory; never load a source URL.
 const matches=await Promise.all(checks.map(async x=>await digest(x.src)===x.expected));
 if(matches.some(x=>!x))return null;
 const html=out.join('');return html.length<=262144?html:null;
}
