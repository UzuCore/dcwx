import assert from 'node:assert/strict';

// Match the exact same-origin POST forms and CSRF field. No credential or
// mail submission is performed, and redirects are never followed.
function postForm(response,path,names=[]){
 return [...response.body.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].some(([html])=>{
  const tag=html.slice(0,html.indexOf('>')+1);
  return tag.includes('method="post"')&&tag.includes('action="'+path+'"')&&['csrf',...names].every(name=>html.includes('name="'+name+'"'));
 });
}
const noStore=r=>r.headers.get('cache-control')?.includes('no-store')&&r.headers.get('cache-control')?.includes('private');
const denied=(r,message)=>r.status===403&&noStore(r)&&r.body.includes(message);
const loginEntry=login=>postForm(login,'/auth/google')||/<a\b[^>]*href="\/auth\/google"[^>]*>/.test(login.body);

// Optional exact policy assertions are useful when the operator knows the
// configured state. Auto mode still checks distinct, complete flows.
export function remoteAuthPolicy(args){
 const read=(key,choices)=>{
  const flags=args.filter(a=>a.startsWith('--'+key+'='));
  assert.ok(flags.length<=1,'duplicate '+key);
  const value=flags[0]?.split('=')[1]??'auto';
  assert.ok(['auto',...choices].includes(value),'invalid '+key);
  return value;
 };
 return {google:read('google',['enabled','disabled']),registration:read('registration',['direct','email','disabled']),reset:read('password-reset',['enabled','disabled'])};
}
export function validateRemoteAuth({login,google,callback,register,reset},policy,check){
 const g=loginEntry(login);
 const googleState=g?'enabled':'disabled';
 check('live Google login agrees with exposed login entry and expected policy',noStore(google)&&(policy.google==='auto'||policy.google===googleState)&&(g?google.status===200&&postForm(google,'/auth/google')&&google.headers.get('referrer-policy')==='same-origin':denied(google,'소셜 로그인을 이용할 수 없습니다.')));
 check('live callback without state safely denied or redirected',noStore(callback)&&callback.headers.get('referrer-policy')==='no-referrer'&&(g?callback.status===303&&callback.headers.get('location')==='/auth/google?result=failed':denied(callback,'소셜 로그인을 이용할 수 없습니다.')));
 const registrationState=register.status===403?'disabled':postForm(register,'/register/email',['email'])?'email':'direct';
 check('live registration '+registrationState+' matches complete policy flow',noStore(register)&&(policy.registration==='auto'||policy.registration===registrationState)&&(registrationState==='disabled'?denied(register,'회원가입이 중지되었습니다.'):register.status===200&&(registrationState==='email'?register.body.includes('signup-steps')&&!postForm(register,'/register'):postForm(register,'/register',['username','display_name','email','password','confirm']))));
 const resetState=reset.status===403?'disabled':'enabled';
 check('live password reset '+resetState+' matches complete policy flow',noStore(reset)&&(policy.reset==='auto'||policy.reset===resetState)&&(resetState==='disabled'?denied(reset,'비밀번호 찾기가 현재 비활성화되어 있습니다.'):reset.status===200&&postForm(reset,'/password-reset/request',['email'])&&postForm(reset,'/password-reset/confirm',['code','password','confirm'])));
}
