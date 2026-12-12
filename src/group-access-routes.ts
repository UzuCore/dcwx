import type {Hono} from 'hono';
import type {C,Bindings,Vars} from './index.ts';
import {escapeHtml as e} from './security.ts';
import {radioOptions,input,select,button,form,link,table,fmtDate} from './views.ts';
import {groupMemberInput,GROUP_MEMBER_LIMIT} from './group-access.ts';
import {staffMemberReturn} from './staff-overview.ts';
export const MENU_LABELS={storage:'저장소 사용량',stats:'방문 집계',polls:'설문 운영 현황',content:'사이트 콘텐츠 현황'} as const;
export type StaffMenu=keyof typeof MENU_LABELS;
export const staffMenu=(raw:string):StaffMenu|null=>Object.hasOwn(MENU_LABELS,raw)?raw as StaffMenu:null;
export const staffMenuGate="EXISTS(SELECT 1 FROM staff_menu_grants m JOIN users u ON u.id=m.user_id WHERE m.user_id=? AND m.menu=? AND u.active=1 AND u.role='member')";
export const staffMenuListSql="SELECT m.menu FROM staff_menu_grants m JOIN users u ON u.id=m.user_id WHERE m.user_id=? AND u.active=1 AND u.role='member' ORDER BY m.menu LIMIT 4";
type Services={page:(c:C,title:string,body:string,status?:200,admin?:boolean)=>Promise<Response>;error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>};
const uid=(c:C)=>c.get('viewer')?.id??0;
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const token=(c:C)=>c.get('csrf');
const idOf=(s:string|undefined)=>groupMemberInput(s??'');
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const all=async<T>(c:C,sql:string,...args:unknown[])=>(await stmt(c,sql,...args).all<T>()).results;
const adminGuard="EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin')";
const audit=(c:C,action:string,target:string)=>stmt(c,'INSERT INTO audit_log(actor_id,action,target) SELECT ?,?,? WHERE changes()=1',uid(c),action,target);
const redir=(c:C,path:string)=>c.redirect(path,303);
const menuOptions=Object.entries(MENU_LABELS) as [string,string][];
type GroupRow={id:number;name:string;members_only:number};
export function mountGroupAccessRoutes(app:Hono<{Bindings:Bindings;Variables:Vars}>,{page,error,rate}:Services){
 app.get('/admin/group-access',async c=>{
  const rows=await all<GroupRow & {member_count:number}>(c,'SELECT g.id,g.name,g.members_only,(SELECT COUNT(*) FROM group_members m WHERE m.group_id=g.id) AS member_count FROM board_groups g ORDER BY g.sort_order,g.id LIMIT 100');
  return page(c,'그룹 접근 관리','<p class="muted">모든 기존 그룹은 기본 공개 상태입니다. 제한 그룹은 등록한 활성 일반 회원과 최고관리자만 접근하며 기존 게시판 등급 제한도 함께 적용합니다.</p>'+table(['그룹','접근 범위','허용 회원','관리'],rows.map(g=>[e(g.name),g.members_only?'허용 회원만':'기존 등급 정책',e(g.member_count),link('/admin/group-access/'+g.id,'접근 설정')])),200,true);
 });
 app.get('/admin/group-access/:id',async c=>{
  const id=idOf(c.req.param('id')),g=await one<GroupRow>(c,'SELECT id,name,members_only FROM board_groups WHERE id=?',id);
  if(!g)return error(c,'그룹이 없습니다.',404);
  const rows=await all<{user_id:number;username:string;display_name:string}>(c,'SELECT m.user_id,u.username,u.display_name FROM group_members m JOIN users u ON u.id=m.user_id WHERE m.group_id=? ORDER BY m.user_id LIMIT '+GROUP_MEMBER_LIMIT,id);
  const path='/admin/group-access/'+id;
  return page(c,g.name+' 접근 설정',form(path,token(c),'<input type="hidden" name="previous" value="'+g.members_only+'">'+radioOptions('그룹 접근 범위','members_only',[[0,'기존 등급 정책'],[1,'등록 회원과 최고관리자만']],g.members_only)+'<label><input type="checkbox" name="confirm" value="1" required> 변경하면 기존 글의 공개 범위가 달라질 수 있음을 확인했습니다.</label>'+button('접근 범위 변경'))+'<p class="muted">제한 그룹의 글은 홈 피드·최신 댓글·공개 프로필 최근 글·공개 메뉴/배너·공개 썸네일에서 제외됩니다. 허용 회원은 게시판 및 통합 검색을 이용할 수 있습니다. 제한 그룹을 넘는 게시판 이동/글 이동/복제는 차단합니다.</p><h2>허용 회원 '+rows.length+' / '+GROUP_MEMBER_LIMIT+'</h2>'+table(['회원 번호','아이디','닉네임','관리'],rows.map(r=>[e(r.user_id),e(r.username),e(r.display_name),form(path+'/revoke',token(c),'<input type="hidden" name="user_id" value="'+r.user_id+'">'+button('허용 해제'))]))+form(path+'/grant',token(c),input('허용할 일반 회원 번호','user_id','','number','required min="1"')+button('허용 추가'))+'<p class="muted">차단·탈퇴 등 비활성화 시 그룹 허용을 자동 회수합니다. 기존 글과 스크랩은 보존합니다. 그룹을 공개로 되돌리면 원래 게시판 등급 정책을 사용합니다.</p>'+link('/admin/group-access','목록','btn secondary'),200,true);
 });
 app.post('/admin/group-access/:id',async c=>{
  const id=idOf(c.req.param('id')),next=field(c,'members_only'),previous=field(c,'previous');
  if(!id||!['0','1'].includes(next)||!['0','1'].includes(previous)||field(c,'confirm')!=='1')return error(c,'변경 내용과 확인을 입력하세요.');
  if(!await rate(c,'group-policy:'+uid(c),30,3600))return error(c,'요청이 너무 많습니다.',429);
  const result=await c.env.DB.batch([stmt(c,'UPDATE board_groups SET members_only=? WHERE id=? AND members_only=? AND '+adminGuard+' RETURNING id',Number(next),id,Number(previous),uid(c)),audit(c,'group.access',id+':'+next)]);
  if(result[0].results.length!==1)return error(c,'그룹 또는 설정이 변경되었습니다.',409);
  return redir(c,'/admin/group-access/'+id);
 });
 app.post('/admin/group-access/:id/grant',async c=>{
  const id=idOf(c.req.param('id')),user=idOf(field(c,'user_id'));
  if(!id||!user)return error(c,'그룹과 회원을 확인하세요.');
  if(!await rate(c,'group-grant:'+uid(c),60,3600))return error(c,'요청이 너무 많습니다.',429);
  try{
   const r=await c.env.DB.batch([stmt(c,'INSERT INTO group_members(group_id,user_id) SELECT ?,? WHERE EXISTS(SELECT 1 FROM board_groups WHERE id=?) AND '+adminGuard+' ON CONFLICT DO NOTHING RETURNING user_id',id,user,id,uid(c)),audit(c,'group.grant',id+':'+user)]);
   if(!r[0].results.length)return error(c,'이미 허용된 회원이거나 권한을 확인할 수 없습니다.',409);
  }catch(err){if(String(err).includes('group_member_invalid'))return error(c,'활성 일반 회원 또는 허용 한도를 확인하세요.',409);throw err;}
  return redir(c,staffMemberReturn(c.get('fields'),user,'/admin/group-access/'+id));
 });
 app.post('/admin/group-access/:id/revoke',async c=>{
  const id=idOf(c.req.param('id')),user=idOf(field(c,'user_id'));
  if(!id||!user)return error(c,'그룹과 회원을 확인하세요.');
  await c.env.DB.batch([stmt(c,'DELETE FROM group_members WHERE group_id=? AND user_id=? AND '+adminGuard,id,user,uid(c)),audit(c,'group.revoke',id+':'+user)]);
  return redir(c,staffMemberReturn(c.get('fields'),user,'/admin/group-access/'+id));
 });
 app.get('/admin/staff-menus',async c=>{
  const rows=await all<{user_id:number;username:string;menu:StaffMenu}>(c,'SELECT m.user_id,u.username,m.menu FROM staff_menu_grants m JOIN users u ON u.id=m.user_id ORDER BY m.user_id,m.menu LIMIT 500');
  return page(c,'메뉴별 위임 권한','<p class="muted">조회 전용 메뉴 권한입니다. 기존 문의 답변 및 공지 위임과 별도로 부여합니다. 최고관리자 메뉴, 회원 개인정보, 비공개 게시글, 신고, 비용 설정 및 데이터 변경 권한은 부여하지 않습니다.</p>'+table(['회원','메뉴','권한'],rows.map(r=>[e(r.username)+' (#'+r.user_id+')',e(MENU_LABELS[r.menu]),form('/admin/staff-menus/revoke',token(c),'<input type="hidden" name="user_id" value="'+r.user_id+'"><input type="hidden" name="menu" value="'+e(r.menu)+'">'+button('회수'))]))+form('/admin/staff-menus',token(c),input('활성 일반 회원 번호','user_id','','number','required min="1"')+select('조회 전용 메뉴','menu',menuOptions,'storage')+button('권한 부여'))+link('/admin/staff','문의·공지 위임','btn secondary')+' '+link('/admin/staff-items','항목별 수정·숨김 위임','btn secondary')+' '+link('/admin/staff-board-display','게시판 표시 설정 위임','btn secondary'),200,true);
 });
 app.post('/admin/staff-menus',async c=>{
  const user=idOf(field(c,'user_id')),menu=staffMenu(field(c,'menu'));
  if(!user||!menu)return error(c,'회원과 메뉴를 확인하세요.');
  if(!await rate(c,'staff-menu:'+uid(c),60,3600))return error(c,'요청이 너무 많습니다.',429);
  try{
   const r=await c.env.DB.batch([stmt(c,'INSERT INTO staff_menu_grants(user_id,menu) SELECT ?,? WHERE '+adminGuard+' ON CONFLICT DO NOTHING RETURNING menu',user,menu,uid(c)),audit(c,'staff.menu_grant',user+':'+menu)]);
   if(!r[0].results.length)return error(c,'이미 위임했거나 권한이 변경되었습니다.',409);
  }catch(err){if(String(err).includes('staff_menu_invalid'))return error(c,'활성 일반 회원 또는 위임 한도를 확인하세요.',409);throw err;}
  return redir(c,staffMemberReturn(c.get('fields'),user,'/admin/staff-menus'));
 });
 app.post('/admin/staff-menus/revoke',async c=>{
  const user=idOf(field(c,'user_id')),menu=staffMenu(field(c,'menu'));if(!user||!menu)return error(c,'회원과 메뉴를 확인하세요.');
  await c.env.DB.batch([stmt(c,'DELETE FROM staff_menu_grants WHERE user_id=? AND menu=? AND '+adminGuard,user,menu,uid(c)),audit(c,'staff.menu_revoke',user+':'+menu)]);
  return redir(c,staffMemberReturn(c.get('fields'),user,'/admin/staff-menus'));
 });
 app.get('/staff/console',async c=>{
  const rows=await all<{menu:StaffMenu}>(c,staffMenuListSql,uid(c));
  if(!rows.length)return error(c,'위임된 메뉴가 없습니다.',403);
  return page(c,'위임 운영 현황','<p class="muted">조회 전용입니다.</p><div class="cards">'+rows.map(r=>link('/staff/console/'+r.menu,MENU_LABELS[r.menu],'card')).join('')+'</div>'+link('/staff','위임 관리','btn secondary'));
 });
 app.get('/staff/console/:menu',async c=>{
  const menu=staffMenu(c.req.param('menu'));if(!menu)return error(c,'위임 메뉴가 없습니다.',404);
  const actor=uid(c);
  // Each data query contains the exact menu grant and current active-member guard.
  if(menu==='storage'){
   const q=await one<{used_bytes:number;max_bytes:number;warning_bytes:number}>(c,'SELECT used_bytes,max_bytes,warning_bytes FROM storage_quota WHERE id=1 AND '+staffMenuGate,actor,menu);
   if(!q)return error(c,'조회 권한이 없습니다.',403);
   return page(c,MENU_LABELS[menu],table(['구분','바이트'],[['사용량',e(q.used_bytes)],['앱 제한',e(q.max_bytes)],['경고 기준',e(q.warning_bytes)]])+link('/staff/console','목록','btn secondary'));
  }
  // Access is checked twice: the preliminary check avoids work, the actual query
  // also checks the grant in the same statement. No names, IDs, or raw records are returned.
  if(!await one(c,'SELECT 1 WHERE '+staffMenuGate,actor,menu))return error(c,'조회 권한이 없습니다.',403);
  const aggregates={
   stats:"SELECT COALESCE(SUM(guests),0) AS guests,COALESCE(SUM(members),0) AS members FROM visit_buckets WHERE bucket>=unixepoch()-7*86400",
   polls:"SELECT COUNT(*) AS total,COALESCE(SUM(enabled),0) AS enabled FROM polls",
   content:"SELECT COUNT(*) AS total,COALESCE(SUM(enabled),0) AS enabled FROM site_content"
  };
  const data=await one<Record<string,number>>(c,'SELECT * FROM ('+aggregates[menu]+') WHERE '+staffMenuGate,actor,menu);
  if(!data)return error(c,'조회 권한이 없습니다.',403);
  const labels:Record<string,string>={guests:'비회원 방문 (최근 7일 근사 집계)',members:'회원 방문 (최근 7일 근사 집계)',total:'등록 수',enabled:'사용 상태 수'};
  return page(c,MENU_LABELS[menu],table(['구분','수량'],Object.entries(data).map(([k,v])=>[e(labels[k]||k),e(v)]))+link('/staff/console','목록','btn secondary'));
 });
}
