// Offline HTML subset. Reuse the live renderer's sanitizer, but hold unsupported
// markup instead of silently dropping media, attributes or text.
import {parseFragment} from 'parse5';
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
