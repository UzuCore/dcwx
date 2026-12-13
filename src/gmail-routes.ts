import type {Hono} from 'hono';
import type {C,Bindings,Vars} from './index.ts';
import {getCookie} from 'hono/cookie';
import {digest,equal,randomToken,validPassword,verifyPassword,escapeHtml as e} from './security.ts';
import {button,form,input,link} from './views.ts';
import {loadOAuthEntries,oauthKeyReady,saveOAuthConfigSql} from './oauth-config.ts';
import {gmailAuthorization,gmailClientValid,exchangeGmail,GMAIL_CALLBACK,type GmailClient} from './gmail-api.ts';
import {gmailConfigKey,gmailPendingKey,mailProviderKey,mailConfigKey,sealGmail,openGmail,mailEntry,type MailEntry} from './mail-config.ts';
import {deliverReservedMail,mailLimits,reserveMailBudgetSql} from './mail.ts';
type Services={error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>};
const admin='/admin/mail',uid=(c:C)=>c.get('viewer')?.id??0;
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const origin=(c:C)=>new URL(c.req.url).origin;
const sessionHash=async(c:C)=>{const s=getCookie(c,'cb_session')||'';return /^[a-f0-9]{64}$/.test(s)?digest(s):'';};
const authSql="EXISTS(SELECT 1 FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=? AND u.role='admin' AND u.active=1 AND u.withdrawn_at IS NULL AND u.password_hash=? AND s.token_hash=? AND s.expires_at>unixepoch())";
async function adminPassword(c:C,sh:string){return one<{password_hash:string}>(c,"SELECT u.password_hash FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=? AND u.role='admin' AND u.active=1 AND u.withdrawn_at IS NULL AND s.token_hash=? AND s.expires_at>unixepoch()",uid(c),sh);}
const revision=async(entry:MailEntry)=>digest(JSON.stringify([entry.stored,entry.gmailStored,entry.providerStored]));
type Pending={client:GmailClient;actor:number;session:string;passwordRevision:string;state:string;verifier:string;origin:string;expires:number;revision:string};
const failure=(c:C,reason:string)=>c.redirect(admin+'?gmail='+reason,303);
const providerSelectSql="INSERT INTO settings(key,value) SELECT ?,? WHERE changes()=1 ON CONFLICT(key) DO UPDATE SET value=excluded.value";
export async function gmailAdminCard(c:C,entry:MailEntry){
 const google=(await loadOAuthEntries(c.env.DB,c.env,origin(c))).find(x=>x.provider==='google')?.config;
 const client=entry.gmail??{from:entry.gmailSender,clientId:google?.clientId??'',secret:google?.secret??''};
 const messages:Record<string,string>={connected:'Gmail 연결 및 자기 계정 시험 발송 요청이 수락되었습니다. 받은 편지함을 확인한 뒤 가입 인증을 활성화하세요.',expired:'연결 요청이 만료되었거나 현재 관리자 세션과 일치하지 않습니다. 다시 시작하세요.',oauth:'Google 인증 실패: Gmail API 활성화, Redirect URI, 동의 범위 및 정확한 Gmail 계정을 확인하세요.',test:'Gmail 인증은 완료되었지만 시험 발송을 수락하지 않았습니다. Gmail API 활성화 및 발송 한도를 확인하세요. 기존 발송 설정은 유지됩니다.',changed:'다른 관리자가 메일 설정을 변경했습니다. 다시 연결하세요.'};
 const result=c.req.query('gmail')||'';
 const ready=oauthKeyReady(c.env);
 return '<h2>Gmail API 연동</h2>'+(Object.hasOwn(messages,result)?'<p class="'+(result==='connected'?'notice':'error')+'">'+e(messages[result])+'</p>':'')+'<p class="muted">'+(entry.gmail?'연결된 Gmail: '+e(entry.gmail.from)+(entry.selected==='gmail'?' · 사용 중':' · 보존됨'):'미연결')+' · Gmail 발송 권한만 요청하며 받은 편지함을 읽지 않습니다.</p>'+link('https://console.cloud.google.com/apis/library/gmail.googleapis.com','Gmail API 활성화','btn secondary')+link('https://console.cloud.google.com/auth/clients','Google OAuth 클라이언트','btn secondary')+link('https://console.cloud.google.com/auth/audience','Google OAuth 대상','btn secondary')+input('등록할 Redirect URI','gmail_redirect',origin(c)+GMAIL_CALLBACK,'url','readonly')+'<p class="muted">기존 Google 로그인 클라이언트를 기본값으로 사용합니다. 별도 웹 애플리케이션 클라이언트도 가능합니다. Testing 상태의 발송 권한은 7일 후 만료될 수 있습니다. Gmail API를 활성화하고 위 Redirect URI를 등록하세요.</p>'+(ready?form(admin+'/gmail/connect',c.get('csrf'),'<input type="hidden" name="revision" value="'+await revision(entry)+'">'+input('발신 Gmail 계정','from',client.from,'email','required maxlength="254" autocomplete="email"')+input('Google OAuth Client ID','client_id',client.clientId,'text','required maxlength="256" autocomplete="off"')+input('Google OAuth Client Secret','client_secret',client.secret,'text','required maxlength="256" autocomplete="off" spellcheck="false"')+input('현재 관리자 비밀번호','password','','password','required maxlength="128" autocomplete="current-password"')+button('Gmail 연결 및 시험 발송 후 사용')):'<p class="notice">서버 암호화 키가 준비되지 않았습니다.</p>')+'<p class="muted">연결 성공 시 해당 Gmail 계정으로 시험 메일 한 통을 보내고 기본 발송 방식을 Gmail로 변경합니다. Resend 설정은 삭제하지 않습니다. OAuth 갱신 토큰은 암호화 저장하며 화면에 표시하지 않습니다.</p>';
}
export function mountGmailRoutes(app:Hono<{Bindings:Bindings;Variables:Vars}>,{error,rate}:Services){
 app.post(admin+'/gmail/connect',async c=>{
  if(c.get('viewer')?.role!=='admin')return error(c,'관리자만 접근할 수 있습니다.',403);
  if(!oauthKeyReady(c.env))return error(c,'암호화 설정을 확인하세요.',409);
  const client={from:field(c,'from').trim().toLowerCase(),clientId:field(c,'client_id').trim(),secret:field(c,'client_secret').trim()},password=field(c,'password');
  if(!gmailClientValid(client)||!validPassword(password))return error(c,'Gmail 계정과 OAuth 클라이언트 정보를 확인하세요.');
  if(!await rate(c,'gmail-connect:'+uid(c),10,3600))return error(c,'요청이 너무 많습니다.',429);
  const sh=await sessionHash(c),u=await adminPassword(c,sh);
  if(!u||!await verifyPassword(password,u.password_hash))return error(c,'현재 비밀번호를 확인하세요.',403);
  const entry=await mailEntry(c),rev=await revision(entry);
  if(rev!==field(c,'revision'))return error(c,'설정이 변경되었습니다. 다시 열어 주세요.',409);
  const pending:Pending={client,actor:uid(c),session:sh,passwordRevision:await digest(u.password_hash),state:randomToken(),verifier:randomToken(),origin:origin(c),expires:Math.floor(Date.now()/1000)+600,revision:rev};
  const previous=await one<{value:string}>(c,'SELECT value FROM settings WHERE key=?',gmailPendingKey);
  const stored=await sealGmail(c.env,'pending',pending);
  if(!await one(c,saveOAuthConfigSql,gmailPendingKey,stored,uid(c),u.password_hash,sh,gmailPendingKey,previous?.value??''))return error(c,'연결 요청이 변경되었습니다.',409);
  c.header('Referrer-Policy','no-referrer');
  return c.redirect(await gmailAuthorization(client,pending.origin,pending.state,pending.verifier),303);
 });
 app.get(GMAIL_CALLBACK,async c=>{
  c.header('Referrer-Policy','no-referrer');
  if(c.get('viewer')?.role!=='admin')return error(c,'관리자만 접근할 수 있습니다.',403);
  const stored=await one<{value:string}>(c,'SELECT value FROM settings WHERE key=?',gmailPendingKey);
  const p=stored?await openGmail<Pending>(c.env,'pending',stored.value):null;
  const sh=await sessionHash(c),u=await adminPassword(c,sh);
  if(!stored||!p||!u||p.actor!==uid(c)||!equal(p.session,sh)||!equal(p.passwordRevision,await digest(u.password_hash))||p.origin!==origin(c)||p.expires<=Math.floor(Date.now()/1000)||!equal(p.state,c.req.query('state')||''))return failure(c,'expired');
  // Consume exactly once, with current administrator/session revalidation.
  if(!await one(c,'DELETE FROM settings WHERE key=? AND value=? AND '+authSql+' RETURNING key',gmailPendingKey,stored.value,uid(c),u.password_hash,sh))return failure(c,'expired');
  if(c.req.query('error')||!c.req.query('code'))return failure(c,'oauth');
  const entry=await mailEntry(c);
  if(await revision(entry)!==p.revision)return failure(c,'changed');
  const credentials=await exchangeGmail(p.client,p.origin,c.req.query('code')!,p.verifier);
  if(!credentials)return failure(c,'oauth');
  const config={...c.env,MAIL_PROVIDER:'gmail',EMAIL_FROM:credentials.from,gmail:credentials},limits=mailLimits(config);
  if(!limits||!await one(c,reserveMailBudgetSql+' AND '+authSql+' RETURNING id',limits.daily,limits.monthly,uid(c),u.password_hash,sh))return failure(c,'test');
  if(!await deliverReservedMail(config,{to:credentials.from,subject:'DCWX Gmail API 연결 확인',text:'DCWX Gmail API의 발송 시험 메일입니다. 관리자에서 가입 이메일 인증을 활성화할 수 있습니다.'},'cloudboard/gmail/connect/'+p.state))return failure(c,'test');
  const sealed=await sealGmail(c.env,'credentials',credentials);
  // Preserve the previous provider and its settings unless all guards hold.
  const guard=" AND COALESCE((SELECT value FROM settings WHERE key=?),'')=? AND COALESCE((SELECT value FROM settings WHERE key=?),'')=?";
  const save=saveOAuthConfigSql.replace(' ON CONFLICT',guard+' ON CONFLICT');
  const result=await c.env.DB.batch([
   stmt(c,save,gmailConfigKey,sealed,uid(c),u.password_hash,sh,gmailConfigKey,entry.gmailStored??'',mailConfigKey,entry.stored??'',mailProviderKey,entry.providerStored??''),
   stmt(c,providerSelectSql,mailProviderKey,'gmail'),
   stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT ?,'mail.config','gmail' WHERE changes()=1",uid(c))
  ]);
  return result[0].results.length?failure(c,'connected'):failure(c,'changed');
 });
}
