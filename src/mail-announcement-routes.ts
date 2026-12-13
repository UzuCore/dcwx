import type {Hono} from 'hono';
import type {C,Bindings,Vars} from './index.ts';
import {escapeHtml as e,digest} from './security.ts';
import {input,area,form,button,link,table,fmtDate} from './views.ts';
import {mailUsageSql} from './mail.ts';
import {effectiveMail} from './mail-config.ts';
import {ANNOUNCEMENT_BATCH,announcementOrigin,deliveryStatsSql,deliveryRemainingSql,dispatchAnnouncement,unsubscribePath,unsubscribeSql,unsubscribeToken,type DeliveryStats} from './mail-delivery.ts';
import {MAIL_PLAN_CAP,announcementAudienceSql,planText,planNumber,planBudget,planListSql,planDetailSql,planCreateSql,planEditSql,planReviewSql,planReopenSql,planCancelSql,type MailPlan,type PlanStatus} from './mail-announcements.ts';
type Services={page:(c:C,title:string,body:string,status?:200,admin?:boolean)=>Promise<Response>;error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>};
const root='/admin/mail-announcements';
const uid=(c:C)=>c.get('viewer')?.id??0;
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const token=(c:C)=>c.get('csrf');
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const all=async<T>(c:C,sql:string,...args:unknown[])=>(await stmt(c,sql,...args).all<T>()).results;
const labels:Record<PlanStatus,string>={draft:'초안',reviewed:'검토 완료',cancelled:'취소'};
const warning='<p class="notice">검토 완료 자체는 발송 요청이 아닙니다. 실제 발송은 연결 및 발송 활성화 후 별도 실행하며, 주소 목록은 표시·내보내지 않습니다.</p>';
const hidden=(revision:number)=>'<input type="hidden" name="revision" value="'+revision+'">';
const fields=(subject='',body='')=>input('제목','subject',subject,'text','required maxlength="120"')+area('서비스 공지 본문 (일반 텍스트)','body',body,'required maxlength="4000" rows="10"');
const confirmed=(label:string)=>'<label><input type="checkbox" name="confirm" value="1" required> '+e(label)+'</label>';
const detail=(id:number)=>root+'/'+id;
const enabled=async(c:C)=>announcementOrigin(await effectiveMail(c))===new URL(c.req.url).origin;
async function audience(c:C){
 const rows=await c.env.DB.batch([stmt(c,announcementAudienceSql),stmt(c,mailUsageSql)]);
 const n=Number((rows[0].results[0] as {n:number})?.n??0),usage=rows[1].results[0] as {day_attempts:number;month_attempts:number}|undefined;
 const p=planBudget(await effectiveMail(c),usage??{day_attempts:0,month_attempts:0},n);
 return {n,available:p.todayPotential,markup:table(['항목','현재 값'],[['현재 수신 동의·인증 활성 회원',e(n)+'명'],['메일 제공자 설정',p.configured?'형식 준비 (실제 연결 미검증)':'미설정 또는 오류'],['오늘 공통 한도 잔여 (UTC)',e(p.daily)],['이번 달 공통 한도 잔여 (UTC)',e(p.monthly)],['오늘 계산상 최대 시도 수',e(p.todayPotential)],['이번 달 계산상 최대 시도 수',e(p.monthPotential)],['공지 발송',(await enabled(c))?'활성 (실제 전달 미검증)':'0 (발송 비활성)']])+'<p class="muted">주소 유효성·실제 전달·외부 제공자 과금은 확인하지 않습니다. 계산값은 계정 보호용 메일과 공유하는 현재 앱 한도이며 예약 또는 발송 승인이 아닙니다. 이후 수신 철회나 다른 메일 시도에 따라 바뀝니다.</p>'};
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
  const [row,a,stats,remaining]=await Promise.all([one<MailPlan>(c,planDetailSql,id),audience(c),one<DeliveryStats>(c,deliveryStatsSql,id),one<{n:number}>(c,deliveryRemainingSql,id)]);
  if(!row)return error(c,'계획이 없습니다.',404);
  const path=detail(id),revision=hidden(row.revision),preview='<h2>텍스트 미리보기 (발송 없음)</h2><p><strong>'+e('[CloudBoard 공지] '+row.subject)+'</strong></p><p>'+e(row.body).replace(/\n/g,'<br>')+'</p><p class="muted">발송 메일에는 수신 거부 링크가 자동 추가됩니다.</p>';
  const delivered=stats?.attempts??0,left=remaining?.n??0;
  const history='<h2>발송 현황</h2>'+table(['항목','인원'],[['제공자 접수',e(stats?.accepted??0)],['실패 또는 결과 미확정 (자동 재발송 없음)',e(stats?.uncertain??0)],['지원하지 않는 주소',e(stats?.invalid??0)],['현재 발송 대상 중 미처리',e(left)]])+'<p class="muted">제공자 접수는 실제 받은편지함 전달을 보장하지 않습니다. 검토 시점까지 동의하고 발송 시점에도 동의 중인 회원에게만 발송합니다.</p>';
  let actions='';
  if(row.status==='draft')actions='<h2>초안 수정</h2>'+form(path+'/edit',token(c),revision+fields(row.subject,row.body)+button('수정 저장'))+form(path+'/review',token(c),revision+confirmed('서비스 공지의 내용과 현재 수신 동의 기준을 검토했습니다. 발송 요청이 아님을 확인합니다.')+button('검토 완료 기록'));
  else if(row.status==='reviewed'){
   if(!delivered)actions=form(path+'/reopen',token(c),revision+confirmed('기존 검토 상태를 해제하고 초안으로 되돌립니다.')+button('초안으로 되돌리기'));
   if((await enabled(c))&&a.available>0&&left>0)actions+=form(path+'/send',token(c),revision+'<input type="hidden" name="processed" value="'+delivered+'">'+confirmed('수신 동의 회원에게 이번 공지 메일을 실제 발송합니다.')+button('다음 최대 '+ANNOUNCEMENT_BATCH+'명 발송'));
  }
  if(row.status!=='cancelled')actions+=form(path+'/cancel',token(c),revision+confirmed('계획을 취소하고 이력은 보존합니다.')+button('계획 취소'));
  return page(c,'공지 메일 계획 #'+id,warning+'<p>상태: '+e(row.status==='reviewed'&&!delivered?'검토 완료 (발송 안 됨)':labels[row.status])+' · 수정 번호 '+row.revision+'</p>'+(row.reviewed_at!==null?'<p>검토 당시 동의 회원 '+e(row.reviewed_count)+'명 · '+fmtDate(row.reviewed_at)+' · 검토자 #'+e(row.reviewed_by)+'</p>':'')+preview+'<h2>현재 수신 동의 및 한도</h2>'+a.markup+history+actions+link(root,'계획 목록','btn secondary'),200,true);
 });
 app.post(root+'/:id/:action',async c=>{
  const id=planNumber(c.req.param('id')),revision=planNumber(field(c,'revision'),true),action=c.req.param('action')||'';
  if(!['edit','review','reopen','cancel','send'].includes(action))return error(c,'지원하지 않는 기능입니다.',404);
  if(id===null||revision===null||revision>1000000)return error(c,'계획 번호 또는 수정 번호가 올바르지 않습니다.');
  const text=action==='edit'?planText(field(c,'subject'),field(c,'body')):null;
  if(action==='edit'?!text:field(c,'confirm')!=='1')return error(c,'입력값 또는 명시적 확인이 필요합니다.');
  if(!await permitted(c))return error(c,'요청이 너무 많습니다.',429);
  if(action==='send'){
   if(!(await enabled(c)))return error(c,'공지 메일 발송이 활성화되지 않았습니다.',409);
   const processed=planNumber(field(c,'processed'),true);
   if(processed===null||processed>=5000)return error(c,'발송 현황을 다시 확인하세요.');
   const result=await dispatchAnnouncement(await effectiveMail(c),c.env.DB,id,revision,uid(c),processed);
   if(!result.processed)return error(c,result.stop==='budget'?'메일 발송 한도를 확인하세요.':'현재 발송 대상이나 계획 상태를 다시 확인하세요.',409);
   return c.redirect(detail(id),303);
  }
  const args=[uid(c),id,revision,uid(c)];
  try{
   const row=await (action==='edit'?one(c,planEditSql,text!.subject,text!.body,...args):action==='review'?one(c,planReviewSql,uid(c),...args):one(c,action==='reopen'?planReopenSql:planCancelSql,...args));
   if(!row)return error(c,'계획 상태 또는 수정 번호가 바뀌었습니다. 다시 확인하세요.',409);
   return c.redirect(detail(id),303);
  }catch(err){if(String(err).includes('mail_plan_'))return error(c,'계획을 변경할 수 없습니다.',409);throw err;}
 });
 // GET never changes consent (mail scanners and prefetch are harmless).
 // Minimal page, no external resources or identity disclosure; use origin-only
 // referrers so native form POST retains Origin without forwarding the token.
 app.get(unsubscribePath,c=>{
  c.header('Referrer-Policy','origin');c.header('X-Robots-Tag','noindex, nofollow');
  const raw=c.req.query('token')??'';
  if(!unsubscribeToken(raw))return c.text('수신 거부 링크를 확인하세요.',400);
  return c.html('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>공지 메일 수신 거부</title><main><h1>공지 메일 수신 거부</h1><p>아래 버튼을 누르면 해당 수신 동의가 철회됩니다.</p>'+form(unsubscribePath,token(c),'<input type="hidden" name="token" value="'+e(raw)+'">'+button('수신 거부 확인'))+'</main></html>');
 });
 app.post(unsubscribePath,async c=>{
  c.header('Referrer-Policy','origin');c.header('X-Robots-Tag','noindex, nofollow');
  const raw=field(c,'token');
  if(!unsubscribeToken(raw))return c.text('수신 거부 링크를 확인하세요.',400);
  if(!await rate(c,'mail-unsubscribe:'+(c.req.header('CF-Connecting-IP')||'local'),60,3600))return c.text('요청이 너무 많습니다.',429);
  await stmt(c,unsubscribeSql,await digest(raw)).run();
  return c.html('<!doctype html><html lang="ko"><meta charset="utf-8"><title>공지 메일 수신 거부</title><h1>수신 거부 요청을 처리했습니다.</h1><p>해당 동의가 아직 유효하면 철회되었습니다. 계정 인증 메일에는 영향을 주지 않습니다.</p></html>');
 });
}
