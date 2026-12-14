import {escapeHtml as e} from './security.ts';
import {button,form,link} from './views.ts';
import type {ArchiveMediaRow} from './legacy-archive.ts';
import type {AttachmentListRow} from './storage.ts';

// Both imported and newly uploaded files are attachments to the same post.
// Keep their original storage identities, verified receipts and deletion
// semantics. Never duplicate R2 objects or charge imported bytes twice.
export function attachmentRows(files:readonly AttachmentListRow[],originals:readonly ArchiveMediaRow[],url:string,csrf:string,options:{download:boolean;manage:boolean;manageOriginal:boolean;heldAdmin?:boolean;postId?:number}){
 const remove=(path:string)=>form(path+'/delete',csrf,button('삭제'));
 const originalRows=originals.filter(f=>f.kind==='file'&&(!f.hidden||options.manageOriginal)).map(f=>{
  const path=url+'/archive/'+f.id;
  const name=f.hidden?e(f.name)+' · 삭제됨':!f.available?e(f.name)+' · 원본 미확보':options.download?link(options.heldAdmin?'/admin/posts/'+options.postId+'/original-file/'+f.id:path,f.name):e(f.name);
  return [name,f.bytes==null?'—':e(f.bytes.toLocaleString('ko-KR')+' B'),options.manageOriginal?(f.hidden?form(path+'/restore',csrf,button('복원')):remove(path)):''];
 });
 const normalRows=files.map(f=>{
  const path=url+'/attachments/'+f.id;
  return [options.download?link(path,f.name):e(f.name),e(f.bytes.toLocaleString('ko-KR')+' B')+(f.download_count>0?' · 전달 '+e(f.download_count):''),options.manage?remove(path):''];
 });
 return [...originalRows,...normalRows];
}
export function attachmentTable(rows:string[][]){
 const managed=rows.some(row=>!!row[2]);
 const headers=managed?['파일명','용량','관리']:['파일명','용량'];
 const cells=['name','size','manage'];
 const body=rows.map(row=>'<tr role="row">'+headers.map((_,i)=>'<td role="cell" data-attachment="'+cells[i]+'">'+(row[i]||'')+'</td>').join('')+'</tr>').join('');
 return '<div class="table-wrap attachment-list" role="region" aria-label="첨부파일 목록"><table role="table"><thead role="rowgroup"><tr role="row">'+headers.map(h=>'<th role="columnheader" scope="col">'+h+'</th>').join('')+'</tr></thead><tbody role="rowgroup">'+body+'</tbody></table></div>';
}
