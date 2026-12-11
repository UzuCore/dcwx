import type {Hono} from 'hono';
import {getCookie,setCookie,deleteCookie} from 'hono/cookie';
import type {C,Bindings,Vars} from './index.ts';
import {digest,equal,randomToken,verifyPassword,validPassword,escapeHtml as e} from './security.ts';
import {challengeMarkup} from './identity.ts';
import {form,input,button,link,table,fmtDate} from './views.ts';
import {beginGoogle,flowSecrets,exchangeGoogle,socialClientHash,socialMode,identityHash,socialMemberSql,socialLinkStatusSql,linkStartSql,loginStartSql,consumeSocialSql,createSocialLinkSql,socialSessionSql,unlinkSocialSql,pruneSocialSql,SOCIAL_MAX_LINKS,type SocialMember} from './social-login.ts';
type Services={page:(c:C,title:string,body:string,status?:200,admin?:boolean)=>Promise<Response>;error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>;challenge:(c:C,action:'login')=>Promise<boolean>};
const auth='/auth/google',account='/account/social',TTL=604800;
const uid=(c:C)=>c.get('viewer')?.id??0;
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const csrf=(c:C)=>c.get('csrf');
const origin=(c:C)=>new URL(c.req.url).origin;
const ready=(c:C)=>socialMode(c.env,origin(c))==='ready';
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const sessionHash=async(c:C)=>{const s=getCookie(c,'cb_session')||'';return /^[a-f0-9]{64}$/.test(s)?digest(s):'';};
const failed=(c:C,path:string)=>c.redirect(path+'?result=failed',303);
const done=(c:C,path:string)=>c.redirect(path,303);
const audit=(c:C,actor:number,action:string)=>stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT ?,?,? WHERE changes()=1",actor,action,String(actor));
const now=()=>Math.floor(Date.now()/1000);
const safeCookie=(c:C)=>({path:'/',httpOnly:true,sameSite:'Lax' as const,secure:new URL(c.req.url).protocol==='https:',maxAge:TTL});
const secretHeaders=(c:C)=>{c.header('Cache-Control','private, no-store');c.header('Referrer-Policy','no-referrer');};
const confirmation='<label><input type="checkbox" name="confirm" value="1" required> Google 계정과 연결 또는 로그인에 동의합니다.</label>';
const passwordInput=()=>input('현재 CloudBoard 비밀번호','password','','password','required maxlength="128" autocomplete="current-password"');
const ip=(c:C)=>c.req.header('CF-Connecting-IP')||'local';
export function mountSocialRoutes(app:Hono<{Bindings:Bindings;Variables:Vars}>,{page,error,rate,challenge}:Services){
 app.get('/admin/social',async c=>{
  const mode=socialMode(c.env,origin(c)),counts=await one<{linked:number;pending:number}>(c,'SELECT (SELECT COUNT(*) FROM social_accounts) AS linked,(SELECT COUNT(*) FROM social_pending WHERE expires_at>unixepoch()) AS pending');
  return page(c,'소셜 로그인 연동','<p class="muted">실제 Google 연결을 호출하지 않고 환경 설정 형식만 검사합니다.</p>'+table(['항목','상태'],[['Google 설정',e({off:'미설정·중지',invalid:'설정 오류',ready:'환경 설정 준비'}[mode])],['연결 계정',e(counts?.linked??0)+' / '+SOCIAL_MAX_LINKS],['진행 중 요청',e(counts?.pending??0)+' / 1000']])+ '<p>기존 인증된 일반 회원이 자신의 CloudBoard 비밀번호를 확인한 뒤 Google 계정을 직접 연결하는 방식입니다. 관리자 소셜 로그인, 이메일만으로 자동 연결, 자동 가입 및 Google 토큰의 지속 저장은 지원하지 않습니다. 비밀번호·이메일·회원 상태 변경 시 연결을 해제합니다.</p>',200,true);
 });
 app.get(account,async c=>{
  if(c.get('viewer')?.role!=='member')return error(c,'일반 회원만 이용할 수 있습니다.',403);
  const row=await one<{email_verified_at:number|null;created_at:number|null}>(c,socialLinkStatusSql,uid(c));
  if(!row)return error(c,'회원 상태를 확인하세요.',403);
  const note=c.req.query('result')==='failed'?'<p class="error">Google 연결을 완료하지 못했습니다. 계정 상태와 등록 이메일을 확인하고 다시 시도하세요.</p>':'';
  let action='';
  if(row.created_at!==null)action='<p>Google 계정 연결됨 · '+fmtDate(row.created_at)+'</p>'+form(account+'/unlink',csrf(c),passwordInput()+'<label><input type="checkbox" name="confirm" value="1" required> 연결을 해제하고 모든 로그인 세션을 종료합니다.</label>'+button('연결 해제'));
  else if(!ready(c))action='<p class="muted">Google 연동이 아직 활성화되지 않았습니다.</p>';
  else if(row.email_verified_at===null)action='<p>등록 이메일을 먼저 인증하세요.</p>'+link('/account/email','이메일 인증','btn secondary');
  else action=form(account+'/link',csrf(c),passwordInput()+confirmation+button('Google 계정 연결'));
  return page(c,'소셜 로그인 설정',note+'<p>CloudBoard의 인증된 이메일과 일치하는 Google 계정을 직접 연결할 수 있습니다. 기존 비밀번호는 유지하며, Google 연결을 해제해도 계정·게시글·포인트는 삭제하지 않습니다. 계정 보안 상태 변경 시 다시 연결해야 합니다.</p>'+action+link('/account','회원정보','btn secondary'));
 });
 app.get(auth,async c=>{
  if(!ready(c)||uid(c))return error(c,'Google 로그인을 이용할 수 없습니다.',403);
  secretHeaders(c);
  return page(c,'Google 로그인',(c.req.query('result')==='failed'?'<p class="error">Google 로그인을 완료하지 못했습니다. 기존 계정에 먼저 직접 연결했는지 확인하세요.</p>':'')+'<p>기존 CloudBoard 회원정보에서 연결한 Google 계정만 이용할 수 있습니다. 신규 계정 자동 생성은 하지 않습니다.</p>'+form(auth,csrf(c),confirmation+challengeMarkup(c.env,'login')+button('Google로 이동'))+link('/login','비밀번호 로그인','btn secondary'));
 });
 app.post(auth,async c=>{
  if(!ready(c)||uid(c))return error(c,'Google 로그인을 이용할 수 없습니다.',403);
  if(field(c,'confirm')!=='1')return error(c,'로그인 확인이 필요합니다.');
  if(!await rate(c,'social-login-ip:'+ip(c),20,900)||!await rate(c,'social-start-site',200,86400))return error(c,'요청이 너무 많습니다.',429);
  if(!await challenge(c,'login'))return error(c,'보안 인증에 실패했습니다.',403);
  secretHeaders(c);
  try{
   const f=await beginGoogle(c.env,origin(c),csrf(c));
   const r=await c.env.DB.batch([stmt(c,pruneSocialSql,now()),stmt(c,'DELETE FROM social_pending WHERE browser_hash=?',f.browserHash),stmt(c,loginStartSql,f.stateHash,f.browserHash,f.clientHash)]);
   if(!r[2].results.length)return failed(c,auth);
   return c.redirect(f.url,303);
  }catch{return failed(c,auth);}
 });
 app.post(account+'/link',async c=>{
  if(!ready(c)||c.get('viewer')?.role!=='member')return error(c,'Google 계정 연결을 이용할 수 없습니다.',403);
  if(field(c,'confirm')!=='1'||!validPassword(field(c,'password')))return error(c,'비밀번호와 연결 확인을 입력하세요.');
  if(!await rate(c,'social-link:'+uid(c),5,3600)||!await rate(c,'social-link-ip:'+ip(c),20,3600)||!await rate(c,'social-start-site',200,86400))return error(c,'요청이 너무 많습니다.',429);
  secretHeaders(c);
  const sh=await sessionHash(c),u=await one<SocialMember>(c,socialMemberSql,uid(c),sh);
  if(!u||!await verifyPassword(field(c,'password'),u.password_hash))return error(c,'현재 계정 정보를 확인하세요.',403);
  try{
   const f=await beginGoogle(c.env,origin(c),csrf(c)),ih=await identityHash(u);
   const r=await c.env.DB.batch([stmt(c,pruneSocialSql,now()),stmt(c,'DELETE FROM social_pending WHERE browser_hash=?',f.browserHash),stmt(c,linkStartSql,f.stateHash,f.browserHash,f.clientHash,sh,ih,uid(c),u.password_hash,u.email,u.email_verified_at,sh)]);
   if(!r[2].results.length)return failed(c,account);
   return c.redirect(f.url,303);
  }catch{return failed(c,account);}
 });
 app.get(auth+'/callback',async c=>{
  secretHeaders(c);
  if(!ready(c))return error(c,'Google 로그인을 이용할 수 없습니다.',403);
  // Do not reflect provider parameters, or follow a caller-selected return URL.
  const query=new URL(c.req.url).searchParams,state=query.get('state')||'',code=query.get('code')||'';
  if(query.getAll('state').length!==1||query.getAll('code').length>1||!/^[a-f0-9]{64}$/.test(state))return failed(c,auth);
  if(!await rate(c,'social-callback-ip:'+ip(c),30,900))return error(c,'요청이 너무 많습니다.',429);
  let target=auth;
  try{
   const f=await flowSecrets(state,csrf(c)),client=await socialClientHash(c.env),sh=await sessionHash(c),v=uid(c);
   const pending=await one<{mode:'link'|'login';user_id:number|null;session_hash:string|null;identity_hash:string|null}>(c,consumeSocialSql,f.stateHash,f.browserHash,client,v,v,sh);
   if(!pending)return failed(c,target);
   target=pending.mode==='link'?account:auth;
   if(query.has('error')||!code)return failed(c,target);
   let member:SocialMember|null=null;
   if(pending.mode==='link'){
    member=await one<SocialMember>(c,socialMemberSql,v,sh);
    if(!member||!pending.identity_hash||!equal(await identityHash(member),pending.identity_hash))return failed(c,target);
   }
   const identity=await exchangeGoogle(c.env,origin(c),code,f);
   if(!identity)return failed(c,target);
   if(pending.mode==='link'){
    if(!member||member.email!==identity.email)return failed(c,target);
    const r=await c.env.DB.batch([stmt(c,createSocialLinkSql,identity.subjectHash,client,v,identity.email,member.password_hash,member.email_verified_at,sh),audit(c,v,'social.link')]);
    if(!r[0].results.length)return failed(c,target);
    return done(c,account);
   }
   const token=randomToken();
   const created=await one<{user_id:number}>(c,socialSessionSql,await digest(token),now()+TTL,identity.subjectHash,client,identity.email);
   if(!created)return failed(c,target);
   setCookie(c,'cb_session',token,safeCookie(c));setCookie(c,'cb_csrf',randomToken(),safeCookie(c));
   return done(c,'/');
  }catch{return failed(c,target);}
 });
 app.post(account+'/unlink',async c=>{
  if(c.get('viewer')?.role!=='member')return error(c,'일반 회원만 이용할 수 있습니다.',403);
  if(field(c,'confirm')!=='1'||!validPassword(field(c,'password')))return error(c,'비밀번호와 해제 확인을 입력하세요.');
  if(!await rate(c,'social-unlink:'+uid(c),5,3600))return error(c,'요청이 너무 많습니다.',429);
  const sh=await sessionHash(c),u=await one<SocialMember>(c,socialMemberSql,uid(c),sh);
  if(!u||!await verifyPassword(field(c,'password'),u.password_hash))return error(c,'현재 계정 정보를 확인하세요.',403);
  const r=await c.env.DB.batch([stmt(c,unlinkSocialSql,uid(c),u.password_hash,sh),audit(c,uid(c),'social.unlink')]);
  if(!r[0].results.length)return error(c,'현재 연결 상태를 확인하세요.',409);
  deleteCookie(c,'cb_session',{path:'/',secure:safeCookie(c).secure,sameSite:'Lax'});setCookie(c,'cb_csrf',randomToken(),safeCookie(c));
  return done(c,'/login');
 });
}
