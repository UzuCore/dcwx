import type {Hono} from 'hono';
import type {C,Bindings,Vars} from './index.ts';
import {escapeHtml as e} from './security.ts';
import {radioOptions,input,area,select,button,form,link,table} from './views.ts';
import {groupMemberInput} from './group-access.ts';
import {itemRevision} from './staff-item-access.ts';
import {staffMemberReturn} from './staff-overview.ts';
import {PRESENTATION_GRANT_CAP,presentationPermission,presentationEligible,presentationInput,presentationListSql,presentationDetailSql,presentationGrantSql,presentationRevokeSql,presentationWriteSql,type PresentationRow,type PresentationPermission} from './board-presentation.ts';
type Services={page:(c:C,title:string,body:string,status?:200,admin?:boolean)=>Promise<Response>;error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>};
const admin='/admin/staff-board-display',staff='/staff/board-display';
const uid=(c:C)=>c.get('viewer')?.id??0;
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const token=(c:C)=>c.get('csrf');
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const all=async<T>(c:C,sql:string,...args:unknown[])=>(await stmt(c,sql,...args).all<T>()).results;
const hidden=(name:string,value:unknown)=>'<input type="hidden" name="'+e(name)+'" value="'+e(value)+'">';
const confirm=(s:string)=>'<label><input type="checkbox" name="confirm" value="1" required> '+e(s)+'</label>';
const label=(p:PresentationPermission)=>p==='write'?'설명·목록 수 수정':'조회';
const audit=(c:C,action:string,target:string)=>stmt(c,'INSERT INTO audit_log(actor_id,action,target) SELECT ?,?,? WHERE changes()=1',uid(c),action,target);
const notice='<p class="muted">공개·무료 열람 게시판의 설명 및 목록 수(10~50)만 위임합니다. 이름·스킨·글·권한·포인트·첨부 정책은 변경할 수 없습니다. 회원 자격 변경, 게시판 제한 전환 또는 그룹 이동 시 권한이 자동 회수됩니다.</p>';
export function mountBoardPresentationRoutes(app:Hono<{Bindings:Bindings;Variables:Vars}>,{page,error,rate}:Services){
 app.get(admin,async c=>{
  const [grants,boards]=await Promise.all([all<{user_id:number;username:string;board_id:number;permission:PresentationPermission}>(c,'SELECT g.*,u.username FROM staff_board_presentation_grants g JOIN users u ON u.id=g.user_id ORDER BY g.user_id,g.board_id,g.permission LIMIT 500'),all<{id:number;name:string}>(c,'SELECT b.id,b.name FROM boards b WHERE '+presentationEligible()+' ORDER BY b.id LIMIT 100')]);
  return page(c,'게시판 표시 설정 위임',notice+'<h2>권한 '+grants.length+' / '+PRESENTATION_GRANT_CAP+'</h2>'+table(['회원','게시판 번호','권한','관리'],grants.map(g=>[e(g.username)+' (#'+g.user_id+')',e(g.board_id),e(label(g.permission)),form(admin+'/revoke',token(c),hidden('user_id',g.user_id)+hidden('board_id',g.board_id)+hidden('permission',g.permission)+button('회수'))]))+form(admin,token(c),'<div class="form-grid">'+input('회원 번호','user_id','','number','required min="1"')+input('게시판 번호','board_id','','number','required min="1"')+radioOptions('권한','permission',[['read','조회'],['write','설명·목록 수 수정']],'read')+'</div>'+confirm('지정 회원과 게시판에만 권한을 부여합니다.')+button('권한 부여'))+'<h2>위임 가능 게시판</h2>'+table(['번호','이름'],boards.map(b=>[e(b.id),e(b.name)]))+link('/admin/staff-items','항목별 위임','btn secondary'),200,true);
 });
 const grantChange=async(c:C,revoke:boolean)=>{
  const user=groupMemberInput(field(c,'user_id')),board=groupMemberInput(field(c,'board_id')),permission=presentationPermission(field(c,'permission'));
  if(!user||!board||!permission||(!revoke&&field(c,'confirm')!=='1'))return error(c,'권한 정보를 확인하세요.');
  if(!await rate(c,'board-display-grant:'+uid(c),60,3600))return error(c,'요청이 너무 많습니다.',429);
  try{
   const rows=await c.env.DB.batch([stmt(c,revoke?presentationRevokeSql:presentationGrantSql,user,board,permission,uid(c)),audit(c,revoke?'staff.board_display_revoke':'staff.board_display_grant',user+':'+board+':'+permission)]);
   if(!rows[0].results.length)return error(c,'현재 권한 상태를 확인하세요.',409);
   return c.redirect(staffMemberReturn(c.get('fields'),user,admin),303);
  }catch(err){if(String(err).includes('board_presentation_grant_invalid'))return error(c,'회원·게시판 조건 또는 권한 한도를 확인하세요.',409);throw err;}
 };
 app.post(admin,c=>grantChange(c,false));app.post(admin+'/revoke',c=>grantChange(c,true));
 app.get(staff,async c=>{
  if(c.get('viewer')?.role!=='member')return error(c,'위임 권한이 없습니다.',403);
  const rows=await all<PresentationRow>(c,presentationListSql,uid(c));
  if(!rows.length)return error(c,'위임 권한이 없습니다.',403);
  return page(c,'위임 게시판 표시 설정',notice+table(['게시판','권한','목록 수'],rows.map(b=>[link(staff+'/'+b.id,b.name),b.can_write?'조회·수정':'조회',e(b.page_size)]))+link('/staff','위임 관리','btn secondary'));
 });
 app.get(staff+'/:id',async c=>{
  const id=groupMemberInput(c.req.param('id')||'');
  const b=id?await one<PresentationRow>(c,presentationDetailSql,uid(c),id):null;
  if(!b)return error(c,'현재 게시판에 접근할 수 없습니다.',403);
  const body='<h2>'+e(b.name)+'</h2><p>게시판 설명: '+e(b.description)+'</p><p>목록 수: '+b.page_size+' · 수정 번호 '+b.presentation_revision+'</p>';
  const edit=b.can_write?form(staff+'/'+id,token(c),hidden('revision',b.presentation_revision)+area('설명','description',b.description,'maxlength="500"')+input('목록 수','page_size',b.page_size,'number','required min="10" max="50"')+confirm('이 공개 게시판의 표시 설정만 변경합니다.')+button('저장')):'';
  return page(c,'게시판 표시 설정',notice+body+edit+link(staff,'목록','btn secondary'));
 });
 app.post(staff+'/:id',async c=>{
  if(c.get('viewer')?.role!=='member')return error(c,'위임 권한이 없습니다.',403);
  const id=groupMemberInput(c.req.param('id')||''),rev=itemRevision(field(c,'revision')),data=presentationInput(c.get('fields'));
  if(!id||rev===null||!data||field(c,'confirm')!=='1')return error(c,'표시 설정 및 변경 확인을 확인하세요.');
  if(!await rate(c,'board-display-edit:'+uid(c),30,3600))return error(c,'요청이 너무 많습니다.',429);
  const rows=await c.env.DB.batch([stmt(c,presentationWriteSql,data.description,data.page_size,id,rev,uid(c),data.description,data.page_size),audit(c,'staff.board_display_edit',String(id))]);
  if(!rows[0].results.length)return error(c,'권한·게시판 조건·수정 번호가 변경되었거나 동일한 설정입니다.',409);
  return c.redirect(staff+'/'+id,303);
 });
}
