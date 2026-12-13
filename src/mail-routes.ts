import type {Hono} from 'hono';
import type {C,Bindings,Vars} from './index.ts';
import {escapeHtml as e,digest,randomToken,validPassword,verifyPassword} from './security.ts';
import {getCookie} from 'hono/cookie';
import {form,button,link,table,fmtDate,input,checkOption} from './views.ts';
import {mailMode,mailLimits,mailUsageSql,subscriptionSql,subscribeSql,MAIL_SUBSCRIBER_LIMIT,deliverReservedMail,reserveMailBudgetSql} from './mail.ts';
import {mailEntry,mailConfigKey,mailProviderKey,encryptResend,validResend,resendTestOnly} from './mail-config.ts';
import {gmailAdminCard,mountGmailRoutes} from './gmail-routes.ts';
import {oauthKeyReady,saveOAuthConfigSql} from './oauth-config.ts';
type Services={page:(c:C,title:string,body:string,status?:200,admin?:boolean)=>Promise<Response>;error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>};
const uid=(c:C)=>c.get('viewer')?.id??0;
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const token=(c:C)=>c.get('csrf');
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const account='/account/mail-preferences';
export function mountMailRoutes(app:Hono<{Bindings:Bindings;Variables:Vars}>,{page,error,rate}:Services){
 mountGmailRoutes(app,{error,rate});
 app.get('/admin/mail',async c=>{
  if(c.get('viewer')?.role!=='admin')return error(c,'관리자만 접근할 수 있습니다.',403);
  const entry=await mailEntry(c),config=entry.config,mode=mailMode(config),limits=mailLimits(config),[usage,subscribers]=await Promise.all([one<{day_attempts:number;month_attempts:number}>(c,mailUsageSql),one<{n:number}>(c,'SELECT COUNT(*) AS n FROM mail_subscriptions')]);
  const credentials=entry.credentials??{enabled:mailMode(entry.resend)==='resend',from:entry.resend.EMAIL_FROM??'',apiKey:entry.resend.RESEND_API_KEY??''};
  const settings='<h2>Resend 연동 설정</h2>'+input('발신 이메일','sender_display',credentials.from,'text','readonly autocomplete="off"')+input('Resend API 키 (전체 값)','key_display',credentials.apiKey,'text','readonly autocomplete="off" spellcheck="false"')+(oauthKeyReady(c.env)?form('/admin/mail/config',token(c),'<input type="hidden" name="revision" value="'+e(entry.revision)+'">'+input('발신 이메일','email_from',credentials.from,'email','maxlength="254"')+input('Resend API 키','api_key',credentials.apiKey,'text','maxlength="203" autocomplete="off" spellcheck="false"')+checkOption('Resend 사용','enabled',credentials.enabled?1:0)+input('현재 관리자 비밀번호','password','','password','required maxlength="128" autocomplete="current-password"')+button('Resend 설정 저장 및 사용')):'<p class="notice">암호화 키가 준비되지 않아 관리자 설정을 저장할 수 없습니다.</p>')+(mode==='resend'?form('/admin/mail/test',token(c),button('Resend 테스트 발송')):'')+'<p class="muted">테스트는 제공자의 delivered@resend.dev 시뮬레이터로만 발송합니다. 실제 사용자 수신 및 발신 도메인 인증과는 별도입니다. 키는 관리자에게만 표시하며 저장 시 암호화합니다.</p>';
  const note=c.req.query('test')==='accepted'?'<p class="notice">메일 테스트 요청 수락. 실제 수신은 받은 편지함에서 확인하세요.</p>':'';
  return page(c,'메일 연동 현황',note+(entry.invalid?'<p class="error">저장된 설정을 복호화할 수 없습니다.</p>':'')+(resendTestOnly(config)?'<p class="notice">현재 Resend 테스트 발신 주소입니다. 발신 도메인 인증 후 실제 발신 주소를 등록해야 회원 인증 메일을 사용할 수 있습니다.</p>':'')+await gmailAdminCard(c,entry)+(mode==='gmail'?form('/admin/mail/test',token(c),button('Gmail 시험 발송')):'')+settings+table(['항목','상태'],[['메일 연결',e({off:'미설정·중지',invalid:'설정 오류',binding:'기존 메일 바인딩',resend:'Resend 연결 설정',gmail:'Gmail API 연결'}[mode])],['오늘 발송 시도 (UTC)',e(usage?.day_attempts??0)+' / '+e(limits?.daily??'설정 오류')],['이번 달 발송 시도 (UTC)',e(usage?.month_attempts??0)+' / '+e(limits?.monthly??'설정 오류')],['공지 메일 수신 동의',e(subscribers?.n??0)+' / '+MAIL_SUBSCRIBER_LIMIT]])+'<p class="muted">인증·재설정·공지 메일은 동일한 앱 한도를 사용하며 실패한 발송 시도도 차감합니다. 공지 메일은 명시적으로 동의한 회원에게만 발송합니다.</p>'+link('/admin/registration-policy','회원가입 인증','btn secondary')+link('/admin/password-reset','비밀번호 재설정 설정','btn secondary')+link('/admin/mail-announcements','공지 메일 검토 계획','btn secondary')+link('/admin/social','소셜 로그인 API 키','btn secondary'),200,true);
 });
 app.post('/admin/mail/config',async c=>{
  if(c.get('viewer')?.role!=='admin')return error(c,'관리자만 접근할 수 있습니다.',403);
  if(!oauthKeyReady(c.env))return error(c,'암호화 설정을 확인하세요.',409);
  const password=field(c,'password'),enabled=field(c,'enabled'),revision=field(c,'revision');
  const config={enabled:enabled==='1',from:field(c,'email_from').trim(),apiKey:field(c,'api_key').trim()};
  if(!['0','1'].includes(enabled)||!validPassword(password)||!validResend(config)||!(/^[a-f0-9]{64}$/.test(revision)||revision==='new'))return error(c,'입력값을 확인하세요.');
  if(!await rate(c,'mail-config:'+uid(c),12,3600))return error(c,'요청이 너무 많습니다.',429);
  const session=getCookie(c,'cb_session')||'',sh=await digest(session),u=await one<{password_hash:string}>(c,"SELECT u.password_hash FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=? AND u.role='admin' AND u.active=1 AND u.withdrawn_at IS NULL AND s.token_hash=? AND s.expires_at>unixepoch()",uid(c),sh);
  if(!u||!await verifyPassword(password,u.password_hash))return error(c,'현재 비밀번호를 확인하세요.',403);
  const current=await mailEntry(c);
  if(current.revision!==revision)return error(c,'설정이 변경되었습니다. 다시 열어 저장하세요.',409);
  try{
   const cipher=await encryptResend(c.env,config);
   const result=await c.env.DB.batch([stmt(c,saveOAuthConfigSql,mailConfigKey,cipher,uid(c),u.password_hash,sh,mailConfigKey,current.stored??''),stmt(c,"INSERT INTO settings(key,value) SELECT ?, 'resend' WHERE changes()=1 ON CONFLICT(key) DO UPDATE SET value=excluded.value",mailProviderKey),stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT ?,'mail.config','resend' WHERE changes()=1",uid(c))]);
   if(!result[0].results.length)return error(c,'설정이 변경되었거나 인증이 만료되었습니다.',409);
   return c.redirect('/admin/mail',303);
  }catch{return error(c,'설정을 안전하게 저장할 수 없습니다.',500);}
 });
 app.post('/admin/mail/test',async c=>{
  if(c.get('viewer')?.role!=='admin')return error(c,'관리자만 접근할 수 있습니다.',403);
  const {config}=await mailEntry(c),limits=mailLimits(config);
  if(!['resend','gmail'].includes(mailMode(config))||!limits)return error(c,'Resend 설정을 확인하세요.');
  if(!await rate(c,'mail-test:'+uid(c),5,3600))return error(c,'요청이 너무 많습니다.',429);
  if(!await one(c,reserveMailBudgetSql+" AND EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin') RETURNING id",limits.daily,limits.monthly,uid(c)))return error(c,'메일 한도를 확인하세요.',409);
  if(!await deliverReservedMail(config,{to:mailMode(config)==='gmail'?config.EMAIL_FROM!:'delivered@resend.dev',subject:'DCWX integration test',text:mailMode(config)==='gmail'?'DCWX Gmail API 발송 확인 메일입니다.':'Synthetic provider delivery test. No real recipient.'},'cloudboard/test/'+randomToken()))return error(c,'메일 테스트 실패. 발송 서비스 설정을 확인하세요.',409);
  return c.redirect('/admin/mail?test=accepted',303);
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
