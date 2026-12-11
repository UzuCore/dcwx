import {escapeHtml as e} from './security';
import {uiIcon} from './ui-icons';
import {ENGINE_VERSION} from './version';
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
export function table(headers:string[],rows:string[][]){return '<div class="table-wrap" role="region" aria-label="데이터 표" tabindex="0"><table><thead><tr>'+headers.map(h=>'<th>'+e(h)+'</th>').join('')+'</tr></thead><tbody>'+ (rows.length?rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="'+headers.length+'" class="empty">등록된 항목이 없습니다.</td></tr>')+'</tbody></table></div>';}
export function layout(title:string,body:string,viewer:Viewer|null,csrf:string,site:string,boards:Pick<Board,'slug'|'name'>[],admin=false,path='',trash=false,menus:{title:string;href:string}[]=[]){
 type Item=[string,string,string];
 type Section=[string,Item[]];
 const auth=['/login','/register','/account/recover'].includes(path);
 const current=(url:string)=>url==='/'||url==='/admin'||url==='/account'?path===url:url==='/admin/posts?trash=1'?path==='/admin/posts'&&trash:url==='/admin/posts'?path.startsWith(url)&&!trash:path===url||path.startsWith(url+'/');
 const navLink=([url,label,icon]:Item,active=current(url))=>'<a href="'+e(url)+'"'+(active?' class="active" aria-current="page"':'')+'>'+uiIcon(icon)+'<span>'+e(label)+'</span></a>';
 const accountItems:Item[]=[['/account','회원정보','user'],['/account/scraps','스크랩','bookmark'],['/account/points','포인트','points'],['/account/messages','쪽지','message'],['/account/notifications','알림','bell'],['/account/password','비밀번호 변경','lock']];
 const sections:Section[]=[
  ['운영',[['/admin','대시보드','dashboard'],['/admin/settings','환경설정','settings'],['/admin/storage','파일·비용 관리','storage'],['/admin/stats','방문·활동 통계','stats'],['/admin/backup','백업·복구','backup'],['/admin/audit','운영 기록','audit']]],
  ['콘텐츠',[['/admin/home','메인 페이지 구성','home'],['/admin/site-content','사이트 콘텐츠','page']]],
  ['회원',[['/admin/users','회원관리','users'],['/admin/points','포인트 관리','points']]],
  ['게시판',[['/admin/groups','게시판 그룹','folder'],['/admin/boards','게시판관리','boards'],['/admin/posts','게시글 관리','post'],['/admin/posts?trash=1','휴지통','trash']]]
 ];
 const logo='<a href="/" class="brand"><span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><path d="M8 5h11l6 6v15H8z" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M13 12h7m-7 5h7m-7 5h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span><span class="brand-text">'+e(site)+'<small>'+ (site==='CloudBoard'?'커뮤니티':'CloudBoard') +'</small></span></a>';
 const top:Item[]=[['/','홈','home'],...(boards.length?[['/board/'+boards[0].slug,'게시판','boards'] as Item]:[]),['/search','통합 검색','search'],...(viewer?.role==='admin'?[['/admin','관리자','dashboard'] as Item]:[])];
 const publicTop:Item[]=[['/','홈','home'],...boards.map(b=>['/board/'+b.slug,b.name,'boards'] as Item),...menus.map(m=>[m.href,m.title,'page'] as Item),['/search','통합 검색','search'],...(viewer?.role==='admin'?[['/admin','관리자','dashboard'] as Item]:[])];
 const topNav='<nav aria-label="주 메뉴"><div class="'+(admin?'nav-pill':'public-nav')+'">'+(admin?top:publicTop).map(item=>navLink(item,admin?(item[0]==='/admin'||(item[2]==='boards'?path.startsWith('/board/'):current(item[0]))):current(item[0]))).join('')+'</div></nav>';
 const modeToggle=admin?'<button type="button" class="icon-button appearance-toggle" id="cb-appearance" aria-label="라이트 모드" aria-pressed="false" title="라이트 모드 전환" hidden><span class="mode-sun">'+uiIcon('sun')+'</span><span class="mode-moon">'+uiIcon('moon')+'</span></button>':'';
 const account=viewer?'<div class="account">'+modeToggle+'<a class="icon-button" href="/account/notifications" aria-label="알림" title="알림">'+uiIcon('bell')+'</a><details class="account-menu"><summary class="account-trigger"><span class="avatar">'+uiIcon('user')+'</span><span class="account-name">'+e(viewer.display_name)+'</span>'+uiIcon('arrow')+'</summary><div class="account-panel"><div class="account-panel-heading">'+e(viewer.display_name)+' 님</div>'+accountItems.map(i=>navLink(i)).join('')+form('/logout',csrf,button('로그아웃'))+'</div></details></div>':'<div class="account">'+link('/login','로그인','btn secondary')+link('/register','회원가입','btn')+'</div>';
 const sidebar=!admin?'':'<aside aria-label="관리자 메뉴"><div class="section-title">관리자 콘솔</div><div class="sidebar-links">'+sections.filter(([,items])=>items.length).map(([label,items])=>'<div class="admin-nav-group"><div class="admin-nav-label">'+e(label)+'</div>'+items.map(i=>navLink(i)).join('')+'</div>').join('')+'</div><div class="sidebar-footer"><span class="brand-mark small" aria-hidden="true">'+uiIcon('boards')+'</span><span><strong>'+e(site)+'</strong><small>'+(site==='CloudBoard'?'커뮤니티':'CloudBoard')+'</small></span></div></aside>';
 return '<!doctype html><html lang="ko" data-ui="'+(admin?'admin':'public')+'" data-mode="'+(admin?'dark':'light')+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="'+(admin?'dark light':'light')+'"><title>'+e(title)+' · '+e(site)+'</title>'+(admin?'<script src="/appearance.js?v=1"></script>':'')+'<link rel="stylesheet" href="/style.css?v=console-3">'+(admin?'<link rel="stylesheet" href="/admin.css?v=1">':'')+'</head><body><a class="skip-link" href="#main-content">본문으로 이동</a><header><div class="header-inner">'+logo+topNav+account+'</div></header><div class="shell '+(admin?'admin':auth?'narrow':'public-shell')+'">'+sidebar+'<main id="main-content"><div class="crumb">'+link(admin?'/admin':'/',admin?'관리자':'홈')+' <span aria-hidden="true">/</span> '+e(title)+'</div><h1>'+e(title)+'</h1>'+body+'</main></div><footer>'+e(site)+' · Powered by CloudBoard '+ENGINE_VERSION+'</footer></body></html>';
}
