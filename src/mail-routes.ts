import type {Hono} from 'hono';
import type {C,Bindings,Vars} from './index.ts';
import {escapeHtml as e} from './security.ts';
import {form,button,link,table,fmtDate} from './views.ts';
import {mailMode,mailLimits,mailUsageSql,subscriptionSql,subscribeSql,MAIL_SUBSCRIBER_LIMIT} from './mail.ts';
type Services={page:(c:C,title:string,body:string,status?:200,admin?:boolean)=>Promise<Response>;error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>};
const uid=(c:C)=>c.get('viewer')?.id??0;
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const token=(c:C)=>c.get('csrf');
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const account='/account/mail-preferences';
export function mountMailRoutes(app:Hono<{Bindings:Bindings;Variables:Vars}>,{page,error,rate}:Services){
 app.get('/admin/mail',async c=>{
  const mode=mailMode(c.env),limits=mailLimits(c.env),[usage,subscribers]=await Promise.all([one<{day_attempts:number;month_attempts:number}>(c,mailUsageSql),one<{n:number}>(c,'SELECT COUNT(*) AS n FROM mail_subscriptions')]);
  return page(c,'메일 연동 현황','<p class="muted">연결 상태는 환경 설정 형식만 확인합니다. 실제 제공자의 키·발신 도메인 및 수신 성공 여부는 확인하지 않습니다.</p>'+table(['항목','상태'],[['메일 연결',e({off:'미설정·중지',invalid:'설정 오류',binding:'기존 메일 바인딩',resend:'Resend 환경 설정'}[mode])],['오늘 발송 시도 (UTC)',e(usage?.day_attempts??0)+' / '+e(limits?.daily??'설정 오류')],['이번 달 발송 시도 (UTC)',e(usage?.month_attempts??0)+' / '+e(limits?.monthly??'설정 오류')],['공지 메일 수신 동의',e(subscribers?.n??0)+' / '+MAIL_SUBSCRIBER_LIMIT]])+'<p class="muted">인증·재설정·공지 메일은 동일한 앱 한도를 사용하며 실패한 발송 시도도 차감합니다. 제공자 과금 및 실제 전달 수와는 다를 수 있습니다. 공지 메일은 명시적으로 동의한 회원에게만 발송하며 임의 주소 발송은 지원하지 않습니다. 키 및 수신 주소 목록은 이 화면에 표시하지 않습니다.</p>'+link('/admin/password-reset','비밀번호 재설정 설정','btn secondary')+link('/admin/mail-announcements','공지 메일 검토 계획','btn secondary'),200,true);
 });
 app.get(account,async c=>{
  const v=c.get('viewer');if(!v||v.role!=='member')return error(c,'일반 회원만 이용할 수 있습니다.',403);
  const p=await one<{email_verified_at:number|null;active:number;role:string;withdrawn_at:number|null;consent_at:number|null}>(c,subscriptionSql,v.id);
  if(!p||!p.active||p.role!=='member'||p.withdrawn_at!==null)return error(c,'회원 상태를 확인하세요.',403);
  const eligible=p.email_verified_at!==null;
  const preference=p.consent_at!==null?'<p>수신 동의 · '+fmtDate(p.consent_at)+'</p>'+form(account+'/revoke',token(c),button('공지 메일 수신 동의 철회')):eligible?form(account+'/subscribe',token(c),'<label><input type="checkbox" name="confirm" value="1" required> 향후 CloudBoard 서비스 공지 메일 수신에 자발적으로 동의합니다.</label>'+button('수신 동의')):'<p class="muted">등록 이메일 인증을 먼저 완료해야 합니다.</p>'+link('/account/email','이메일 인증','btn secondary');
  return page(c,'공지 메일 수신 설정','<p>기본은 미동의입니다. 가입·이메일 인증과 별도로 선택할 수 있으며 언제든 철회할 수 있습니다. 계정 보호에 필요한 인증·재설정 메일에는 이 설정이 적용되지 않습니다. 이메일 변경·탈퇴·차단 시 동의가 자동 해제됩니다. 공지 메일에는 수신 거부 링크가 포함됩니다.</p>'+preference+link('/account','회원정보','btn secondary'));
 });
 app.post(account+'/subscribe',async c=>{
  if(!uid(c)||c.get('viewer')?.role!=='member')return error(c,'일반 회원만 이용할 수 있습니다.',403);
  if(field(c,'confirm')!=='1')return error(c,'수신 동의 확인이 필요합니다.');
  if(!await rate(c,'mail-subscribe:'+uid(c),10,3600))return error(c,'요청이 너무 많습니다.',429);
  try{
   const row=await one(c,subscribeSql,uid(c));
   if(!row&&!await one(c,'SELECT 1 FROM mail_subscriptions WHERE user_id=?',uid(c)))return error(c,'인증한 이메일 및 수신 동의 가능 한도를 확인하세요.',409);
  }catch(err){if(String(err).includes('mail_subscription_unavailable'))return error(c,'현재 수신 동의가 불가능합니다.',409);throw err;}
  return c.redirect(account,303);
 });
 app.post(account+'/revoke',async c=>{
  if(!uid(c)||c.get('viewer')?.role!=='member')return error(c,'일반 회원만 이용할 수 있습니다.',403);
  await stmt(c,'DELETE FROM mail_subscriptions WHERE user_id=?',uid(c)).run();
  return c.redirect(account,303);
 });
}
