// Offline HTML subset. Reuse the live renderer's sanitizer, but hold unsupported
// markup instead of silently dropping media, attributes or text.
import {parseFragment,serialize} from 'parse5';
import {sanitizeRich,MAX_RICH_LENGTH} from '../src/editor.ts';
const tags=new Set('p br div strong b em i u s del sub sup blockquote pre code h2 h3 h4 ul ol li table thead tbody tfoot tr th td a hr span'.split(' '));
const namespace='http://www.w3.org/1999/xhtml';
const controls=/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const badUnicode=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
const rel='nofollow ugc noopener noreferrer';
export function legacyRich(raw,{autoBreak=false}={}){
 if(typeof raw!=='string'||raw.length>MAX_RICH_LENGTH||controls.test(raw)||badUnicode.test(raw))return null;
 const input=raw.replace(/\r\n?/g,'\n');
 // Some document-level tags are ignored by a fragment parser.
 for(const m of input.matchAll(/<\/?([A-Za-z][A-Za-z0-9:_-]*)\b/g))if(!tags.has(m[1].toLowerCase()))return null;
 if(/<!|<\?/.test(input))return null;
 // HTML2's newline expansion is supported for simple markup. Do not change
 // whitespace within tag attributes, preformatted text or table structures.
 if(autoBreak&&input.includes('\n')&&/<(?:table|pre|code)\b/i.test(input))return null;
 let errors=false,count=0;
 const inspect=(html,checkMarkupNewlines=false)=>{
  const tree=parseFragment(html,{sourceCodeLocationInfo:checkMarkupNewlines,onParseError:()=>{errors=true},scriptingEnabled:true});
  function visit(node,depth){
   if(++count>4000||depth>48||errors)return false;
   if(node.nodeName==='#text')return !controls.test(node.value)&&!badUnicode.test(node.value)&&!/\{이미지\s*:/i.test(node.value);
   if(!node.tagName||node.namespaceURI!==namespace||!tags.has(node.tagName))return false;
   if(checkMarkupNewlines){
    const loc=node.sourceCodeLocation;
    for(const tag of [loc?.startTag,loc?.endTag])if(tag&&html.slice(tag.startOffset,tag.endOffset).includes('\n'))return false;
   }
   for(const attr of node.attrs){
    if(attr.namespace||controls.test(attr.value)||badUnicode.test(attr.value))return false;
    if(node.tagName==='a'&&attr.name==='href'){
     // Relative paths and fragment links can change meaning on the new site.
     if(attr.value!==attr.value.trim()||attr.value.length>2048||!/^https?:\/\//i.test(attr.value)||/[\u0000-\u0020\u007f\\]/.test(attr.value))return false;
     try{const u=new URL(attr.value);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)return false}catch{return false}
    }else if(node.tagName==='a'&&attr.name==='rel'&&attr.value===rel){}
    else if(['td','th'].includes(node.tagName)&&['colspan','rowspan'].includes(attr.name)&&/^[1-9]\d?$/.test(attr.value)&&Number(attr.value)<=20){}
    else return false;
   }
   return node.childNodes.every(c=>visit(c,depth+1));
  }
  return !errors&&tree.childNodes.every(c=>visit(c,0));
 };
 if(!inspect(input,autoBreak))return null;
 const html=autoBreak?input.replace(/\n/g,'<br>'):input;
 if(html!==input){count=0;if(html.length>MAX_RICH_LENGTH||!inspect(html))return null}
 const rich=sanitizeRich(html);
 if(!rich||controls.test(rich.text)||badUnicode.test(rich.text))return null;
 // Canonical form must be stable under the actual renderer.
 const verified=sanitizeRich(rich.html);
 if(!verified||verified.html!==rich.html||verified.text!==rich.text)return null;
 return rich;
}

// Explicit offline-only normalization of simple presentation markup. Never
// strip an unknown attribute or a visibility-changing CSS property. This
// changes typography/direction metadata and link behavior, so callers must
// keep the original and request this mode explicitly.
export function legacyRichPresentation(raw,{autoBreak=false}={}){
 const strict=legacyRich(raw,{autoBreak});if(strict)return {...strict,changes:[]};
 if(typeof raw!=='string'||raw.length>MAX_RICH_LENGTH||controls.test(raw)||badUnicode.test(raw)||/<!|<\?/.test(raw)||autoBreak&&/[\r\n]/.test(raw))return null;
 for(const m of raw.matchAll(/<\/?([A-Za-z][A-Za-z0-9:_-]*)\b/g))if(!tags.has(m[1].toLowerCase())&&m[1].toLowerCase()!=='h1')return null;
 let failed=false,nodes=0;
 const tree=parseFragment(raw,{onParseError:()=>{failed=true},scriptingEnabled:true}),changes=new Set();
 const classSafe=v=>v.length<=200&&/^[A-Za-z0-9_ -]+$/.test(v)&&!/(?:hidden|hide|spoiler|collapse|invisible|sr-only|visually-hidden|screen-reader|offscreen)/i.test(v);
 function styleSafe(value){
  if(!value||value.length>512||/[{}\\]/.test(value)||/\/\*|url\s*\(|var\s*\(|expression\s*\(|!important/i.test(value))return false;
  const seen=new Set();
  for(const item of value.split(';')){
   if(!item.trim())continue;
   const m=/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i.exec(item);if(!m)return false;
   const name=m[1].toLowerCase(),v=m[2];
   if(seen.has(name))return false;seen.add(name);
   if(name==='font-family'){
    if(!/^[\p{L}\p{N} _,'"-]{1,160}$/u.test(v))return false;
   }else if(name==='font-size'){
    if(!/^(?:[1-9]\d?(?:\.\d{1,4})?(?:px|pt)|(?:0\.[1-9]\d?|[1-3](?:\.\d{1,2})?)em|(?:[5-9]\d|1\d\d|200)%)$/i.test(v))return false;
   }else if(name==='color'||name==='background-color'){
    if(!/^(?:#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]{3,20}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\))$/i.test(v)||/transparent|inherit|initial|unset|revert/i.test(v))return false;
   }else if(name==='text-decoration'){
    if(v!=='underline')return false;
   }else return false;
  }
  if(!seen.size)return false;
  for(const n of seen)changes.add('style:'+n);
  return true;
 }
 function walk(n,depth){
  if(failed||++nodes>4000||depth>48){failed=true;return}
  if(n.nodeName==='#text'){if(controls.test(n.value)||badUnicode.test(n.value))failed=true;return}
  if(!n.tagName||n.namespaceURI!==namespace||!tags.has(n.tagName)&&n.tagName!=='h1'){failed=true;return}
  if(n.tagName==='h1'){n.tagName=n.nodeName='h2';changes.add('heading-h1-to-h2')}
  const attrs=[];
  for(const a of n.attrs){
   if(a.namespace||controls.test(a.value)||badUnicode.test(a.value)){failed=true;return}
   if(n.tagName==='a'&&a.name==='rel'){
    const tokens=a.value.trim().split(/\s+/);
    if(!tokens.length||!tokens.every(t=>['nofollow','ugc','noopener','noreferrer'].includes(t))){failed=true;return}
    if(a.value!==rel)changes.add('link-rel');attrs.push({...a,value:rel});
   }else if(n.tagName==='a'&&a.name==='target'&&a.value==='_blank'){changes.add('link-target')}
   else if(a.name==='dir'&&a.value==='ltr'){changes.add('direction-ltr')}
   else if(n.tagName==='th'&&a.name==='scope'&&['row','col'].includes(a.value)){changes.add('table-header-scope')}
   else if(['p','span','div','h2','h3','h4','ul','ol','li'].includes(n.tagName)&&a.name==='class'&&classSafe(a.value)){changes.add('presentation-class')}
   else if(n.tagName==='ol'&&a.name==='start'&&a.value==='1'){changes.add('default-list-start')}
   else if(['p','span','a','li'].includes(n.tagName)&&a.name==='style'&&styleSafe(a.value)){}
   else attrs.push(a);
  }
  n.attrs=attrs;
  for(const c of n.childNodes)walk(c,depth+1);
 }
 for(const n of tree.childNodes)walk(n,0);
 if(failed||!changes.size)return null;
 const rich=legacyRich(serialize(tree),{autoBreak});return rich?{...rich,changes:[...changes].sort()}:null;
}
