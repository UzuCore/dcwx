import {escapeHtml as e} from './security.ts';
import {uiIcon} from './ui-icons.ts';
import {accountAvatarMarkup} from './profile-photo.ts';
import {ENGINE_VERSION} from './version.ts';
import {pageAssetFallbacks,type PageAssets} from './page-assets.ts';
import type {BoardOptions} from './community';
import type {AuthorPolicy} from './community-services';
export type Viewer={id:number;username:string;display_name:string;role:'admin'|'member';level:number;active:number;has_photo?:number;avatar_data?:string|null;avatar_mime?:string|null};
export type Board=BoardOptions & AuthorPolicy & {id:number;slug:string;group_id:number;name:string;description:string;skin:string;categories:string;page_size:number;list_level:number;read_level:number;write_level:number;comment_level:number;download_level:number;enabled:number;sort_order:number;legacy_live?:number;group_public?:number};
export const csrfField=(token:string)=>'<input type="hidden" name="csrf" value="'+e(token)+'">';
export const input=(label:string,name:string,value:unknown='',type='text',extra='')=>'<label>'+e(label)+'<input name="'+e(name)+'" type="'+e(type)+'" value="'+e(value)+'" '+extra+'></label>';
export const area=(label:string,name:string,value:unknown='',extra='')=>'<label>'+e(label)+'<textarea name="'+e(name)+'" '+extra+'>'+e(value)+'</textarea></label>';
export const select=(label:string,name:string,options:[string|number,string][],value:unknown)=>'<label>'+e(label)+'<select name="'+e(name)+'">'+options.map(([v,l])=>'<option value="'+e(v)+'" '+(String(v)===String(value)?'selected':'')+'>'+e(l)+'</option>').join('')+'</select></label>';
// Native form controls preserve the existing server-side values. Checkbox
// is POST-only: the hidden zero precedes the checked one, and the existing
// URLSearchParams/Object.fromEntries parser uses the final value.
export const checkOption=(label:string,name:string,value:unknown,hint='')=>'<label class="check-option"><input type="hidden" name="'+e(name)+'" value="0"><input type="checkbox" name="'+e(name)+'" value="1"'+(String(value)==='1'?' checked':'')+'><span>'+e(label)+(hint?'<small>'+e(hint)+'</small>':'')+'</span></label>';
export function radioOptions(label:string,name:string,options:[string|number,string][],value:unknown){
 const chosen=options.some(([v])=>String(v)===String(value))?String(value):String(options[0]?.[0]??'');
 return '<fieldset class="choice-field"><legend>'+e(label)+'</legend><div class="choice-options">'+options.map(([v,l])=>'<label class="radio-option"><input type="radio" name="'+e(name)+'" value="'+e(v)+'"'+(String(v)===chosen?' checked':'')+' required><span>'+e(l)+'</span></label>').join('')+'</div></fieldset>';
}
// Visible sections with anchors instead of independent forms: all settings
// still save atomically through the original endpoint and validation.
export function settingsSection(id:string,title:string,body:string,description=''){
 return '<section class="settings-section" id="'+e(id)+'" aria-labelledby="'+e(id)+'-title"><h2 id="'+e(id)+'-title">'+e(title)+'</h2>'+(description?'<p class="muted">'+e(description)+'</p>':'')+body+'</section>';
}
export function settingsNav(sections:readonly [string,string][]){
 return '<nav class="settings-jump" aria-label="설정 항목">'+sections.map(([id,label])=>link('#'+id,label)).join('')+'</nav>';
}
export const button=(s:string)=>'<button type="submit">'+e(s)+'</button>';
export const form=(action:string,csrf:string,body:string)=>'<form method="post" action="'+e(action)+'">'+csrfField(csrf)+body+'</form>';
export const link=(url:string,title:string,cls='')=>'<a class="'+e(cls)+'" href="'+e(url)+'">'+e(title)+'</a>';
const dateFormatter=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
export const fmtDate=(n:number)=>dateFormatter.format(n*1000);
export function table(headers:string[],rows:string[][],presentation?:'board'|'search'|'activity',highlight:readonly boolean[]=[]){
 if(!presentation){
  let cells='';for(let i=0;i<rows.length;i++){if(!(i in rows))continue;const r=rows[i];cells+='<tr>';for(let j=0;j<r.length;j++)if(j in r)cells+='<td>'+r[j]+'</td>';cells+='</tr>';}
  return '<div class="table-wrap" role="region" aria-label="데이터 표" tabindex="0"><table><thead><tr>'+headers.map(h=>'<th>'+e(h)+'</th>').join('')+'</tr></thead><tbody>'+(rows.length?cells:'<tr><td colspan="'+headers.length+'" class="empty">등록된 항목이 없습니다.</td></tr>')+'</tbody></table></div>';
 }
 // Explicit roles preserve table semantics in the mobile row layout.
 let cells='';for(let i=0;i<rows.length;i++){if(!(i in rows))continue;const r=rows[i];cells+='<tr role="row"'+(highlight[i]?' class="pinned-row"':'')+'>';for(let j=0;j<r.length;j++)if(j in r)cells+='<td role="cell" data-column="'+j+'">'+r[j]+'</td>';cells+='</tr>';}
 return '<div class="table-wrap community-table" data-table="'+presentation+'" role="region" aria-label="게시글 목록" tabindex="0"><table role="table"><thead role="rowgroup"><tr role="row">'+headers.map(h=>'<th role="columnheader" scope="col">'+e(h)+'</th>').join('')+'</tr></thead><tbody role="rowgroup">'+(rows.length?cells:'<tr role="row"><td role="cell" colspan="'+headers.length+'" class="empty">등록된 항목이 없습니다.</td></tr>')+'</tbody></table></div>';
}
export type AdminNavItem=[string,string,string];
export type AdminNavSection=[string,string,AdminNavItem[]];
export const adminSections:AdminNavSection[]=[
 ['site','환경 설정',[['/admin/settings','기본 환경 설정','settings'],['/admin/home','메인 페이지 구성','home'],['/admin/mail','메일 연동','mail'],['/admin/social','소셜 로그인','lock'],['/admin/password-reset','비밀번호 찾기','lock']]],
 ['boards','게시판 관리',[['/admin/boards','게시판 설정','boards'],['/admin/groups','게시판 그룹','folder'],['/admin/board-policy','작성 정책','settings'],['/admin/posts','게시글 관리','post'],['/admin/posts?trash=1','휴지통','trash']]],
 ['members','회원 관리',[['/admin/users','회원 목록','users'],['/admin/registration-policy','가입 정책','settings'],['/admin/profile-photos','프로필 사진','user'],['/admin/points','포인트 내역','points'],['/admin/point-expiry','포인트 유효기간','points'],['/admin/members-export','회원 내보내기','page']]],
 ['content','콘텐츠 관리',[['/admin/site-content','메뉴·배너·팝업·FAQ','page'],['/admin/polls','설문 관리','stats'],['/staff/inquiries','1:1 문의','message']]],
 ['access','권한·보안',[['/admin/group-access','그룹 접근','lock'],['/admin/permissions','게시판 권한 비교','matrix'],['/admin/staff','위임 권한','shield'],['/admin/staff-menus','메뉴 위임','shield'],['/admin/staff-items','항목별 위임','shield'],['/admin/staff-board-display','게시판 표시 위임','shield'],['/admin/reports','신고 관리','report'],['/admin/moderation','스팸·금지어','shield']]],
 ['insights','통계·분석',[['/admin/stats','방문·활동 통계','stats'],['/admin/views','조회수 집계','stats'],['/admin/popular-search','인기 검색어','search']]],
 ['system','유지보수',[['/admin/storage','파일·비용 관리','storage'],['/admin/thumbnails','썸네일 보관','page'],['/admin/backup','백업·복구','backup'],['/admin/audit','운영 기록','audit']]]
];
export function adminActiveSection(path:string,trash=false){
 const active=(url:string)=>url==='/admin/posts?trash=1'?path==='/admin/posts'&&trash:url==='/admin/posts'?path.startsWith(url)&&!trash:path===url||path.startsWith(url+'/');
 return adminSections.find(([, ,items])=>items.some(([url])=>active(url)))??null;
}
export function publicPageKind(path:string,auth=false,account=false){
 if(auth)return 'auth';
 if(account)return 'account';
 if(path==='/')return 'home';
 if(/^\/board\/[^/]+$/.test(path))return 'board';
 if(/^\/board\/[^/]+\/post\/\d+$/.test(path))return 'post';
 if(/^\/board\/[^/]+\/(?:write|post\/\d+\/(?:edit|guest\/edit))$/.test(path))return 'compose';
 if(path==='/search')return 'search';
 if(path.startsWith('/member/'))return 'profile';
 if(path.startsWith('/staff'))return 'staff';
 return 'general';
}
export function layout(title:string,body:string,viewer:Viewer|null,csrf:string,site:string,boards:Pick<Board,'slug'|'name'>[],admin=false,path='',trash=false,menus:{id?:number;title:string;href:string;parent_id?:number|null}[]=[],assets:PageAssets=pageAssetFallbacks,presenceEnabled=false){
 type Item=[string,string,string];
 const auth=['/login','/register','/account/recover','/account/withdrawn','/password-reset'].includes(path)||path.startsWith('/auth/')||path.startsWith('/register/');
 const current=(url:string)=>url==='/'||url==='/admin'||url==='/account'?path===url:url==='/latest'?path==='/latest'||path==='/latest-comments':url==='/admin/posts?trash=1'?path==='/admin/posts'&&trash:url==='/admin/posts'?path.startsWith(url)&&!trash:path===url||path.startsWith(url+'/');
 const navLink=([url,label,icon]:Item,active=current(url))=>'<a href="'+e(url)+'"'+(active?' class="active" aria-current="page"':'')+'>'+uiIcon(icon)+'<span>'+e(label)+'</span></a>';
 const onlineItems:Item[]=viewer?.role==='admin'?[['/account/online','접속자 현황','users']]:[];
 const accountItems:Item[]=[['/account','회원정보','user'],['/account/photo','프로필 사진','user'],['/account/scraps','스크랩','bookmark'],['/account/points','포인트','points'],['/account/messages','쪽지','message'],['/account/notifications','알림','bell'],...onlineItems,['/account/password','비밀번호 변경','lock'],['/account/reports','내 신고 내역','report'],['/account/inquiries','1:1 문의','message'],['/staff','위임 관리','shield']];
 const activeSection=adminActiveSection(path,trash);
 const dcwx=site.trim().toUpperCase()==='DCWX';
 const logo=!admin&&dcwx?'<a href="/" class="brand"><span class="brand-art" data-brand-relay data-brand-source="'+e(assets.brand)+'"><img class="dcwx-brand" src="'+e(assets.poster)+'" width="544" height="179" alt="'+e(site)+'" decoding="async" fetchpriority="high"></span></a>':'<a href="/" class="brand"><span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><path d="M8 5h11l6 6v15H8z" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M13 12h7m-7 5h7m-7 5h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span><span class="brand-text">'+e(site)+'<small>'+ (site==='CloudBoard'?'커뮤니티':'CloudBoard') +'</small></span></a>';
 const top:Item[]=[['/','홈','home'],...(viewer?.role==='admin'?[['/admin','관리자','dashboard'] as Item]:[])];
 const publicTop:Item[]=[...boards.map(b=>['/board/'+b.slug,b.slug==='notice'&&b.name==='공지사항'?'공지':b.slug==='free'&&b.name==='자유게시판'?'자게':b.name,'boards'] as Item),...menus.filter(m=>!m.parent_id).map(m=>[m.href,m.title,'page'] as Item),['/latest','최근글','message'],['/search','통합 검색','search'],...(viewer?.role==='admin'?[['/admin','관리자','dashboard'] as Item]:[])];
 const topNav='<nav aria-label="주 메뉴"><div class="'+(admin?'nav-pill':'public-nav')+'">'+(admin?top:publicTop).map(item=>navLink(item,admin?(item[0]==='/admin'||(item[2]==='boards'?path.startsWith('/board/'):current(item[0]))):current(item[0]))).join('')+'</div></nav>';
 const menuGroups=admin?'':menus.filter(m=>!m.parent_id&&menus.some(x=>x.parent_id===m.id)).map(m=>'<details class="menu-branch"><summary>'+e(m.title)+'</summary><div class="menu-children">'+menus.filter(x=>x.parent_id===m.id).map(x=>navLink([x.href,x.title,'page'])).join('')+'</div></details>').join('');
 const modeToggle='<button type="button" class="icon-button appearance-toggle" id="cb-appearance" aria-label="라이트 모드" aria-pressed="false" title="라이트 모드 전환" hidden><span class="mode-sun">'+uiIcon('sun')+'</span><span class="mode-moon">'+uiIcon('moon')+'</span></button>';
 const account=viewer?'<div class="account">'+modeToggle+'<a class="icon-button" href="/account/notifications" aria-label="알림" title="알림">'+uiIcon('bell')+'</a><details class="account-menu"><summary class="account-trigger"><span class="avatar">'+(accountAvatarMarkup(viewer.avatar_data,viewer.avatar_mime)||uiIcon('user'))+'</span><span class="account-name">'+e(viewer.display_name)+'</span>'+uiIcon('arrow')+'</summary><div class="account-panel"><div class="account-panel-heading">'+e(viewer.display_name)+' 님</div>'+accountItems.map(i=>navLink(i)).join('')+form('/logout',csrf,button('로그아웃'))+'</div></details></div>':'<div class="account">'+modeToggle+link('/login','로그인','btn secondary')+link('/register','회원가입','btn')+'</div>';
 const sidebar=!admin?'':'<aside aria-label="관리자 메뉴"><div class="section-title">관리자 콘솔</div><div class="sidebar-links">'+navLink(['/admin','대시보드','dashboard'])+adminSections.map(([key,label,items])=>'<details class="admin-nav-group"'+(activeSection?.[0]===key?' open':'')+'><summary class="admin-nav-label">'+e(label)+'</summary><div class="admin-nav-items">'+items.map(i=>navLink(i)).join('')+'</div></details>').join('')+'</div><div class="sidebar-footer"><span class="brand-mark small" aria-hidden="true">'+uiIcon('boards')+'</span><span><strong>'+e(site)+'</strong><small>'+(site==='CloudBoard'?'커뮤니티':'CloudBoard')+'</small></span></div></aside>';
 const sectionTrail=admin&&activeSection?'<span aria-hidden="true">/</span> <span>'+e(activeSection[1])+'</span> ':'';
 const accountPage=!admin&&!auth&&!!viewer&&(path==='/account'||path.startsWith('/account/'));
 const kind=publicPageKind(path,auth,accountPage);
 const board=boards.find(b=>path.startsWith('/board/'+b.slug+'/'));
 const publicTrail=board?'<span aria-hidden="true">/</span> '+link('/board/'+board.slug,board.name)+' ':accountPage&&path!=='/account'?'<span aria-hidden="true">/</span> '+link('/account','마이페이지')+' ':'';
 const accountGroups:[string,Item[]][]=[
  ['내 정보',[['/account','회원정보','user'],['/account/photo','프로필 사진','user'],['/account/password','비밀번호 변경','lock'],...(viewer?.role==='member'?[['/account/email','이메일 인증','mail'],['/account/social','소셜 로그인','lock']] as Item[]:[])]],
  ['내 활동',[['/account/scraps','스크랩','bookmark'],['/account/points','포인트','points'],['/account/messages','쪽지','message'],['/account/notifications','알림','bell'],['/account/reports','내 신고 내역','report'],...onlineItems,...(viewer?.role==='member'?[['/account/inquiries','1:1 문의','message']] as Item[]:[])]],
  ['설정',[['/account/communications','쪽지·알림 설정','settings'],...(viewer?.role==='member'?[['/account/mail-preferences','공지 메일 수신 설정','mail'],['/account/withdraw','회원 탈퇴','user']] as Item[]:[])]]
 ];
 const accountNav=accountPage?'<nav class="member-navigation" aria-label="마이페이지 메뉴">'+accountGroups.map(([label,items])=>'<div class="member-nav-group"><strong>'+e(label)+'</strong>'+items.map(i=>navLink(i)).join('')+'</div>').join('')+'</nav>':'';
 const mainBody=accountPage?'<div class="member-workspace">'+accountNav+'<div class="member-content">'+body+'</div></div>':body;
 const pageTitle='<div class="crumb">'+link(admin?'/admin':'/',admin?'관리자':'홈')+' '+(admin?sectionTrail:publicTrail)+'<span aria-hidden="true">/</span> '+e(title)+'</div><h1>'+e(title)+'</h1>';
 const crowd=!admin&&!auth,background=crowd?'<div class="public-crowd" aria-hidden="true" data-crowd-src="'+e(assets.crowd)+'"><canvas data-crowd-side="left" width="1" height="1"></canvas><canvas data-crowd-side="right" width="1" height="1"></canvas></div>':'';
 const favicon=dcwx?assets.brand:'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%2032%2032%22%3E%3Cpath%20fill=%22%23333%22%20d=%22M8%205h11l6%206v15H8z%22/%3E%3C/svg%3E';
 return '<!doctype html><html lang="ko" data-ui="'+(admin?'admin':'public')+'" data-mode="'+(admin?'dark':'light')+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="'+(admin?'dark light':'light dark')+'"><title>'+e(title)+' · '+e(site)+'</title>'+'<link rel="icon" type="image/svg+xml" href="'+e(favicon)+'"><script src="'+e(assets.appearance)+'"></script>'+'<link rel="alternate" type="application/rss+xml" title="RSS" href="/rss"><link rel="stylesheet" href="'+e(assets.style)+'">'+(admin?'<link rel="stylesheet" href="'+e(assets.admin)+'">':'')+'</head><body><a class="skip-link" href="#main-content">본문으로 이동</a>'+background+'<header><div class="header-inner">'+logo+(admin?topNav+account:account+topNav)+(menuGroups?'<div class="menu-branches" aria-label="하위 메뉴">'+menuGroups+'</div>':'')+'</div></header><div class="shell '+(admin?'admin':auth?'narrow':'public-shell')+'">'+sidebar+'<main id="main-content"'+(!admin?' data-page-kind="'+kind+'"':'')+'>'+(admin?pageTitle:'<div class="page-heading">'+pageTitle+'</div>')+mainBody+'</main></div><footer>'+e(site)+' · Powered by CloudBoard '+ENGINE_VERSION+(!admin&&presenceEnabled?' <a href="/online#presence-notice">접속 정보 안내</a>':'')+(!admin&&dcwx?'<button type="button" class="brand-motion-toggle" data-brand-motion-toggle hidden>로고 움직임 끄기</button>':'')+(crowd?'<button type="button" class="crowd-toggle" data-crowd-toggle hidden>배경 움직임 끄기</button>':'')+'</footer></body></html>';
}
