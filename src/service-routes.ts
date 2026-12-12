import type {Hono} from 'hono';
import type {C,Bindings,Vars} from './index.ts';
import {escapeHtml as e} from './security.ts';
import {staffMenuListSql} from './group-access-routes.ts';
import {itemAnySql} from './staff-item-access.ts';
import {presentationAnySql} from './board-presentation.ts';
import {staffMemberPath,staffMemberReturn,staffMemberSql,staffMemberGrantsSql,staffOverviewSql,staffTargetsSql,staffMemberGroupsSql,staffMemberMarkup,type StaffMember,type StaffMemberGrant,type StaffOverviewRow,type StaffTarget,type StaffGroup} from './staff-overview.ts';
import {radioOptions,input,area,select,button,form,link,table,fmtDate,type Board} from './views.ts';
import {grantInput,inquiryStaffGate,boardStaffGate,staffBoardListSql,staffNoticeFilters,staffNoticePageSql,staffNoticePageArgs,staffNoticePage,staffNoticeUrl,staffPinSql,inquiryAnswerSql,inquiryList,inquiryDetail,pollInput,pollVoteSql,pollDetail,pollCounts,authorPolicy,authorPolicyForm,authorPolicyFields,defaultAuthorPolicy,selectedBoards,type Inquiry,type Grant,type Poll,type StaffNoticeRow} from './community-services.ts';

type Services={page:(c:C,title:string,body:string,status?:200,admin?:boolean)=>Promise<Response>;error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>};
const now=()=>Math.floor(Date.now()/1000);
const idOf=(s:string|undefined)=>s&&/^[1-9]\d{0,15}$/.test(s)&&Number.isSafeInteger(Number(s))?Number(s):0;
const viewer=(c:C)=>c.get('viewer');
const token=(c:C)=>c.get('csrf');
const level=(c:C)=>viewer(c)?.role==='admin'?10:viewer(c)?.level??0;
const isAdmin=(c:C)=>viewer(c)?.role==='admin';
const field=(c:C,key:string)=>c.get('fields')?.[key]??'';
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const all=async<T>(c:C,sql:string,...args:unknown[])=>(await stmt(c,sql,...args).all<T>()).results;
const redirect=(c:C,path:string)=>c.redirect(path,303);
const staffAudit=(c:C,action:string,target:string)=>stmt(c,'INSERT INTO audit_log(actor_id,action,target) SELECT ?,?,? WHERE changes()=1',viewer(c)!.id,action,target);
const adminGuard="EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin')";
export function mountServiceRoutes(app:Hono<{Bindings:Bindings;Variables:Vars}>,{page,error,rate}:Services){
 // Delegates never gain the administrator role or enter existing admin routes.
 app.get('/staff',async c=>{
  const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
  const scopes=await c.env.DB.batch([stmt(c,'SELECT 1 WHERE '+inquiryStaffGate,v.id),stmt(c,staffBoardListSql,v.id),stmt(c,staffMenuListSql,v.id),stmt(c,itemAnySql,v.id),stmt(c,presentationAnySql,v.id)]);
  const inquiry=scopes[0].results.length,boards=scopes[1].results as {id:number;name:string}[],menus=scopes[2].results,items=scopes[3].results.length,presentation=scopes[4].results.length;
  if(!inquiry&&!boards.length&&!menus.length&&!items&&!presentation)return error(c,'위임된 관리 권한이 없습니다.',403);
  return page(c,'위임 관리',(presentation?'<p>'+link('/staff/board-display','위임 게시판 표시 설정','btn secondary')+'</p>':'')+(items?'<p>'+link('/staff/items','위임 항목 수정·숨김','btn secondary')+'</p>':'')+(menus.length?'<p>'+link('/staff/console','위임 운영 현황','btn secondary')+'</p>':'')+(inquiry?'<p>'+link('/staff/inquiries','1:1 문의 답변','btn secondary')+'</p>':'')+table(['게시판','관리'],boards.map(b=>[e(b.name),link('/staff/boards/'+b.id,'공지 관리')])));
 });
 app.get('/staff/boards/:id',async c=>{
  const v=viewer(c),id=idOf(c.req.param('id'));if(!v||!id)return error(c,'접근 권한이 없습니다.',403);
  const filters=staffNoticeFilters(c.req.query('mode'),c.req.query('q'),c.req.query('before'));if(!filters)return error(c,'검색 조건을 확인하세요.');
  const rows=await all<StaffNoticeRow>(c,staffNoticePageSql(filters.mode,!!filters.q),...staffNoticePageArgs(id,v.id,filters));
  const name=rows.find(r=>r.id===0)?.board_name;if(name===null||name===undefined)return error(c,'접근 권한이 없습니다.',403);
  const {posts,next}=staffNoticePage(rows),path='/staff/boards/'+id,back='<input type="hidden" name="mode" value="'+e(filters.mode)+'"><input type="hidden" name="q" value="'+e(filters.q)+'">'+(filters.before===Number.MAX_SAFE_INTEGER?'':'<input type="hidden" name="before" value="'+filters.before+'">');
  return page(c,name+' 공지 관리','<p class="muted">공개·무료 열람 글만 관리합니다. 제목 검색과 공지 필터를 이용할 수 있으며 비밀글·유료 제한 글, 삭제·이동·회원 관리는 허용되지 않습니다.</p><form method="get" action="'+path+'"><div class="form-grid">'+input('제목 검색','q',filters.q,'search','maxlength="80"')+radioOptions('글 종류','mode',[['all','전체'],['pinned','공지']],filters.mode)+'</div>'+button('검색')+'</form>'+table(['제목','상태','관리'],posts.map(p=>[e(p.title),p.pinned?'공지':'일반',form(path+'/pin',token(c),back+'<input type="hidden" name="post_id" value="'+p.id+'"><input type="hidden" name="revision" value="'+p.bulk_revision+'"><input type="hidden" name="pinned" value="'+(p.pinned?0:1)+'">'+button(p.pinned?'공지 해제':'공지 설정'))]))+'<div class="pagination">'+(filters.before!==Number.MAX_SAFE_INTEGER?link(staffNoticeUrl(id,filters,Number.MAX_SAFE_INTEGER),'처음'):'')+(next?link(staffNoticeUrl(id,filters,next),'다음 검색 구간'):'')+'</div>'+link('/staff','위임 관리','btn secondary'));
 });
 app.post('/staff/boards/:id/pin',async c=>{
  const v=viewer(c),id=idOf(c.req.param('id')),post=idOf(field(c,'post_id')),revision=Number(field(c,'revision')),raw=field(c,'pinned');
  if(!v||!id||!post||!/^\d{1,16}$/.test(field(c,'revision'))||!Number.isSafeInteger(revision)||!['0','1'].includes(raw))return error(c,'요청 조건을 확인하세요.',403);
  const filters=staffNoticeFilters(field(c,'mode')||undefined,field(c,'q')||undefined,field(c,'before')||undefined);if(!filters)return error(c,'검색 조건을 확인하세요.');
  if(!await rate(c,'staff-pin:'+v.id,30,3600))return error(c,'요청이 너무 많습니다.',429);
  const pin=Number(raw),results=await c.env.DB.batch([stmt(c,staffPinSql,pin,post,id,revision,pin,v.id),staffAudit(c,pin?'staff.pin':'staff.unpin',String(post))]);
  if(!results[0].results.length)return error(c,'권한 또는 게시글 상태가 변경되었습니다.',409);
  return redirect(c,staffNoticeUrl(id,filters));
 });
 app.get('/account/inquiries',async c=>{
  const v=viewer(c);if(!v||isAdmin(c))return error(c,'일반 회원만 문의할 수 있습니다.',403);
  const before=idOf(c.req.query('before'))||Number.MAX_SAFE_INTEGER;
  const rows=await all<Inquiry>(c,'SELECT id,owner_id,title,created_at,answered_at FROM inquiries WHERE owner_id=? AND id<? ORDER BY id DESC LIMIT 21',v.id,before);
  return page(c,'1:1 문의',inquiryList(rows.slice(0,20),'/account/inquiries')+(rows.length>20?link('/account/inquiries?before='+rows[19].id,'다음 문의','btn secondary'):'')+'<h2>새 문의</h2>'+form('/account/inquiries',token(c),input('제목','title','','text','required maxlength="120"')+area('문의 내용','question','','required maxlength="4000"')+button('문의 등록'))+'<p class="muted">본인과 지정 문의 담당자만 열람합니다. 비밀번호 등 민감한 정보는 입력하지 마세요.</p>');
 });
 app.post('/account/inquiries',async c=>{
  const v=viewer(c);if(!v||isAdmin(c))return error(c,'일반 회원만 문의할 수 있습니다.',403);
  const title=field(c,'title').trim(),question=field(c,'question').trim(),rawParent=field(c,'parent_id'),parent=rawParent?idOf(rawParent):0;
  if(rawParent&&!parent)return error(c,'추가 문의 조건을 확인하세요.');
  if(!title||title.length>120||!question||question.length>4000)return error(c,'문의 내용을 확인하세요.');
  if(!await rate(c,'inquiry:'+v.id,5,3600))return error(c,'문의 요청이 너무 많습니다.',429);
  try{const row=await one<{id:number}>(c,'INSERT INTO inquiries(owner_id,title,question,parent_id) VALUES(?,?,?,?) ON CONFLICT(parent_id) WHERE parent_id IS NOT NULL DO NOTHING RETURNING id',v.id,title,question,parent||null);if(!row)return error(c,'이미 추가 문의가 등록되었습니다.',409);return redirect(c,'/account/inquiries/'+row.id);}catch(err){if(String(err).includes('inquiry_limit'))return error(c,'문의 보관 한도에 도달했습니다.',409);throw err;}
 });
 app.get('/account/inquiries/:id',async c=>{
  const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
  const r=await one<Inquiry>(c,'SELECT * FROM inquiries WHERE id=? AND owner_id=?',idOf(c.req.param('id')),v.id);
  if(!r)return error(c,'문의를 찾을 수 없습니다.',404);
  const follow=r.answered_at?await one<{id:number}>(c,'SELECT id FROM inquiries WHERE parent_id=? AND owner_id=?',r.id,v.id):null;
  const extra=r.answered_at?(follow?link('/account/inquiries/'+follow.id,'추가 문의 보기','btn secondary'):'<h2>추가 문의</h2>'+form('/account/inquiries',token(c),'<input type="hidden" name="parent_id" value="'+r.id+'">'+input('제목','title','추가 문의','','required maxlength="120"')+area('문의 내용','question','','required maxlength="4000"')+button('추가 문의 등록'))):'';
  return page(c,r.title,(r.parent_id?'<p>'+link('/account/inquiries/'+r.parent_id,'이전 문의')+'</p>':'')+inquiryDetail(r)+extra+link('/account/inquiries','문의 목록','btn secondary'));
 });
 app.get('/staff/inquiries',async c=>{
  const v=viewer(c);if(!v||!await one(c,'SELECT 1 WHERE '+inquiryStaffGate,v.id))return error(c,'문의 관리 권한이 없습니다.',403);
  const pending=c.req.query('pending')!=='0',before=idOf(c.req.query('before'))||Number.MAX_SAFE_INTEGER;
  const rows=await all<Inquiry>(c,'SELECT id,owner_id,title,created_at,answered_at FROM inquiries WHERE id<?'+(pending?' AND answered_at IS NULL':'')+' AND '+inquiryStaffGate+' ORDER BY id DESC LIMIT 51',before,v.id);
  return page(c,'1:1 문의 관리','<div class="inline">'+link('/staff/inquiries','답변 대기','btn secondary')+link('/staff/inquiries?pending=0','전체','btn secondary')+'</div>'+inquiryList(rows.slice(0,50),'/staff/inquiries')+(rows.length>50?link('/staff/inquiries?pending='+(pending?1:0)+'&before='+rows[49].id,'다음','btn secondary'):'')+link('/staff','위임 관리','btn secondary'));
 });
 app.get('/staff/inquiries/:id',async c=>{
  const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
  const r=await one<Inquiry>(c,'SELECT * FROM inquiries WHERE id=? AND '+inquiryStaffGate,idOf(c.req.param('id')),v.id);
  if(!r)return error(c,'문의를 찾을 수 없습니다.',404);
  return page(c,r.title,(r.parent_id?'<p>'+link('/staff/inquiries/'+r.parent_id,'이전 문의')+'</p>':'')+inquiryDetail(r)+(r.answered_at?'':form('/staff/inquiries/'+r.id,token(c),area('답변','answer','','required maxlength="4000"')+button('답변 확정')))+link('/staff/inquiries','문의 관리','btn secondary'));
 });
 app.post('/staff/inquiries/:id',async c=>{
  const v=viewer(c),answer=field(c,'answer').trim();if(!v)return error(c,'로그인이 필요합니다.',403);
  if(!answer||answer.length>4000)return error(c,'답변 내용을 확인하세요.');
  if(!await rate(c,'inquiry-answer:'+v.id,30,3600))return error(c,'요청이 너무 많습니다.',429);
  const r=await one<{id:number}>(c,inquiryAnswerSql,answer,v.id,idOf(c.req.param('id')),v.id);
  if(!r)return error(c,'권한 또는 문의 상태가 변경되었습니다.',409);
  return redirect(c,'/staff/inquiries/'+r.id);
 });
 app.get('/polls',async c=>{
  const rows=await all<Poll>(c,'SELECT id,title,min_level,enabled,closes_at,vote_count FROM polls WHERE enabled=1 AND min_level<=? ORDER BY id DESC LIMIT 100',level(c));
  return page(c,'설문조사',table(['설문','종료일','참여'],rows.map(p=>[link('/polls/'+p.id,p.title),fmtDate(p.closes_at),e(p.vote_count)]))+'<p class="muted">설문 참여는 로그인 후 가능하며 한 회원당 한 번입니다.</p>');
 });
 app.get('/polls/:id',async c=>{
  const p=await one<Poll>(c,'SELECT * FROM polls WHERE id=? AND enabled=1 AND min_level<=?',idOf(c.req.param('id')),level(c));
  if(!p)return error(c,'설문에 접근할 수 없습니다.',404);
  const v=viewer(c),counts=pollCounts(p),vote=v?await one<{choice:number}>(c,'SELECT choice FROM poll_votes WHERE poll_id=? AND user_id=?',p.id,v.id):null;
  return page(c,p.title,pollDetail(p,counts,vote?.choice??null,token(c),!!v&&p.closes_at>now()&&p.vote_count<5000)+link('/polls','설문 목록','btn secondary'));
 });
 app.post('/polls/:id/vote',async c=>{
  const v=viewer(c),id=idOf(c.req.param('id')),choice=field(c,'choice');
  if(!v||!id||!/^[0-5]$/.test(choice))return error(c,'투표 조건을 확인하세요.',403);
  if(!await rate(c,'poll:'+v.id,20,3600))return error(c,'요청이 너무 많습니다.',429);
  try{const row=await one(c,pollVoteSql,id,v.id,Number(choice));if(!row)return error(c,'이미 참여한 설문입니다.',409);}catch(err){if(String(err).includes('point_expiry_limit'))return error(c,'포인트 만료 정산 후 다시 시도하세요.',409);if(String(err).includes('point_cap'))return error(c,'포인트 잔액 한도로 투표를 완료할 수 없습니다.',409);if(String(err).includes('poll_vote_denied'))return error(c,'설문 참여 조건을 확인하세요.',403);throw err;}
  return redirect(c,'/polls/'+id);
 });
 // The existing /admin/* middleware must be registered before mounting this module.
 app.get('/admin/staff',async c=>{
  const rawAfter=c.req.query('after'),after=idOf(rawAfter);if(rawAfter!==undefined&&!after)return error(c,'회원 목록 조건을 확인하세요.');
  const result=await c.env.DB.batch([stmt(c,'SELECT g.*,u.username FROM staff_grants g JOIN users u ON u.id=g.user_id ORDER BY g.user_id,g.capability,g.scope_id LIMIT 500'),stmt(c,staffOverviewSql,after)]);
  const grants=result[0].results as (Grant&{username:string})[],members=result[1].results as StaffOverviewRow[],rows=members.slice(0,50);
  const overview='<h2>회원별 통합 권한 관리</h2><p class="muted">문의·공지·메뉴·FAQ·설문·게시판 표시 위임을 회원별로 한 화면에서 관리합니다.</p>'+link('/admin/users?role=member&status=1','회원 검색 및 선택','btn secondary')+table(['회원','닉네임','권한 수','관리'],rows.map(u=>[e(u.username)+' (#'+u.id+')',e(u.display_name),e(u.n),link(staffMemberPath(u.id),'권한 관리')]))+'<div class="pagination">'+(after?link('/admin/staff','처음'):'')+(members.length>50?link('/admin/staff?after='+rows.at(-1)!.id,'다음'):'')+'</div>';
  const label=(k:string)=>k==='inquiry'?'문의 답변':k==='board'?'게시판 공지':'그룹 공지';
  return page(c,'위임 권한 관리',overview+'<h2>문의·공지 위임 내역</h2>'+table(['회원','권한','범위 ID','관리'],grants.map(g=>[link(staffMemberPath(g.user_id),g.username),e(label(g.capability)),e(g.scope_id),form('/admin/staff/revoke',token(c),'<input type="hidden" name="user_id" value="'+g.user_id+'"><input type="hidden" name="capability" value="'+e(g.capability)+'"><input type="hidden" name="scope_id" value="'+g.scope_id+'">'+button('회수'))]))+'<h2>권한 추가</h2>'+form('/admin/staff',token(c),'<div class="form-grid">'+input('회원 ID','user_id','','number','required min="1"')+radioOptions('권한','capability',[['inquiry','문의 답변'],['board','게시판 공지'],['group','그룹 공지']],'inquiry')+input('범위 ID (문의는 0)','scope_id',0,'number','required min="0"')+'</div>'+button('위임'))+'<p class="muted">최고관리자 권한은 위임하지 않습니다. 게시판·그룹 권한은 공개 글 공지 설정·해제로 제한합니다.</p>'+link('/staff','위임 관리 화면','btn secondary'),200,true);
 });
 app.get('/admin/staff/member/:id',async c=>{
  const id=idOf(c.req.param('id'));if(!id)return error(c,'회원을 확인하세요.');
  const member=await one<StaffMember>(c,staffMemberSql,id);if(!member)return error(c,'일반 회원을 찾을 수 없습니다.',404);
  const eligible=member.active===1&&member.withdrawn_at===null;
  const result=await c.env.DB.batch([stmt(c,staffMemberGrantsSql,id,id,id,id),stmt(c,staffMemberGroupsSql,id),...(eligible?staffTargetsSql.map(sql=>stmt(c,sql)):[])]);
  return page(c,'회원별 통합 권한 관리',staffMemberMarkup(member,result[0].results as StaffMemberGrant[],result.slice(2).map(r=>r.results as StaffTarget[]),result[1].results as StaffGroup[],token(c)),200,true);
 });
 app.post('/admin/staff',async c=>{
  const user=idOf(field(c,'user_id')),scope=Number(field(c,'scope_id')),kind=grantInput(field(c,'capability'),scope);
  if(!user||!kind||!/^\d{1,16}$/.test(field(c,'scope_id')))return error(c,'위임 정보를 확인하세요.');
  try{const r=await c.env.DB.batch([stmt(c,'INSERT INTO staff_grants(user_id,capability,scope_id) SELECT ?,?,? WHERE '+adminGuard+' ON CONFLICT DO NOTHING RETURNING user_id',user,kind,scope,viewer(c)!.id),staffAudit(c,'staff.grant',user+':'+kind+':'+scope)]);
  if(!r[0].results.length)return error(c,'이미 위임되었거나 권한이 변경되었습니다.',409);}catch(err){if(String(err).includes('staff_grant_invalid'))return error(c,'활성 일반 회원, 범위 ID 및 위임 한도를 확인하세요.');throw err;}
  return redirect(c,staffMemberReturn(c.get('fields'),user,'/admin/staff'));
 });
 app.post('/admin/staff/revoke',async c=>{
  const user=idOf(field(c,'user_id')),scope=Number(field(c,'scope_id')),kind=grantInput(field(c,'capability'),scope);
  if(!user||!kind||!/^\d{1,16}$/.test(field(c,'scope_id')))return error(c,'위임 정보를 확인하세요.');
  await c.env.DB.batch([stmt(c,'DELETE FROM staff_grants WHERE user_id=? AND capability=? AND scope_id=? AND '+adminGuard,user,kind,scope,viewer(c)!.id),staffAudit(c,'staff.revoke',user+':'+kind+':'+scope)]);
  return redirect(c,staffMemberReturn(c.get('fields'),user,'/admin/staff'));
 });
 app.get('/admin/polls',async c=>{
  const rows=await all<Poll>(c,'SELECT * FROM polls ORDER BY id DESC LIMIT 100');
  return page(c,'설문 관리',table(['설문','종료일','참여','상태'],rows.map(p=>[e(p.title),fmtDate(p.closes_at),e(p.vote_count),form('/admin/polls/'+p.id,token(c),'<input type="hidden" name="enabled" value="'+(p.enabled?0:1)+'">'+button(p.enabled?'숨김':'표시'))]))+'<h2>새 설문 (초안)</h2>'+form('/admin/polls',token(c),input('제목','title','','text','required maxlength="120"')+area('선택지 (줄마다 1개, 2~6개)','options','','required maxlength="606"')+input('참여 최소 등급','min_level',1,'number','required min="1" max="9"')+input('기간 (일)','days',7,'number','required min="1" max="365"')+input('참여 포인트 (0~1000)','reward_points',0,'number','required min="0" max="1000"')+button('생성'))+'<p class="muted">제목·선택지·기간·참여 포인트는 생성 후 수정하지 않습니다. 포인트 기능이 켜진 경우에만 일반 회원에게 1회 지급합니다. 설문 최대 100개, 설문별 5,000표.</p>',200,true);
 });
 app.post('/admin/polls',async c=>{
  const p=pollInput(c.get('fields'),now());if(!p)return error(c,'설문 내용을 확인하세요.');
  try{await c.env.DB.batch([stmt(c,'INSERT INTO polls(title,options,min_level,closes_at,created_by,reward_points) VALUES(?,?,?,?,?,?)',p.title,p.options,p.level,p.closes,viewer(c)!.id,p.reward),staffAudit(c,'poll.create',p.title)]);}catch(err){if(String(err).includes('poll_invalid'))return error(c,'설문 생성 조건 또는 보관 한도를 확인하세요.',409);throw err;}
  return redirect(c,'/admin/polls');
 });
 app.post('/admin/polls/:id',async c=>{
  const raw=field(c,'enabled'),id=idOf(c.req.param('id'));if(!id||!['0','1'].includes(raw))return error(c,'설문 상태를 확인하세요.');
  await c.env.DB.batch([stmt(c,'UPDATE polls SET enabled=? WHERE id=? AND enabled<>? AND '+adminGuard,Number(raw),id,Number(raw),viewer(c)!.id),staffAudit(c,'poll.visibility',String(id))]);
  return redirect(c,'/admin/polls');
 });
 app.get('/admin/board-policy',async c=>{
  const boards=await all<Board>(c,'SELECT id,name FROM boards ORDER BY id LIMIT 100');
  return page(c,'게시판 작성 정책',table(['게시판','정책'],boards.map(b=>[e(b.name),link('/admin/board-policy/'+b.id,'설정')]))+'<h2>선택 게시판 작성 정책 일괄 적용</h2>'+form('/admin/board-policy/batch',token(c),'<p class="muted">최대 20개. 선택한 게시판의 작성 정책 항목만 같은 값으로 교체합니다. 읽기·쓰기 등급과 포인트·비밀글 정책은 변경하지 않습니다.</p><div class="form-grid">'+boards.map(b=>'<label><input type="checkbox" name="board_'+b.id+'" value="1"> '+e(b.name)+'</label>').join('')+'</div>'+authorPolicyFields(defaultAuthorPolicy)+'<label><input type="checkbox" name="confirm" value="1" required> 선택한 정책을 교체합니다.</label>'+button('선택 적용')),200,true);
 });
 app.get('/admin/board-policy/:id',async c=>{
  const b=await one<Board>(c,'SELECT * FROM boards WHERE id=?',idOf(c.req.param('id')));
  if(!b)return error(c,'게시판이 없습니다.',404);
  return page(c,b.name+' 작성 정책',authorPolicyForm(b,token(c),b.id)+'<p class="muted">댓글 수 제한은 일반 작성자의 글 수정·삭제에 적용합니다. 기존 게시글과 최고관리자 권한은 유지합니다.</p>',200,true);
 });
 app.post('/admin/board-policy/batch',async c=>{
  const ids=selectedBoards(c.get('fields')),p=authorPolicy(c.get('fields')),uid=viewer(c)!.id;
  if(!ids||!p||field(c,'confirm')!=='1')return error(c,'선택 게시판 및 정책을 확인하세요.');
  if(!await rate(c,'board-policy-batch:'+uid,20,3600))return error(c,'요청이 너무 많습니다.',429);
  const raw=JSON.stringify(ids),r=await c.env.DB.batch([stmt(c,'UPDATE boards SET body_min=?,body_max=?,write_template=?,edit_comment_limit=?,delete_comment_limit=?,search_enabled=?,gallery_preview=?,reply_enabled=?,extra_label_1=?,extra_label_2=? WHERE id IN (SELECT value FROM json_each(?)) AND (SELECT COUNT(*) FROM boards WHERE id IN (SELECT value FROM json_each(?)))=? AND '+adminGuard,p.body_min,p.body_max,p.write_template,p.edit_comment_limit,p.delete_comment_limit,p.search_enabled,p.gallery_preview,p.reply_enabled,p.extra_label_1,p.extra_label_2,raw,raw,ids.length,uid),stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT ?,'board.policy_batch',? WHERE changes()=?",uid,ids.join(','),ids.length)]);
  if(r[0].meta.changes!==ids.length)return error(c,'대상 또는 권한이 변경되었습니다.',409);
  return redirect(c,'/admin/board-policy');
 });
 app.post('/admin/board-policy/:id',async c=>{
  const id=idOf(c.req.param('id')),p=authorPolicy(c.get('fields'));if(!id||!p)return error(c,'작성 정책을 확인하세요.');
  const r=await c.env.DB.batch([stmt(c,'UPDATE boards SET body_min=?,body_max=?,write_template=?,edit_comment_limit=?,delete_comment_limit=?,search_enabled=?,gallery_preview=?,reply_enabled=?,extra_label_1=?,extra_label_2=? WHERE id=? AND '+adminGuard,p.body_min,p.body_max,p.write_template,p.edit_comment_limit,p.delete_comment_limit,p.search_enabled,p.gallery_preview,p.reply_enabled,p.extra_label_1,p.extra_label_2,id,viewer(c)!.id),staffAudit(c,'board.policy',String(id))]);
  if(!r[0].meta.changes)return error(c,'게시판을 찾을 수 없습니다.',404);
  return redirect(c,'/admin/board-policy/'+id);
 });
}
