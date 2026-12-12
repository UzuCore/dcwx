import type {Hono} from 'hono';
import type {C,Bindings,Vars} from './index.ts';
import {escapeHtml as e} from './security.ts';
import {radioOptions,input,area,select,button,form,link,table} from './views.ts';
import {groupMemberInput} from './group-access.ts';
import {staffMemberReturn} from './staff-overview.ts';
import {STAFF_ITEM_LIMIT,itemKind,itemPermission,itemRevision,faqText,faqEligible,pollEligible,itemListSql,faqItemSql,pollItemSql,faqWriteSql,faqHideSql,pollVisibilitySql,type ItemKind,type ItemPermission,type ItemRow} from './staff-item-access.ts';

type Services={page:(c:C,title:string,body:string,status?:200,admin?:boolean)=>Promise<Response>;error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>};
const uid=(c:C)=>c.get('viewer')?.id??0;
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const token=(c:C)=>c.get('csrf');
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const all=async<T>(c:C,sql:string,...args:unknown[])=>(await stmt(c,sql,...args).all<T>()).results;
const adminGuard="EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin')";
const audit=(c:C,action:string,target:string)=>stmt(c,'INSERT INTO audit_log(actor_id,action,target) SELECT ?,?,? WHERE changes()=1',uid(c),action,target);
const redir=(c:C,path:string)=>c.redirect(path,303);
const adminPath='/admin/staff-items',staffPath='/staff/items';
const labels={faq:'공개 FAQ',poll:'무보상 설문'};
const permissionLabel=(kind:ItemKind,permission:ItemPermission)=>permission==='read'?'조회':permission==='hide'?'숨김 (보존)':kind==='faq'?'제목·내용 수정':'공개';
const hidden=(name:string,value:unknown)=>'<input type="hidden" name="'+e(name)+'" value="'+e(value)+'">';
const itemPath=(row:ItemRow)=>staffPath+'/'+row.kind+'/'+row.id;
const capabilities=(row:ItemRow)=>[row.can_read?'조회':'',row.can_write?permissionLabel(row.kind,'write'):'',row.can_hide?'숨김':''].filter(Boolean).join(' · ');
export function mountStaffItemRoutes(app:Hono<{Bindings:Bindings;Variables:Vars}>,{page,error,rate}:Services){
 app.get(adminPath,async c=>{
  const [grants,faqs,polls]=await Promise.all([
   all<{user_id:number;username:string;kind:ItemKind;item_id:number;permission:ItemPermission}>(c,'SELECT g.*,u.username FROM staff_item_grants g JOIN users u ON u.id=g.user_id ORDER BY g.user_id,g.kind,g.item_id,g.permission LIMIT '+STAFF_ITEM_LIMIT),
   all<{id:number;title:string}>(c,'SELECT f.id,f.title FROM site_content f WHERE '+faqEligible()+' ORDER BY f.id LIMIT 100'),
   all<{id:number;title:string;enabled:number}>(c,'SELECT p.id,p.title,p.enabled FROM polls p WHERE '+pollEligible()+' ORDER BY p.id LIMIT 100')
  ]);
  return page(c,'항목별 수정·숨김 위임','<p class="muted">명시적으로 선택한 FAQ 또는 설문 항목에만 권한을 부여합니다. 공개 FAQ는 제목·텍스트 수정, 숨김만 허용합니다. 설문 공개 권한은 지정한 초안을 실제 공개할 수 있으므로 승인된 설문에만 부여하세요. 설문 선택지·보상·기간·투표 기록은 수정하지 못합니다. 숨김은 삭제가 아니며 영구 삭제 및 최고관리자 경로 접근은 허용하지 않습니다.</p><h2>권한 '+grants.length+' / '+STAFF_ITEM_LIMIT+'</h2>'+table(['회원','항목','권한','관리'],grants.map(g=>[e(g.username)+' (#'+g.user_id+')',e(labels[g.kind])+' #'+g.item_id,e(permissionLabel(g.kind,g.permission)),form(adminPath+'/revoke',token(c),hidden('user_id',g.user_id)+hidden('kind',g.kind)+hidden('item_id',g.item_id)+hidden('permission',g.permission)+button('회수'))]))+form(adminPath,token(c),'<div class="form-grid">'+input('회원 번호','user_id','','number','required min="1"')+radioOptions('항목 종류','kind',[['faq','FAQ'],['poll','설문']],'faq')+input('항목 번호','item_id','','number','required min="1"')+radioOptions('권한','permission',[['read','조회'],['write','FAQ 수정 / 설문 공개'],['hide','숨김 (원본 보존)']],'read')+'</div><label><input type="checkbox" name="confirm" value="1" required> 지정 항목에 대한 권한 부여를 확인합니다.</label>'+button('권한 부여'))+'<h2>위임 가능한 FAQ</h2>'+table(['번호','제목'],faqs.map(r=>[e(r.id),e(r.title)]))+'<h2>위임 가능한 설문</h2>'+table(['번호','제목','상태'],polls.map(r=>[e(r.id),e(r.title),r.enabled?'공개':'초안·숨김 (공개 권한만 새로 위임 가능)']))+'<p class="muted">최대 500개. 현재 허용 조건이 달라지면 접근 및 변경을 중지합니다. 회원 비활성화 시 권한을 회수합니다. FAQ 재공개는 최고관리자만 가능하며, 설문은 별도로 부여한 공개 권한으로 다시 공개할 수 있습니다.</p>'+link('/admin/staff-menus','메뉴 조회 위임','btn secondary'),200,true);
 });
 app.post(adminPath,async c=>{
  const user=groupMemberInput(field(c,'user_id')),id=groupMemberInput(field(c,'item_id')),kind=itemKind(field(c,'kind')),permission=itemPermission(field(c,'permission'));
  if(!user||!id||!kind||!permission||field(c,'confirm')!=='1')return error(c,'회원, 항목, 권한과 확인을 입력하세요.');
  if(!await rate(c,'staff-item-grant:'+uid(c),60,3600))return error(c,'요청이 너무 많습니다.',429);
  try{
   const r=await c.env.DB.batch([stmt(c,'INSERT INTO staff_item_grants(user_id,kind,item_id,permission) SELECT ?,?,?,? WHERE '+adminGuard+' ON CONFLICT DO NOTHING RETURNING user_id',user,kind,id,permission,uid(c)),audit(c,'staff.item_grant',user+':'+kind+':'+id+':'+permission)]);
   if(!r[0].results.length)return error(c,'이미 위임되었거나 권한이 변경되었습니다.',409);
  }catch(err){if(String(err).includes('staff_item_invalid'))return error(c,'활성 일반 회원 및 현재 위임 가능 항목을 확인하세요.',409);throw err;}
  return redir(c,staffMemberReturn(c.get('fields'),user,adminPath));
 });
 app.post(adminPath+'/revoke',async c=>{
  const user=groupMemberInput(field(c,'user_id')),id=groupMemberInput(field(c,'item_id')),kind=itemKind(field(c,'kind')),permission=itemPermission(field(c,'permission'));
  if(!user||!id||!kind||!permission)return error(c,'회원, 항목과 권한을 확인하세요.');
  await c.env.DB.batch([stmt(c,'DELETE FROM staff_item_grants WHERE user_id=? AND kind=? AND item_id=? AND permission=? AND '+adminGuard,user,kind,id,permission,uid(c)),audit(c,'staff.item_revoke',user+':'+kind+':'+id+':'+permission)]);
  return redir(c,staffMemberReturn(c.get('fields'),user,adminPath));
 });
 app.get(staffPath,async c=>{
  const rows=await all<ItemRow>(c,itemListSql,uid(c));
  if(!rows.length)return error(c,'현재 위임된 항목이 없습니다.',403);
  return page(c,'위임 항목 관리','<p class="muted">할당된 항목과 권한만 표시합니다. 변경 시 현재 권한과 버전을 다시 확인합니다.</p>'+table(['종류','항목','권한','상태'],rows.map(r=>[e(labels[r.kind]),link(itemPath(r),r.title),e(capabilities(r)),r.enabled?'공개':'숨김']))+link('/staff','위임 관리','btn secondary'));
 });
 app.get(staffPath+'/:kind/:id',async c=>{
  const kind=itemKind(c.req.param('kind')||''),id=groupMemberInput(c.req.param('id')||'');
  if(!kind||!id)return error(c,'항목에 접근할 수 없습니다.',403);
  const row=await one<ItemRow>(c,kind==='faq'?faqItemSql:pollItemSql,uid(c),id);
  if(!row)return error(c,'현재 항목에 접근할 수 없습니다.',403);
  const path=itemPath(row),rev=hidden('revision',row.revision);
  let body='<p class="muted">'+e(labels[kind])+' · '+e(capabilities(row))+' · '+(row.enabled?'공개':'숨김')+'</p><h2>'+e(row.title)+'</h2>';
  if(kind==='faq'){
   if(row.can_write)body+=form(path+'/write',token(c),rev+input('제목','title',row.title,'text','required maxlength="120"')+area('내용 (일반 텍스트)','body',row.body??'','required maxlength="8000"')+button('수정'));
   else if(row.can_read)body+='<div class="post-body">'+e(row.body??'')+'</div>';
  }else{
   if(row.options){try{const options=JSON.parse(row.options);if(Array.isArray(options)&&options.every(x=>typeof x==='string'))body+='<ul>'+options.map(x=>'<li>'+e(x)+'</li>').join('')+'</ul>';}catch{}}
   if(row.can_write&&!row.enabled)body+=form(path+'/write',token(c),rev+'<label><input type="checkbox" name="confirm" value="1" required> 지정 설문을 실제 공개합니다.</label>'+button('설문 공개'));
  }
  if(row.can_hide&&row.enabled)body+=form(path+'/hide',token(c),rev+'<label><input type="checkbox" name="confirm" value="1" required> 원본과 기록을 보존하고 숨깁니다.</label>'+button('숨김'));
  return page(c,'위임 항목 #'+id,body+link(staffPath,'목록','btn secondary'));
 });
 const change=async(c:C,action:'write'|'hide')=>{
  const kind=itemKind(c.req.param('kind')||''),id=groupMemberInput(c.req.param('id')||''),rev=itemRevision(field(c,'revision')),actor=uid(c);
  if(!kind||!id||!actor||rev===null)return error(c,'항목 또는 버전을 확인하세요.',403);
  if((action==='hide'||kind==='poll')&&field(c,'confirm')!=='1')return error(c,'변경 확인이 필요합니다.');
  const data=kind==='faq'&&action==='write'?faqText(c.get('fields')):null;
  if(kind==='faq'&&action==='write'&&!data)return error(c,'제목과 텍스트 길이를 확인하세요.');
  if(!await rate(c,'staff-item-change:'+actor,30,3600))return error(c,'요청이 너무 많습니다.',429);
  try{
   if(kind==='faq'){
    const row=action==='write'?await one(c,faqWriteSql,data!.title,data!.body,actor,id,rev,actor):await one(c,faqHideSql,actor,id,rev,actor);
    if(!row)return error(c,'권한, 공개 조건 또는 항목 버전이 변경되었습니다.',409);
   }else{
    const rows=await c.env.DB.batch([stmt(c,pollVisibilitySql(action==='write'?1:0),id,rev,actor),audit(c,action==='write'?'staff.poll_publish':'staff.poll_hide',String(id))]);
    if(!rows[0].results.length)return error(c,'권한, 설문 조건 또는 항목 버전이 변경되었습니다.',409);
   }
  }catch(err){if(String(err).includes('site_content_permission'))return error(c,'현재 수정 권한을 확인할 수 없습니다.',409);throw err;}
  return redir(c,staffPath);
 };
 app.post(staffPath+'/:kind/:id/write',c=>change(c,'write'));
 app.post(staffPath+'/:kind/:id/hide',c=>change(c,'hide'));
}
