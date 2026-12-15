import type {Hono} from 'hono';
import {getCookie,setCookie,deleteCookie} from 'hono/cookie';
import type {C,Bindings,Vars} from './index.ts';
import {digest,equal,randomToken,verifyPassword,validPassword,escapeHtml as e} from './security.ts';
import {challengeMarkup,challengeMode} from './identity.ts';
import {mailbox} from './mail.ts';
import {form,input,button,link,fmtDate,checkOption,settingsSection,settingsNav} from './views.ts';
import {flowSecrets,identityHash,socialMemberSql,socialLinkStatusSql,linkStartSql,loginStartSql,consumeSocialSql,createSocialLinkSql,socialSessionSql,unlinkSocialSql,pruneSocialSql,type SocialMember,type OAuthFailure} from './social-login.ts';
import {OAUTH_PROVIDERS,OAUTH_LABELS,isOAuthProvider,oauthSettingKey,loadOAuthEntries,oauthKeyReady,credentialShape,encryptOAuthConfig,saveOAuthConfigSql,type OAuthEntry,type OAuthProvider,type OAuthCredentials} from './oauth-config.ts';
import {oauthCallback,beginProvider,exchangeProvider,providerClientHash} from './oauth-providers.ts';
import {adminGoogleEmailHash,adminIdentityHash,socialAdminSql,adminLinkStatusSql,adminLinkStartSql,consumeAdminLinkSql,createAdminLinkSql,adminSocialSessionSql,unlinkAdminSocialSql,type SocialAdmin} from './social-login.ts';
import {createSocialMember,socialSignupPolicy,requiresSignupForm,issueSocialSignupTicket,readSocialSignupTicket} from './social-signup.ts';
import {registrationFields,signupChoice} from './registration-policy.ts';
import {tryRecoverLegacyMember} from './legacy-member-recovery.ts';
import {tryGooglePhoto} from './google-photo.ts';
type Services={page:(c:C,title:string,body:string,status?:200,admin?:boolean)=>Promise<Response>;error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>;challenge:(c:C,action:'login')=>Promise<boolean>};
const account='/account/social',admin='/admin/social',TTL=604800;
const adminLink=admin+'/google/link';
const auth=(p:OAuthProvider)=>'/auth/'+p;
const uid=(c:C)=>c.get('viewer')?.id??0;
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const csrf=(c:C)=>c.get('csrf');
const origin=(c:C)=>new URL(c.req.url).origin;
const entries=(c:C)=>loadOAuthEntries(c.env.DB,c.env,origin(c));
const ready=async(c:C,p:OAuthProvider)=>{const x=(await entries(c)).find(x=>x.provider===p);return x?.mode==='ready'&&x.config?{...x,config:x.config}:null};
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const sessionHash=async(c:C)=>{const s=getCookie(c,'cb_session')||'';return /^[a-f0-9]{64}$/.test(s)?digest(s):'';};
const reasons={state:'인증 요청이 만료되었거나 현재 브라우저의 인증 요청과 일치하지 않습니다. 로그인 버튼을 다시 눌러 주세요.',cancelled:'제공자 인증이 취소되었거나 제공자가 인증을 거부했습니다.',provider_client:'제공자가 Client ID 또는 Client Secret을 거부했습니다. 관리자 연동 설정을 확인하세요.',provider_code:'제공자가 인증 코드를 거부했습니다. 인증을 새로 시작해 주세요.',provider_redirect:'제공자 개발자 콘솔에 등록한 Redirect URI를 확인하세요.',provider_response:'제공자로부터 정상적인 인증 응답을 받지 못했습니다.',provider_keys:'Google 공개 인증 키를 가져오지 못했습니다.',provider_identity:'Google ID 토큰의 서명 또는 인증 정보를 검증하지 못했습니다.',provider_network:'제공자 인증 서버와 통신하지 못했습니다.',email:'연결하려는 계정의 이메일과 인증 이메일이 일치하지 않습니다.',existing:'이미 등록된 계정이거나 다른 OAuth 연결이 있습니다. 기존 계정에 로그인한 뒤 연결하세요.',registration:'현재 사이트의 회원가입이 중지되어 있습니다.',signup:'회원가입을 완료하지 못했습니다. 가입 설정과 인증 상태를 확인해 주세요.',naver:'네이버 이메일은 인증 여부를 확인할 수 없어 기존 회원 계정에 연결해야 합니다.',database:'인증 처리 중 서버 오류가 발생했습니다.'};
type Reason=keyof typeof reasons;
const failed=(c:C,path:string,reason?:Reason)=>c.redirect(path+'?result=failed'+(reason?'&reason='+reason:''),303);
const failureNotice=(c:C,fallback:string)=>{if(c.req.query('result')!=='failed')return '';const r=c.req.query('reason')||'';return '<p class="error">'+e(Object.hasOwn(reasons,r)?reasons[r as Reason]:fallback)+'</p>'};
const done=(c:C,path:string)=>c.redirect(path,303);
const audit=(c:C,actor:number,action:string)=>stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT ?,?,? WHERE changes()=1",actor,action,String(actor));
const now=()=>Math.floor(Date.now()/1000);
const safeCookie=(c:C)=>({path:'/',httpOnly:true,sameSite:'Lax' as const,secure:new URL(c.req.url).protocol==='https:',maxAge:TTL});
const secretHeaders=(c:C)=>{c.header('Cache-Control','private, no-store');c.header('Referrer-Policy','no-referrer');};
// Native form POSTs from a no-referrer document can have Origin: null.
// Preserve the exact Origin/CSRF checks. Same-origin still prevents sending
// the local page URL to a provider; callback/redirect responses stay no-referrer.
const formHeaders=(c:C)=>{c.header('Cache-Control','private, no-store');c.header('Referrer-Policy','same-origin');};
const passwordInput=()=>input('현재 CloudBoard 비밀번호','password','','password','required maxlength="128" autocomplete="current-password"');
const ip=(c:C)=>c.req.header('CF-Connecting-IP')||'local';
const portals:Record<OAuthProvider,string>={google:'https://console.cloud.google.com/auth/clients',naver:'https://developers.naver.com/apps/#/list',kakao:'https://developers.kakao.com/console/app'};
const stateLabels={off:'미설정·중지',invalid:'설정 오류',ready:'설정 준비 · 실제 인증 미확인'};
const configGuard=" AND COALESCE((SELECT value FROM settings WHERE key=?),'')=?";
const guardedLinkSql=createSocialLinkSql.replace(' ON CONFLICT',configGuard+' ON CONFLICT');
const guardedSessionSql=socialSessionSql.replace(' RETURNING',configGuard+' RETURNING');
const guardedAdminLinkSql=createAdminLinkSql.replace(' ON CONFLICT',configGuard+' ON CONFLICT');
const guardedAdminSessionSql=adminSocialSessionSql.replace(' RETURNING',configGuard+' RETURNING');
const guardArgs=(x:OAuthEntry)=>[oauthSettingKey(x.provider),x.stored??''];
const signupCookie='cb_social_signup';
const signupPath=(p:OAuthProvider)=>auth(p)+'/signup';
const memberCookie=(c:C,token:string)=>{setCookie(c,'cb_session',token,safeCookie(c));setCookie(c,'cb_csrf',randomToken(),safeCookie(c));};
// Google supplied standard gradient G; preserve the existing POST/CSRF and
// challenge routes. The other providers retain the normal secondary style.
export function socialSignInControl(provider:OAuthProvider,submit:boolean){
 const label=e(OAUTH_LABELS[provider]+' 로그인'),google=provider==='google';
 const content=(google?'<span class="google-signin-icon"><img src="/google-signin-g.png?v=1" width="18" height="18" alt="" aria-hidden="true"></span>':'')+'<span>'+label+'</span>';
 const cls='btn '+(google?'google-signin':'secondary');
 return submit?'<button type="submit" class="'+cls+'">'+content+'</button>':'<a class="'+cls+'" href="'+auth(provider)+'">'+content+'</a>';
}
export async function socialLoginLinks(c:C){
 if(uid(c))return '';
 const rows=await entries(c);
 const links=rows.filter(x=>x.mode==='ready').map(x=>challengeMode(c.env)==='off'?form(auth(x.provider),csrf(c),socialSignInControl(x.provider,true)):socialSignInControl(x.provider,false)).join('');
 return links?'<div class="social-signin-actions">'+links+'</div>':'';
}
export function oauthAdminCard(x:OAuthEntry,siteOrigin:string,csrfToken:string,keyReady:boolean){
 const p=x.provider,name=OAUTH_LABELS[p],idLabel=p==='kakao'?'REST API 키 (Client ID)':'Client ID';
 const callback=input('등록할 Redirect URI','redirect_display',oauthCallback(p,siteOrigin),'url','readonly');
 const info='<p class="muted">'+e(stateLabels[x.mode])+' · '+(x.config?.secret?'Client Secret 등록됨':'Client Secret 미등록')+(x.stored!==null?' · 관리자 설정':x.config?' · 환경 변수 설정':'')+'</p>'+link(portals[p],name+' 개발자 콘솔','btn secondary');
 const note=p==='google'?'웹 애플리케이션 OAuth 클라이언트와 인증 이메일 권한을 설정하세요.':p==='naver'?'네이버 로그인 API 및 연락처 이메일 제공 동의 설정이 필요합니다.':'카카오 로그인 및 카카오계정 이메일 동의 항목을 설정하고 REST API 키의 Client Secret을 활성화하세요.';
 const fields='<input type="hidden" name="revision" value="'+e(x.revision)+'">'+input(idLabel,'client_id',x.config?.clientId??'','text','maxlength="256" autocomplete="off"')+input('Client Secret (전체 값)','client_secret',x.config?.secret??'','text','maxlength="256" autocomplete="off" spellcheck="false"')+checkOption(name+' 로그인 사용','enabled',x.config?.enabled&&x.mode!=='invalid'?1:0)+passwordInput()+'<div class="settings-actions">'+button('설정 저장')+'</div>';
 const readOnly=input(idLabel,'client_id',x.config?.clientId??'','text','readonly autocomplete="off"')+input('Client Secret (전체 값)','client_secret',x.config?.secret??'','text','readonly autocomplete="off" spellcheck="false"');
 return settingsSection('oauth-'+p,name,info+'<p class="muted">'+e(note)+'</p>'+callback+(keyReady?form(admin+'/'+p,csrfToken,fields):readOnly+'<p class="notice">서버 암호화 키가 준비되지 않았습니다. Cloudflare Pages의 OAUTH_CONFIG_KEY secret을 먼저 설정해야 합니다.</p>'));
}
export function mountSocialRoutes(app:Hono<{Bindings:Bindings;Variables:Vars}>,{page,error,rate,challenge}:Services){
 app.get(admin,async c=>{
  formHeaders(c);
  if(c.get('viewer')?.role!=='admin')return error(c,'관리자만 접근할 수 있습니다.',403);
  const [rows,counts]=await Promise.all([entries(c),one<{linked:number;pending:number}>(c,'SELECT (SELECT COUNT(*) FROM social_accounts) AS linked,(SELECT COUNT(*) FROM social_pending WHERE expires_at>unixepoch()) AS pending')]);
  return page(c,'소셜 로그인 연동','<p class="muted">각 제공자 콘솔에 정확한 Redirect URI를 등록하세요. 비밀키는 암호화하여 저장하며 관리자에게만 전체 값을 표시합니다. Google·카카오 인증으로 신규 일반 회원가입이 가능하며 관리자 개인 계정 연결은 필요하지 않습니다.</p>'+settingsNav(OAUTH_PROVIDERS.map(p=>['oauth-'+p,OAUTH_LABELS[p]]))+rows.map(x=>oauthAdminCard(x,origin(c),csrf(c),oauthKeyReady(c.env))).join('')+settingsSection('oauth-admin','관리자 Google 로그인 (선택 사항)','<p class="muted">관리자 계정 자체의 Google 로그인을 원할 때만 연결합니다. 일반 회원 로그인·가입과 무관합니다.</p>'+link(adminLink,'내 관리자 Google 계정 관리','btn secondary'))+'<p class="muted">연결 계정 '+e(counts?.linked??0)+' · 진행 중 요청 '+e(counts?.pending??0)+'</p>',200,true);
 });
 app.post(admin+'/:provider',async c=>{
  secretHeaders(c);
  const p=c.req.param('provider')??'',actor=uid(c);
  if(!isOAuthProvider(p)||c.get('viewer')?.role!=='admin')return error(c,'관리자 권한 및 제공자를 확인하세요.',403);
  if(!oauthKeyReady(c.env))return error(c,'서버 암호화 키가 준비되지 않았습니다.',409);
  const password=field(c,'password'),enabled=field(c,'enabled'),revision=field(c,'revision');
  if(!validPassword(password)||!['0','1'].includes(enabled)||!(/^[a-f0-9]{64}$/.test(revision)||revision==='new'))return error(c,'입력값을 확인하세요.');
  if(!await rate(c,'oauth-config-admin:'+actor,12,3600))return error(c,'요청이 너무 많습니다.',429);
  const sh=await sessionHash(c);
  const u=await one<{password_hash:string}>(c,"SELECT u.password_hash FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=? AND u.role='admin' AND u.active=1 AND u.withdrawn_at IS NULL AND s.token_hash=? AND s.expires_at>unixepoch()",actor,sh);
  if(!u||!await verifyPassword(password,u.password_hash))return error(c,'현재 비밀번호를 확인하세요.',403);
  const current=(await entries(c)).find(x=>x.provider===p)!;
  if(revision!==current.revision)return error(c,'설정이 변경되었습니다. 다시 열어 저장하세요.',409);
  const config:OAuthCredentials={enabled:enabled==='1',clientId:field(c,'client_id').trim(),secret:field(c,'client_secret')||current.config?.secret||'',origin:origin(c)};
  if(!credentialShape(p,config))return error(c,'Client ID, Client Secret 및 서비스 주소의 형식을 확인하세요.');
  try{
   const key=oauthSettingKey(p),stored=await encryptOAuthConfig(c.env,p,config);
   const result=await c.env.DB.batch([stmt(c,saveOAuthConfigSql,key,stored,actor,u.password_hash,sh,key,current.stored??''),stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT ?,'oauth.config',? WHERE changes()=1",actor,p)]);
   if(!result[0].results.length)return error(c,'설정이 변경되었거나 인증이 만료되었습니다.',409);
   return done(c,admin);
  }catch{return error(c,'설정을 안전하게 저장할 수 없습니다.',500);}
 });
 app.get(adminLink,async c=>{
  formHeaders(c);if(c.get('viewer')?.role!=='admin')return error(c,'관리자만 접근할 수 있습니다.',403);
  const [x,binding]=await Promise.all([ready(c,'google'),one<{created_at:number;client_hash:string}>(c,adminLinkStatusSql,uid(c))]);
  const note=failureNotice(c,'Google 연결을 완료하지 못했습니다.');
  const action=binding?'<p>Google 계정 연결됨 · '+fmtDate(binding.created_at)+(x&&await providerClientHash('google',x.config)===binding.client_hash?'':' · 현재 설정과 다름 (재연결 필요)')+'</p>'+form(adminLink+'/unlink',csrf(c),passwordInput()+'<p class="muted">연결 해제 시 모든 관리자 로그인 세션이 종료됩니다.</p><label><input type="checkbox" name="confirm" value="1" required> 연결 해제 확인</label>'+button('Google 연결 해제')):x?form(adminLink,csrf(c),input('연결할 Google 이메일','google_email','','email','required maxlength="254" autocomplete="email"')+passwordInput()+button('Google 계정 연결')):'<p class="muted">먼저 Google Client ID / Secret을 등록하고 로그인 사용을 켜세요.</p>';
  return page(c,'내 관리자 Google 계정',note+'<p>현재 관리자 계정과 Google 계정을 직접 연결합니다. 기존 아이디, 비밀번호, 권한, 회원 및 게시글은 유지됩니다. 이메일만으로 연결하지 않습니다.</p>'+action+link(admin,'소셜 로그인 설정','btn secondary'),200,true);
 });
 app.post(adminLink,async c=>{
  const x=await ready(c,'google'),actor=uid(c);
  if(!x||c.get('viewer')?.role!=='admin')return error(c,'관리자 Google 연결을 이용할 수 없습니다.',403);
  const email=field(c,'google_email').trim().toLowerCase(),password=field(c,'password');
  if(!mailbox(email)||!validPassword(password))return error(c,'Google 이메일 및 현재 비밀번호를 확인하세요.');
  if(!await rate(c,'admin-google-link:'+actor,5,3600)||!await rate(c,'social-start-site',200,86400))return error(c,'요청이 너무 많습니다.',429);
  secretHeaders(c);
  const sh=await sessionHash(c),u=await one<SocialAdmin>(c,socialAdminSql,actor,sh);
  if(!u||!await verifyPassword(password,u.password_hash))return error(c,'현재 비밀번호를 확인하세요.',403);
  try{
   const f=await beginProvider('google',x.config,origin(c),csrf(c)),ih=await adminIdentityHash(u),eh=await adminGoogleEmailHash(email);
   const r=await c.env.DB.batch([stmt(c,pruneSocialSql,now()),stmt(c,'DELETE FROM social_pending WHERE browser_hash=? OR user_id=?',f.browserHash,actor),stmt(c,adminLinkStartSql,f.stateHash,f.browserHash,f.clientHash,sh,ih,eh,actor,u.password_hash,u.email,u.email_verified_at,sh)]);
   if(!r[2].results.length)return failed(c,adminLink);
   return c.redirect(f.url,303);
  }catch{return failed(c,adminLink);}
 });
 app.post(adminLink+'/unlink',async c=>{
  if(c.get('viewer')?.role!=='admin')return error(c,'관리자만 접근할 수 있습니다.',403);
  if(field(c,'confirm')!=='1'||!validPassword(field(c,'password')))return error(c,'비밀번호와 해제 확인을 입력하세요.');
  if(!await rate(c,'admin-google-unlink:'+uid(c),5,3600))return error(c,'요청이 너무 많습니다.',429);
  secretHeaders(c);
  const sh=await sessionHash(c),u=await one<SocialAdmin>(c,socialAdminSql,uid(c),sh);
  if(!u||!await verifyPassword(field(c,'password'),u.password_hash))return error(c,'현재 비밀번호를 확인하세요.',403);
  const r=await c.env.DB.batch([stmt(c,unlinkAdminSocialSql,uid(c),u.password_hash,sh),audit(c,uid(c),'social.admin.unlink')]);
  if(!r[0].results.length)return error(c,'현재 연결 상태를 확인하세요.',409);
  deleteCookie(c,'cb_session',{path:'/',secure:safeCookie(c).secure,sameSite:'Lax'});setCookie(c,'cb_csrf',randomToken(),safeCookie(c));
  return done(c,'/login');
 });
 app.get(account,async c=>{
  if(c.get('viewer')?.role!=='member')return error(c,'일반 회원만 이용할 수 있습니다.',403);
  formHeaders(c);
  const row=await one<{email_verified_at:number|null;created_at:number|null}>(c,socialLinkStatusSql,uid(c));
  if(!row)return error(c,'회원 상태를 확인하세요.',403);
  const note=failureNotice(c,'소셜 계정 연결을 완료하지 못했습니다.');
  let action='';
  if(row.created_at!==null)action='<p>소셜 계정 연결됨 · '+fmtDate(row.created_at)+'</p>'+form(account+'/unlink',csrf(c),passwordInput()+'<label><input type="checkbox" name="confirm" value="1" required> 연결을 해제하고 모든 로그인 세션을 종료합니다.</label>'+button('연결 해제'));
  else if(row.email_verified_at===null)action='<p>등록 이메일을 먼저 인증하세요.</p>'+link('/account/email','이메일 인증','btn secondary');
  else {const rows=(await entries(c)).filter(x=>x.mode==='ready');action=rows.length?rows.map(x=>settingsSection('link-'+x.provider,OAUTH_LABELS[x.provider],form(account+'/link/'+x.provider,csrf(c),passwordInput()+button(OAUTH_LABELS[x.provider]+' 계정 연결')))).join(''):'<p class="muted">소셜 로그인이 아직 활성화되지 않았습니다.</p>';}
  return page(c,'소셜 로그인 설정',note+'<p>CloudBoard에서 인증한 이메일과 일치하는 소셜 계정을 직접 연결할 수 있습니다. 한 계정에 하나의 제공자를 연결하며, 변경하려면 먼저 기존 연결을 해제하세요. 기존 계정·게시글·포인트는 유지됩니다.</p>'+action+link('/account','회원정보','btn secondary'));
 });
 for(const p of OAUTH_PROVIDERS){
  const path=auth(p);
  app.get(path,async c=>{
   if(uid(c)||!await ready(c,p))return error(c,'소셜 로그인을 이용할 수 없습니다.',403);
   formHeaders(c);
   return page(c,OAUTH_LABELS[p]+' 로그인',failureNotice(c,'로그인을 완료하지 못했습니다. 다시 시도해 주세요.')+form(path,csrf(c),challengeMarkup(c.env,'login')+socialSignInControl(p,true))+link('/login','비밀번호 로그인','btn secondary'));
  });
  app.post(path,async c=>{
   const x=await ready(c,p);if(!x||uid(c))return error(c,'소셜 로그인을 이용할 수 없습니다.',403);
   if(!await rate(c,'social-login-ip:'+ip(c),20,900)||!await rate(c,'social-start-site',200,86400))return error(c,'요청이 너무 많습니다.',429);
   if(!await challenge(c,'login'))return error(c,'보안 인증에 실패했습니다.',403);
   secretHeaders(c);
   try{
    const f=await beginProvider(p,x.config,origin(c),csrf(c));
    const r=await c.env.DB.batch([stmt(c,pruneSocialSql,now()),stmt(c,'DELETE FROM social_pending WHERE browser_hash=?',f.browserHash),stmt(c,loginStartSql,f.stateHash,f.browserHash,f.clientHash)]);
    if(!r[2].results.length)return failed(c,path);
    return c.redirect(f.url,303);
   }catch{return failed(c,path);}
  });
  const startLink=async(c:C)=>{
   const x=await ready(c,p);if(!x||c.get('viewer')?.role!=='member')return error(c,'소셜 계정 연결을 이용할 수 없습니다.',403);
   if(!validPassword(field(c,'password')))return error(c,'현재 비밀번호를 입력하세요.');
   if(!await rate(c,'social-link:'+uid(c),5,3600)||!await rate(c,'social-link-ip:'+ip(c),20,3600)||!await rate(c,'social-start-site',200,86400))return error(c,'요청이 너무 많습니다.',429);
   secretHeaders(c);
   const sh=await sessionHash(c),u=await one<SocialMember>(c,socialMemberSql,uid(c),sh);
   if(!u||!await verifyPassword(field(c,'password'),u.password_hash))return error(c,'현재 계정 정보를 확인하세요.',403);
   try{
    const f=await beginProvider(p,x.config,origin(c),csrf(c)),ih=await identityHash(u);
    const r=await c.env.DB.batch([stmt(c,pruneSocialSql,now()),stmt(c,'DELETE FROM social_pending WHERE browser_hash=?',f.browserHash),stmt(c,linkStartSql,f.stateHash,f.browserHash,f.clientHash,sh,ih,uid(c),u.password_hash,u.email,u.email_verified_at,sh)]);
    if(!r[2].results.length)return failed(c,account);
    return c.redirect(f.url,303);
   }catch{return failed(c,account);}
  };
  app.post(account+'/link/'+p,startLink);
  if(p==='google')app.post(account+'/link',startLink);
  app.get(signupPath(p),async c=>{
   const x=await ready(c,p);if(!x||uid(c))return error(c,'가입 요청을 확인하세요.',403);
   const ticket=await readSocialSignupTicket(c.env,getCookie(c,signupCookie)||'',x,csrf(c),origin(c));
   if(!ticket)return failed(c,path,'state');
   const policy=await socialSignupPolicy(c.env.DB);if(!policy.enabled)return failed(c,path,'registration');
   formHeaders(c);
   return page(c,OAUTH_LABELS[p]+' 회원가입','<p>인증 이메일: '+e(ticket.identity.email)+'</p>'+form(signupPath(p),csrf(c),registrationFields(policy.policy)+button('회원가입')));
  });
  app.post(signupPath(p),async c=>{
   const x=await ready(c,p);if(!x||uid(c))return error(c,'가입 요청을 확인하세요.',403);
   const ticket=await readSocialSignupTicket(c.env,getCookie(c,signupCookie)||'',x,csrf(c),origin(c));
   if(!ticket||ticket.clientHash!==await providerClientHash(p,x.config))return failed(c,path,'state');
   const policy=await socialSignupPolicy(c.env.DB);
   if(!policy.enabled)return failed(c,path,'registration');
   if(!signupChoice(policy.policy,c.get('fields'),now()))return error(c,'현재 가입 안내를 다시 확인해 주세요.',409);
   secretHeaders(c);
   try{
    const token=randomToken(),created=await createSocialMember(c.env.DB,x,ticket.identity,ticket.clientHash,policy,c.get('fields'),await digest(token),now()+TTL);
    if(!created)return failed(c,path,'existing');
    await tryRecoverLegacyMember(c.env,created.id,{provider:p,subjectHash:ticket.identity.subjectHash});
    if(p==='google')await tryGooglePhoto(c.env.DB,created.id,ticket.identity);
    deleteCookie(c,signupCookie,{path:signupPath(p),secure:safeCookie(c).secure,sameSite:'Lax'});memberCookie(c,token);return done(c,'/');
   }catch{return failed(c,path,'signup')}
  });
  app.get(path+'/callback',async c=>{
   secretHeaders(c);
   const x=await ready(c,p);if(!x)return error(c,'소셜 로그인을 이용할 수 없습니다.',403);
   const query=new URL(c.req.url).searchParams,state=query.get('state')||'',code=query.get('code')||'';
   if(query.getAll('state').length!==1||query.getAll('code').length>1||!/^[a-f0-9]{64}$/.test(state))return failed(c,path);
   if(!await rate(c,'social-callback-ip:'+ip(c),30,900))return error(c,'요청이 너무 많습니다.',429);
   const isAdminLink=p==='google'&&c.get('viewer')?.role==='admin';
   let target=isAdminLink?adminLink:path;
   try{
    const f=await flowSecrets(state,csrf(c),p),client=await providerClientHash(p,x.config),sh=await sessionHash(c),v=uid(c);
    if(isAdminLink){
     const pending=await one<{identity_hash:string;admin_email_hash:string}>(c,consumeAdminLinkSql,f.stateHash,f.browserHash,client,v,sh);
     if(!pending)return failed(c,target,'state');
     if(query.has('error')||!code)return failed(c,target,'cancelled');
     const u=await one<SocialAdmin>(c,socialAdminSql,v,sh);
     if(!u||!equal(await adminIdentityHash(u),pending.identity_hash))return failed(c,target);
     let reason:OAuthFailure='provider_response';
     const identity=await exchangeProvider(p,x.config,origin(c),code,state,f,fetch,r=>{reason=r});
     if(!identity)return failed(c,target,reason);
     if(!equal(await adminGoogleEmailHash(identity.email),pending.admin_email_hash))return failed(c,target,'email');
     const r=await c.env.DB.batch([stmt(c,guardedAdminLinkSql,identity.subjectHash,client,pending.admin_email_hash,v,u.password_hash,u.email,u.email_verified_at,sh,...guardArgs(x)),audit(c,v,'social.admin.link')]);
     if(!r[0].results.length)return failed(c,target);
     await tryGooglePhoto(c.env.DB,v,identity);
     return done(c,adminLink);
    }
    const pending=await one<{mode:'link'|'login';user_id:number|null;session_hash:string|null;identity_hash:string|null}>(c,consumeSocialSql,f.stateHash,f.browserHash,client,v,v,sh);
    if(!pending)return failed(c,target,'state');
    target=pending.mode==='link'?account:path;
    if(query.has('error')||!code)return failed(c,target,'cancelled');
    let member:SocialMember|null=null;
    if(pending.mode==='link'){
     member=await one<SocialMember>(c,socialMemberSql,v,sh);
     if(!member||!pending.identity_hash||!equal(await identityHash(member),pending.identity_hash))return failed(c,target);
    }
    let reason:OAuthFailure='provider_response';
    const identity=await exchangeProvider(p,x.config,origin(c),code,state,f,fetch,r=>{reason=r});
    if(!identity)return failed(c,target,reason);
    if(pending.mode==='link'){
     if(!member||member.email!==identity.email)return failed(c,target,'email');
     const r=await c.env.DB.batch([stmt(c,guardedLinkSql,identity.subjectHash,client,v,identity.email,member.password_hash,member.email_verified_at,sh,...guardArgs(x)),audit(c,v,'social.link')]);
     if(!r[0].results.length)return failed(c,target);
     await tryRecoverLegacyMember(c.env,v,{provider:p,subjectHash:identity.subjectHash});
     if(p==='google')await tryGooglePhoto(c.env.DB,v,identity);
     return done(c,account);
    }
    const token=randomToken(),tokenHash=await digest(token),args=[tokenHash,now()+TTL,identity.subjectHash,client];
    const created=await one<{user_id:number}>(c,guardedSessionSql,...args,identity.email,...guardArgs(x));
    // Keep the existing shorter administrator session lifetime.
    const adminCreated=!created&&p==='google'?await one<{user_id:number}>(c,guardedAdminSessionSql,tokenHash,now()+43200,identity.subjectHash,client,await adminGoogleEmailHash(identity.email),...guardArgs(x)):null;
    if(!created&&!adminCreated){
     const existing=await one(c,"SELECT 1 AS found FROM users WHERE email=? UNION ALL SELECT 1 FROM social_accounts WHERE subject_hash=? LIMIT 1",identity.email,identity.subjectHash);
     if(existing)return failed(c,target,'existing');
     if(p==='naver')return failed(c,target,'naver');
     const policy=await socialSignupPolicy(c.env.DB);if(!policy.enabled)return failed(c,target,'registration');
     if(requiresSignupForm(policy)){
      const ticket=await issueSocialSignupTicket(c.env,x,identity,client,csrf(c),origin(c));
      setCookie(c,signupCookie,ticket,{...safeCookie(c),path:signupPath(p),maxAge:600});
      return done(c,signupPath(p));
     }
     const registered=await createSocialMember(c.env.DB,x,identity,client,policy,policy.policy?{signup_policy:String(policy.policy.id)}:{},tokenHash,now()+TTL);
     if(!registered)return failed(c,target,'signup');
     await tryRecoverLegacyMember(c.env,registered.id,{provider:p,subjectHash:identity.subjectHash});
     if(p==='google')await tryGooglePhoto(c.env.DB,registered.id,identity);
     memberCookie(c,token);return done(c,'/');
    }
    if(created)await tryRecoverLegacyMember(c.env,created.user_id,{provider:p,subjectHash:identity.subjectHash});
    if(p==='google'&&(created||adminCreated))await tryGooglePhoto(c.env.DB,(created||adminCreated)!.user_id,identity);
    setCookie(c,'cb_session',token,{...safeCookie(c),maxAge:adminCreated?43200:TTL});setCookie(c,'cb_csrf',randomToken(),safeCookie(c));
    return done(c,adminCreated?'/admin':'/');
   }catch{return failed(c,target,'database');}
  });
 }
 app.post(account+'/unlink',async c=>{
  if(c.get('viewer')?.role!=='member')return error(c,'일반 회원만 이용할 수 있습니다.',403);
  if(field(c,'confirm')!=='1'||!validPassword(field(c,'password')))return error(c,'비밀번호와 해제 확인을 입력하세요.');
  if(!await rate(c,'social-unlink:'+uid(c),5,3600))return error(c,'요청이 너무 많습니다.',429);
  secretHeaders(c);
  const sh=await sessionHash(c),u=await one<SocialMember>(c,socialMemberSql,uid(c),sh);
  if(!u||!await verifyPassword(field(c,'password'),u.password_hash))return error(c,'현재 계정 정보를 확인하세요.',403);
  const r=await c.env.DB.batch([stmt(c,unlinkSocialSql,uid(c),u.password_hash,sh),audit(c,uid(c),'social.unlink')]);
  if(!r[0].results.length)return error(c,'현재 연결 상태를 확인하세요.',409);
  deleteCookie(c,'cb_session',{path:'/',secure:safeCookie(c).secure,sameSite:'Lax'});setCookie(c,'cb_csrf',randomToken(),safeCookie(c));
  return done(c,'/login');
 });
}
