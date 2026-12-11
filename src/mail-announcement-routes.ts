import type {Hono} from 'hono';
import type {C,Bindings,Vars} from './index.ts';
import {escapeHtml as e} from './security.ts';
import {input,area,form,button,link,table,fmtDate} from './views.ts';
import {mailUsageSql} from './mail.ts';
import {MAIL_PLAN_CAP,announcementAudienceSql,planText,planNumber,planBudget,planListSql,planDetailSql,planCreateSql,planEditSql,planReviewSql,planReopenSql,planCancelSql,type MailPlan,type PlanStatus} from './mail-announcements.ts';
type Services={page:(c:C,title:string,body:string,status?:200,admin?:boolean)=>Promise<Response>;error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>};
const root='/admin/mail-announcements';
const uid=(c:C)=>c.get('viewer')?.id??0;
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const token=(c:C)=>c.get('csrf');
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const all=async<T>(c:C,sql:string,...args:unknown[])=>(await stmt(c,sql,...args).all<T>()).results;
const labels:Record<PlanStatus,string>={draft:'초안',reviewed:'검토 완료 (발송 안 됨)',cancelled:'취소'};
const warning='<p class="notice">검토용 계획입니다. 어떤 상태에서도 메일 발송, 발송 예약, 수신자 목록 저장·내보내기를 하지 않습니다.</p>';
const hidden=(revision:number)=>'<input type="hidden" name="revision" value="'+revision+'">';
const fields=(subject='',body='')=>input('제목','subject',subject,'text','required maxlength="120"')+area('서비스 공지 본문 (일반 텍스트)','body',body,'required maxlength="4000" rows="10"');
const confirmed=(label:string)=>'<label><input type="checkbox" name="confirm" value="1" required> '+e(label)+'</label>';
const detail=(id:number)=>root+'/'+id;
async function audience(c:C){
 const rows=await c.env.DB.batch([stmt(c,announcementAudienceSql),stmt(c,mailUsageSql)]);
 const n=Number((rows[0].results[0] as {n:number})?.n??0),usage=rows[1].results[0] as {day_attempts:number;month_attempts:number}|undefined;
 const p=planBudget(c.env,usage??{day_attempts:0,month_attempts:0},n);
 return {n,markup:table(['항목','현재 값'],[['현재 수신 동의·인증 활성 회원',e(n)+'명'],['메일 제공자 설정',p.configured?'형식 준비 (실제 연결 미검증)':'미설정 또는 오류'],['오늘 공통 한도 잔여 (UTC)',e(p.daily)],['이번 달 공통 한도 잔여 (UTC)',e(p.monthly)],['오늘 계산상 최대 시도 수',e(p.todayPotential)],['이번 달 계산상 최대 시도 수',e(p.monthPotential)],['실제 공지 발송 가능 수','0 (미구현)']])+'<p class="muted">주소 유효성·실제 전달·외부 제공자 과금은 확인하지 않습니다. 계산값은 계정 보호용 메일과 공유하는 현재 앱 한도이며 예약 또는 발송 승인이 아닙니다. 이후 수신 철회나 다른 메일 시도에 따라 바뀝니다.</p>'};
}
export function mountAnnouncementRoutes(app:Hono<{Bindings:Bindings;Variables:Vars}>,{page,error,rate}:Services){
 const permitted=async(c:C)=>await rate(c,'mail-plan:'+uid(c),30,3600);
 app.get(root,async c=>{
  const [rows,a]=await Promise.all([all<Pick<MailPlan,'id'|'subject'|'status'|'revision'|'updated_at'|'reviewed_count'>>(c,planListSql),audience(c)]);
  return page(c,'공지 메일 검토 계획',warning+'<h2>현재 동의 및 앱 한도</h2>'+a.markup+'<h2>계획 '+rows.length+' / '+MAIL_PLAN_CAP+'</h2>'+table(['번호','제목','상태','최근 변경','검토 당시 인원'],rows.map(r=>[e(r.id),link(detail(r.id),r.subject),e(labels[r.status]),fmtDate(r.updated_at),r.reviewed_count===null?'—':e(r.reviewed_count)]))+(rows.length<MAIL_PLAN_CAP?'<h2>새 초안</h2>'+form(root,token(c),fields()+button('초안 저장')):'<p class="muted">보존 한도에 도달했습니다. 기록은 자동 삭제하지 않습니다.</p>')+link('/admin/mail','메일 연동 현황','btn secondary'),200,true);
 });
 app.post(root,async c=>{
  const text=planText(field(c,'subject'),field(c,'body'));
  if(!text)return error(c,'제목 및 본문을 확인하세요. (제목 120자, 본문 4,000자)');
  if(!await permitted(c))return error(c,'요청이 너무 많습니다.',429);
  try{
   const row=await one<{id:number}>(c,planCreateSql,text.subject,text.body,uid(c),uid(c),uid(c));
   if(!row)return error(c,'초안을 저장할 수 없습니다.',409);
   return c.redirect(detail(row.id),303);
  }catch(err){if(String(err).includes('mail_plan_unavailable'))return error(c,'저장 권한 또는 계획 보존 한도를 확인하세요.',409);throw err;}
 });
 app.get(root+'/:id',async c=>{
  const id=planNumber(c.req.param('id'));if(id===null)return error(c,'계획이 없습니다.',404);
  const [row,a]=await Promise.all([one<MailPlan>(c,planDetailSql,id),audience(c)]);
  if(!row)return error(c,'계획이 없습니다.',404);
  const path=detail(id),revision=hidden(row.revision),preview='<h2>텍스트 미리보기 (발송 없음)</h2><p><strong>'+e('[CloudBoard 공지] '+row.subject)+'</strong></p><p>'+e(row.body).replace(/\n/g,'<br>')+'</p><p class="muted">수신 설정은 회원정보에서 변경할 수 있습니다. 실제 발송용 수신거부 링크는 아직 구현하지 않았습니다.</p>';
  let actions='';
  if(row.status==='draft')actions='<h2>초안 수정</h2>'+form(path+'/edit',token(c),revision+fields(row.subject,row.body)+button('수정 저장'))+form(path+'/review',token(c),revision+confirmed('서비스 공지의 내용과 현재 수신 동의 기준을 검토했습니다. 발송 요청이 아님을 확인합니다.')+button('검토 완료 기록'));
  else if(row.status==='reviewed')actions=form(path+'/reopen',token(c),revision+confirmed('기존 검토 상태를 해제하고 초안으로 되돌립니다.')+button('초안으로 되돌리기'));
  if(row.status!=='cancelled')actions+=form(path+'/cancel',token(c),revision+confirmed('계획을 취소하고 이력은 보존합니다.')+button('계획 취소'));
  return page(c,'공지 메일 계획 #'+id,warning+'<p>상태: '+e(labels[row.status])+' · 수정 번호 '+row.revision+'</p>'+(row.reviewed_at!==null?'<p>검토 당시 동의 회원 '+e(row.reviewed_count)+'명 · '+fmtDate(row.reviewed_at)+' · 검토자 #'+e(row.reviewed_by)+'</p>':'')+preview+'<h2>현재 수신 동의 및 한도</h2>'+a.markup+actions+link(root,'계획 목록','btn secondary'),200,true);
 });
 app.post(root+'/:id/:action',async c=>{
  const id=planNumber(c.req.param('id')),revision=planNumber(field(c,'revision'),true),action=c.req.param('action')||'';
  if(!['edit','review','reopen','cancel'].includes(action))return error(c,'지원하지 않는 기능입니다.',404);
  if(id===null||revision===null||revision>1000000)return error(c,'계획 번호 또는 수정 번호가 올바르지 않습니다.');
  const text=action==='edit'?planText(field(c,'subject'),field(c,'body')):null;
  if(action==='edit'?!text:field(c,'confirm')!=='1')return error(c,'입력값 또는 명시적 확인이 필요합니다.');
  if(!await permitted(c))return error(c,'요청이 너무 많습니다.',429);
  const args=[uid(c),id,revision,uid(c)];
  try{
   const row=await (action==='edit'?one(c,planEditSql,text!.subject,text!.body,...args):action==='review'?one(c,planReviewSql,uid(c),...args):one(c,action==='reopen'?planReopenSql:planCancelSql,...args));
   if(!row)return error(c,'계획 상태 또는 수정 번호가 바뀌었습니다. 다시 확인하세요.',409);
   return c.redirect(detail(id),303);
  }catch(err){if(String(err).includes('mail_plan_'))return error(c,'계획을 변경할 수 없습니다.',409);throw err;}
 });
}
