import {escapeHtml as e} from './security';
import type {BoardOptions} from './community';
export type Viewer={id:number;username:string;display_name:string;role:'admin'|'member';level:number;active:number};
export type Board=BoardOptions & {id:number;slug:string;group_id:number;name:string;description:string;skin:string;categories:string;page_size:number;list_level:number;read_level:number;write_level:number;comment_level:number;download_level:number;enabled:number;sort_order:number};
export const csrfField=(token:string)=>'<input type="hidden" name="csrf" value="'+e(token)+'">';
export const input=(label:string,name:string,value:unknown='',type='text',extra='')=>'<label>'+e(label)+'<input name="'+e(name)+'" type="'+e(type)+'" value="'+e(value)+'" '+extra+'></label>';
export const area=(label:string,name:string,value:unknown='',extra='')=>'<label>'+e(label)+'<textarea name="'+e(name)+'" '+extra+'>'+e(value)+'</textarea></label>';
export const select=(label:string,name:string,options:[string|number,string][],value:unknown)=>'<label>'+e(label)+'<select name="'+e(name)+'">'+options.map(([v,l])=>'<option value="'+e(v)+'" '+(String(v)===String(value)?'selected':'')+'>'+e(l)+'</option>').join('')+'</select></label>';
export const button=(s:string)=>'<button type="submit">'+e(s)+'</button>';
export const form=(action:string,csrf:string,body:string)=>'<form method="post" action="'+e(action)+'">'+csrfField(csrf)+body+'</form>';
export const link=(url:string,title:string,cls='')=>'<a class="'+e(cls)+'" href="'+e(url)+'">'+e(title)+'</a>';
const dateFormatter=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
export const fmtDate=(n:number)=>dateFormatter.format(new Date(n*1000));
export function table(headers:string[],rows:string[][]){return '<div class="table-wrap"><table><thead><tr>'+headers.map(h=>'<th>'+e(h)+'</th>').join('')+'</tr></thead><tbody>'+ (rows.length?rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="'+headers.length+'" class="empty">등록된 항목이 없습니다.</td></tr>')+'</tbody></table></div>';}
export function layout(title:string,body:string,viewer:Viewer|null,csrf:string,site:string,boards:Board[],admin=false){
 const nav=boards.map(b=>link('/board/'+b.slug,b.name)).join('');
 const sidebar=admin?'<aside><div class="section-title">관리자 메뉴</div>'+[['/admin','대시보드'],['/admin/settings','환경설정'],['/admin/users','회원관리'],['/admin/groups','게시판 그룹'],['/admin/boards','게시판관리'],['/admin/posts','게시글 관리'],['/admin/posts?trash=1','휴지통'],['/admin/points','포인트 관리'],['/admin/storage','파일·비용 관리'],['/admin/audit','운영 기록']].map(([u,t])=>link(u,t)).join('')+'</aside>':'';
 return '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+e(title)+' · '+e(site)+'</title><link rel="stylesheet" href="/style.css"></head><body><header><div class="header-inner">'+link('/',site,'brand')+'<span class="tag">CloudBoard</span><div class="account">'+(viewer?e(viewer.display_name)+' 님 '+(viewer.role==='admin'?link('/admin','관리자'):'')+link('/account','회원정보')+link('/account/scraps','스크랩')+link('/account/points','포인트')+link('/account/messages','쪽지')+link('/account/notifications','알림')+link('/account/password','비밀번호 변경')+form('/logout',csrf,button('로그아웃')):link('/login','로그인')+link('/register','회원가입'))+'</div></div></header><nav><div>'+link('/','홈')+nav+'</div></nav><div class="shell '+(admin?'admin':'')+'">'+sidebar+'<main><div class="crumb">'+link(admin?'/admin':'/',admin?'관리자':'홈')+' / '+e(title)+'</div><h1>'+e(title)+'</h1>'+body+'</main></div><footer>'+e(site)+' · Powered by CloudBoard 0.6.0</footer></body></html>';
}
