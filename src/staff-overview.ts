import {escapeHtml as e} from './security.ts';
import {form,button,link,table,select} from './views.ts';
import {groupMemberInput} from './group-access.ts';
import {faqEligible,pollEligible} from './staff-item-access.ts';
import {presentationEligible} from './board-presentation.ts';

export const staffMemberPath=(id:number)=>'/admin/staff/member/'+id;
export const staffMemberReturn=(fields:Record<string,string>,id:number,fallback:string)=>fields.return_to_member==='1'&&groupMemberInput(fields.user_id??'')===id?staffMemberPath(id):fallback;
export const staffMemberSql="SELECT id,username,display_name,level,active,withdrawn_at FROM users WHERE id=? AND role='member' AND id>0";
// Exact member-prefix lookups in the existing four grant tables. No new grants or policy.
export const staffMemberGrantsSql="SELECT 'service' AS family,g.capability AS kind,g.scope_id AS scope,'' AS permission,CASE g.capability WHEN 'board' THEN COALESCE((SELECT name FROM boards WHERE id=g.scope_id),'') WHEN 'group' THEN COALESCE((SELECT name FROM board_groups WHERE id=g.scope_id),'') ELSE '' END AS label FROM staff_grants g WHERE g.user_id=? UNION ALL SELECT 'menu',g.menu,0,'read','' FROM staff_menu_grants g WHERE g.user_id=? UNION ALL SELECT 'item',g.kind,g.item_id,g.permission,CASE g.kind WHEN 'faq' THEN COALESCE((SELECT title FROM site_content WHERE id=g.item_id),'') ELSE COALESCE((SELECT title FROM polls WHERE id=g.item_id),'') END FROM staff_item_grants g WHERE g.user_id=? UNION ALL SELECT 'display','board',g.board_id,g.permission,COALESCE((SELECT name FROM boards WHERE id=g.board_id),'') FROM staff_board_presentation_grants g WHERE g.user_id=? ORDER BY family,kind,scope,permission";
export const staffOverviewSql="WITH assigned AS (SELECT user_id,COUNT(*) AS n FROM staff_grants GROUP BY user_id UNION ALL SELECT user_id,COUNT(*) FROM staff_menu_grants GROUP BY user_id UNION ALL SELECT user_id,COUNT(*) FROM staff_item_grants GROUP BY user_id UNION ALL SELECT user_id,COUNT(*) FROM staff_board_presentation_grants GROUP BY user_id), totals AS (SELECT user_id,SUM(n) AS n FROM assigned GROUP BY user_id) SELECT u.id,u.username,u.display_name,u.active,t.n FROM totals t JOIN users u ON u.id=t.user_id WHERE u.role='member' AND u.id>? ORDER BY u.id LIMIT 51";
export type StaffMember={id:number;username:string;display_name:string;level:number;active:number;withdrawn_at:number|null};
export type StaffMemberGrant={family:'service'|'menu'|'item'|'display';kind:string;scope:number;permission:string;label:string};
export type StaffOverviewRow=Pick<StaffMember,'id'|'username'|'display_name'|'active'>&{n:number};
export type StaffTarget={id:number;name:string};
export type StaffGroup=StaffTarget&{members_only:number};
export const staffMemberGroupsSql="SELECT g.id,g.name,g.members_only FROM board_groups g JOIN group_members m ON m.group_id=g.id WHERE m.user_id=? ORDER BY g.id LIMIT 100";
export const staffTargetsSql=["SELECT id,name FROM boards ORDER BY id LIMIT 100","SELECT id,name FROM board_groups ORDER BY id LIMIT 100","SELECT f.id,f.title AS name FROM site_content f WHERE "+faqEligible()+" ORDER BY f.id LIMIT 100","SELECT p.id,p.title AS name FROM polls p WHERE "+pollEligible()+" ORDER BY p.id LIMIT 100","SELECT b.id,b.name FROM boards b WHERE "+presentationEligible()+" ORDER BY b.id LIMIT 100"];
const menus=[['storage','저장소 사용량'],['stats','방문 집계'],['polls','설문 운영 현황'],['content','사이트 콘텐츠 현황']] as [string,string][];
const kindNames:Record<string,string>={inquiry:'문의 답변',board:'게시판 공지',group:'그룹 공지',faq:'FAQ',poll:'설문',...Object.fromEntries(menus)};
const hidden=(name:string,value:unknown)=>'<input type="hidden" name="'+e(name)+'" value="'+e(value)+'">';
const options=(rows:StaffTarget[])=>rows.map(r=>[String(r.id),r.name+' (#'+r.id+')'] as [string,string]);
const confirm='<label><input type="checkbox" name="confirm" value="1" required> 지정한 범위의 권한을 부여합니다.</label>';
const paths={service:'/admin/staff',menu:'/admin/staff-menus',item:'/admin/staff-items',display:'/admin/staff-board-display'};
const familyNames={service:'문의·공지',menu:'운영 메뉴',item:'항목 관리',display:'게시판 표시'};
export function staffMemberMarkup(member:StaffMember,grants:StaffMemberGrant[],targets:StaffTarget[][],groups:StaffGroup[],csrf:string){
 const prefix=hidden('user_id',member.id)+hidden('return_to_member',1);
 const canGrant=member.active===1&&member.withdrawn_at===null;
 const grantForm=(path:string,fields:string)=>form(path,csrf,prefix+fields+confirm+button('권한 부여'));
 const scoped=(path:string,kind:string,rows:StaffTarget[],field:string,permissions?:[string,string][])=>rows.length?grantForm(path,hidden(path===paths.service?'capability':'kind',kind)+select('대상',field,options(rows),String(rows[0].id))+(permissions?select('권한','permission',permissions,permissions[0][0]):'')):'<p class="muted">선택 가능한 대상이 없습니다.</p>';
 const rows=grants.map(g=>{
  const fields=g.family==='service'?hidden('capability',g.kind)+hidden('scope_id',g.scope):g.family==='menu'?hidden('menu',g.kind):g.family==='item'?hidden('kind',g.kind)+hidden('item_id',g.scope)+hidden('permission',g.permission):hidden('board_id',g.scope)+hidden('permission',g.permission);
  const permission=g.family==='service'?'관리':g.permission==='write'?(g.family==='display'?'설명·목록 수 수정':g.kind==='poll'?'공개':'제목·내용 수정'):g.permission==='hide'?'숨김':'조회';
  return [e(familyNames[g.family]),e(g.family==='display'?'게시판':kindNames[g.kind]??g.kind),e(g.label)+(g.scope?' (#'+g.scope+')':''),e(permission),form(paths[g.family]+'/revoke',csrf,prefix+fields+button('회수'))];
 });
 const permissions:[string,string][]=[['read','조회'],['write','수정'],['hide','숨김']];
 const displayPerms:[string,string][]=[['read','조회'],['write','설명·목록 수 수정']];
 const add=canGrant?'<h2>권한 추가</h2><div class="form-grid"><section><h3>문의 답변</h3>'+grantForm(paths.service,hidden('capability','inquiry')+hidden('scope_id',0))+'</section><section><h3>게시판 공지</h3>'+scoped(paths.service,'board',targets[0],'scope_id')+'</section><section><h3>그룹 공지</h3>'+scoped(paths.service,'group',targets[1],'scope_id')+'</section><section><h3>운영 메뉴 조회</h3>'+grantForm(paths.menu,select('메뉴','menu',menus,'storage'))+'</section><section><h3>FAQ</h3>'+scoped(paths.item,'faq',targets[2],'item_id',permissions)+'</section><section><h3>설문</h3>'+scoped(paths.item,'poll',targets[3],'item_id',[['read','조회'],['write','공개'],['hide','숨김']])+'</section><section><h3>게시판 표시 설정</h3>'+(targets[4].length?grantForm(paths.display,select('게시판','board_id',options(targets[4]),String(targets[4][0].id))+select('권한','permission',displayPerms,'read')):'<p class="muted">선택 가능한 게시판이 없습니다.</p>')+'</section></div><p class="muted">선택 목록은 최대 100개입니다. '+link(paths.service,'문의·공지')+' · '+link(paths.menu,'메뉴')+' · '+link(paths.item,'항목')+' · '+link(paths.display,'게시판 표시')+' 관리에서 기존 번호 지정 방식도 이용할 수 있습니다.</p>':'<p class="notice">현재 활성 일반 회원이 아니므로 권한을 추가할 수 없습니다.</p>';
 const memberships='<h2>그룹 접근 허용 (관리 권한과 별도)</h2>'+table(['그룹','현재 공개 범위','관리'],groups.map(g=>[link('/admin/group-access/'+g.id,g.name),g.members_only?'허용 회원만':'기존 등급 정책',form('/admin/group-access/'+g.id+'/revoke',csrf,prefix+button('허용 해제'))]))+(canGrant?'<p>그룹 접근 설정에서 이 회원을 직접 선택해 허용할 수 있습니다.</p>'+table(['그룹','관리'],targets[1].filter(g=>!groups.some(x=>x.id===g.id)).map(g=>[e(g.name),form('/admin/group-access/'+g.id+'/grant',csrf,prefix+button('허용 추가'))])):'');
 return '<p><strong>'+e(member.display_name)+'</strong> · '+e(member.username)+' (#'+member.id+') · 등급 '+e(member.level)+'</p><p class="muted">기존 위임 기능을 회원별로 모아 표시합니다. 권한의 실제 범위와 현재 조건은 기존 서버 검사에서 확인하며 최고관리자 역할을 부여하지 않습니다.</p><div class="inline">'+link('/admin/users/'+member.id,'회원 정보','btn secondary')+link('/admin/staff','위임 회원 목록','btn secondary')+'</div><h2>현재 권한 '+grants.length+'개</h2>'+table(['구분','권한','대상','허용 작업','관리'],rows)+add+memberships;
}
