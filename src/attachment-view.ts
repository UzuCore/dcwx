import {escapeHtml as e} from './security.ts';
import {button,form,input,link,table} from './views.ts';
import type {ArchiveMediaRow} from './legacy-archive.ts';
import type {AttachmentListRow} from './storage.ts';

// Both imported and newly uploaded files are attachments to the same post.
// Keep their original storage identities, verified receipts and deletion
// semantics. Never duplicate R2 objects or charge imported bytes twice.
export function attachmentRows(files:readonly AttachmentListRow[],originals:readonly ArchiveMediaRow[],url:string,csrf:string,options:{download:boolean;manage:boolean;manageOriginal:boolean;heldAdmin?:boolean;postId?:number}){
 const edit=(path:string,description:string)=>'<details><summary>설명 수정</summary>'+form(path+'/description',csrf,input('설명','description',description,'text','maxlength="200"')+button('저장'))+'</details>'+form(path+'/delete',csrf,button('삭제'));
 const originalRows=originals.filter(f=>f.kind==='file'&&(!f.hidden||options.manageOriginal)).map(f=>{
  const path=url+'/archive/'+f.id;
  const name=f.hidden?e(f.name)+' · 삭제됨':!f.available?e(f.name)+' · 원본 미확보':options.download?link(options.heldAdmin?'/admin/posts/'+options.postId+'/original-file/'+f.id:path,f.name):e(f.name);
  return [name+(f.description?'<p class="muted">'+e(f.description)+'</p>':''),f.bytes==null?'—':e(f.bytes.toLocaleString('ko-KR')+' B'),options.manageOriginal?(f.hidden?form(path+'/restore',csrf,button('복원')):edit(path,f.description||'')):''];
 });
 const normalRows=files.map(f=>{
  const path=url+'/attachments/'+f.id;
  return [(options.download?link(path,f.name):e(f.name))+(f.description?'<p class="muted">'+e(f.description)+'</p>':''),e(f.bytes.toLocaleString('ko-KR')+' B')+(f.download_count>0?' · 전달 '+e(f.download_count):''),options.manage?edit(path,f.description):''];
 });
 return [...originalRows,...normalRows];
}
export function attachmentTable(rows:string[][]){
 const managed=rows.some(row=>!!row[2]);
 return table(managed?['파일명','용량','관리']:['파일명','용량'],managed?rows:rows.map(row=>row.slice(0,2)));
}
