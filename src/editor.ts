import {parseFragment, type DefaultTreeAdapterTypes as Tree} from 'parse5';
import {escapeHtml as e} from './security.ts';
import {mediaPath} from './images.ts';
import {composeMediaPath} from './compose-uploads.ts';
export const MAX_RICH_LENGTH=50000;
export const MAX_TEXT_LENGTH=20000;
export const EDITOR_VERSION='8.11.1';
const allowed=new Set('p br div strong b em i u s del sub sup blockquote pre code h2 h3 h4 ul ol li table thead tbody tfoot tr th td a hr span'.split(' '));
const dropped=new Set('script style iframe object embed svg math template noscript title textarea select button input video audio img picture source form link meta base'.split(' '));
const block=new Set('p div blockquote pre h2 h3 h4 ul ol li table thead tbody tfoot tr th td'.split(' '));
const voidTags=new Set(['br','hr']);
const htmlNamespace='http://www.w3.org/1999/xhtml';
function href(value:string){
 const v=value.trim();
 if(v.length>2048||/[\u0000-\u0020\u007f\\]/.test(v))return '';
 if(/^https?:\/\//i.test(v)){try{const u=new URL(v);return (u.protocol==='https:'||u.protocol==='http:')&&!u.username&&!u.password?u.href:'';}catch{return '';}}
 if(v.startsWith('/')&&!v.startsWith('//'))return v;
 if(/^#[a-zA-Z0-9_-]+$/.test(v))return v;
 return '';
}
export type RichBody={html:string;text:string};
export type ImageScope={postId:number;ids:ReadonlySet<number>;archiveIds?:ReadonlySet<number>;legacy?:boolean;composeIds?:ReadonlySet<number>};
export type EditorImages={postId:number;uploadUrl?:string;composeId?:string;items:{id:number;name:string}[];archiveIds?:number[];legacy?:boolean};
const legacyClass=/^(?:legacy-size-(?:8|11|14|16|18)|legacy-color-(?:yellow|white|blue|red)|legacy-bg-black|legacy-underline|legacy-font-sans|legacy-align-(?:left|center|right|justify))$/;
export function sanitizeRich(raw:string,scope?:ImageScope):RichBody|null{
 if(raw.length>MAX_RICH_LENGTH)return null;
 const root=parseFragment(raw,{scriptingEnabled:true});
 let count=0,imageCount=0,failed=false;
 const out:string[]=[],text:string[]=[];
 function visit(node:Tree.Node,depth:number){
  if(++count>4000||depth>48){failed=true;return;}
  if(node.nodeName==='#text'&&'value' in node){out.push(e(node.value));text.push(node.value);return;}
  if(!('tagName' in node))return;
  if(node.namespaceURI!==htmlNamespace)return;
  if(node.tagName==='img'){
   const src=node.attrs.find(a=>a.name==='src'&&!a.namespace)?.value||'',match=/^\/(media|archive-image)\/([1-9]\d{0,15})\/([1-9]\d{0,15})$/.exec(src),staged=/^\/compose-media\/([1-9]\d{0,15})$/.exec(src);
   let imageSrc:string;
   if(staged&&scope?.composeIds){if(!scope.composeIds.has(Number(staged[1]))){failed=true;return;}imageSrc=composeMediaPath(Number(staged[1]));}
   else{if(!scope||!match||Number(match[2])!==scope.postId||!Number.isSafeInteger(Number(match[3]))||!(match[1]==='media'?scope.ids:scope.archiveIds)?.has(Number(match[3])))return;imageSrc=match[1]==='media'?mediaPath(scope.postId,Number(match[3])):'/archive-image/'+scope.postId+'/'+Number(match[3]);}
   if(++imageCount>(scope.legacy?100:10)){failed=true;return;}
   const alt=(node.attrs.find(a=>a.name==='alt'&&!a.namespace)?.value||'').slice(0,160);
   const width=scope.legacy?node.attrs.find(a=>a.name==='width'&&!a.namespace)?.value||'':'';
   const height=scope.legacy?node.attrs.find(a=>a.name==='height'&&!a.namespace)?.value||'':'';
   const dim=(name:string,v:string)=>/^[1-9]\d{0,3}$/.test(v)&&Number(v)<=4096?' '+name+'="'+v+'"':'';
   out.push('<img src="'+imageSrc+'" alt="'+e(alt)+'" loading="lazy" decoding="async"'+dim('width',width)+dim('height',height)+'>');
   text.push('\n[이미지'+(alt?': '+alt:'')+']\n');return;
  }
  if(dropped.has(node.tagName))return;
  const tag=node.tagName==='b'?'strong':node.tagName==='i'?'em':node.tagName==='del'?'s':node.tagName;
  if(allowed.has(tag)){
   let attrs='';
   if(scope?.legacy){
    const classes=(node.attrs.find(a=>a.name==='class'&&!a.namespace)?.value||'').split(/\s+/).filter(v=>legacyClass.test(v));
    if(classes.length)attrs+=' class="'+[...new Set(classes)].join(' ')+'"';
   }
   if(tag==='a'){
    const value=href(node.attrs.find(a=>a.name==='href'&&!a.namespace)?.value||'');
    if(value)attrs=' href="'+e(value)+'" rel="nofollow ugc noopener noreferrer"';
   }
   if(tag==='td'||tag==='th')for(const name of ['colspan','rowspan']){
    const v=node.attrs.find(a=>a.name===name&&!a.namespace)?.value||'';
    if(/^[1-9]\d?$/.test(v)&&Number(v)<=20)attrs+=' '+name+'="'+v+'"';
   }
   out.push('<'+tag+attrs+'>');
   if(voidTags.has(tag)){text.push('\n');return;}
   if(block.has(tag))text.push('\n');
   for(const c of node.childNodes){if(failed)break;visit(c,depth+1);}
   out.push('</'+tag+'>');
   if(block.has(tag))text.push('\n');
  }else for(const c of node.childNodes){if(failed)break;visit(c,depth+1);}
 }
 for(const node of root.childNodes){if(failed)break;visit(node,0);}
 if(failed)return null;
 const html=out.join(''),plain=text.join('').replace(/\n{3,}/g,'\n\n').trim();
 if(html.length>MAX_RICH_LENGTH||!plain.trim()||plain.length>MAX_TEXT_LENGTH)return null;
 return {html,text:plain};
}
export function renderBody(post:{body:string;body_html?:string|null},scope?:ImageScope){
 // Rich HTML is only written by sanitizeRich; re-validate to guard legacy/imported rows.
 return post.body_html?(sanitizeRich(post.body_html,scope)?.html??e(post.body)):e(post.body);
}
export function editorEnabled(env:{EDITOR_GPL?:string;EDITOR_PRIVATE?:string},admin=false){return env.EDITOR_GPL==='1'&&(env.EDITOR_PRIVATE!=='1'||admin);}
export function editorField(post:{body:string;body_html?:string|null}|undefined,enabled:boolean,images?:EditorImages,showLabel=true){
 const scope=images?editorImageScope(images):undefined;
 const html=post?.body_html?sanitizeRich(post.body_html,scope)?.html??null:null;
 const value=html??post?.body??'';
 return '<label>'+(showLabel?'내용':'')+'<textarea name="body" id="cb-post-body"'+(showLabel?'':' aria-label="내용"')+(images?' data-images="'+e(JSON.stringify(images))+'"':'')+' required maxlength="'+(html?MAX_RICH_LENGTH:MAX_TEXT_LENGTH)+'">'+e(value)+'</textarea></label><input type="hidden" name="body_format" id="cb-body-format" value="'+(html?'html':'text')+'">'+(enabled?'<p class="muted" id="cb-editor-status">에디터를 불러오는 중입니다. 실패하면 텍스트 입력을 사용할 수 있습니다.</p><p class="muted">TinyMCE Community · GPL · <a href="/open-source">라이선스 및 소스 코드</a></p><script src="/vendor/tinymce-8.11.1/tinymce.min.js" defer></script><script src="/raster-variant.js?v=3" defer></script><script src="/editor.js?v=console-7" defer></script>':html?'<p class="muted">현재 서식 편집기가 비활성화되어 HTML 원문을 표시합니다. 저장 시 서버 검증이 적용됩니다.</p>':'');
}
export const editorImageScope=(images:EditorImages):ImageScope=>({postId:images.postId,ids:new Set(images.items.map(x=>x.id)),archiveIds:images.archiveIds?new Set(images.archiveIds):undefined,legacy:images.legacy,...(images.composeId?{composeIds:new Set(images.items.map(x=>x.id))}:{})});
