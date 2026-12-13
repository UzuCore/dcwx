import type {Hono} from 'hono';
import type {C,Bindings,Vars} from './index.ts';
import {escapeHtml as e} from './security.ts';
import {checkOption,input,area,select,button,form,link,table,fmtDate} from './views.ts';
import {approvedTerm,termAdminSql,searchDay,SEARCH_DAILY_CAP,type PopularTerm} from './popular-search.ts';
import {registrationPolicyInput,type RegistrationPolicy} from './registration-policy.ts';
import {mailReady} from './mail.ts';
import {effectiveMail} from './mail-config.ts';
import {decodePhoto,decodeStoredPhoto,photoPutSql,photoReadSql,historicalIconSql,photoMarkup,PHOTO_COUNT,PHOTO_BYTES} from './profile-photo.ts';

type Services={page:(c:C,title:string,body:string,status?:200,admin?:boolean)=>Promise<Response>;error:(c:C,msg:string,status?:400|403|404|409|429|500)=>Promise<Response>;rate:(c:C,key:string,max:number,seconds?:number)=>Promise<boolean>};
const now=()=>Math.floor(Date.now()/1000);
const uid=(c:C)=>c.get('viewer')?.id??0;
const token=(c:C)=>c.get('csrf');
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const idOf=(s:string|undefined)=>s&&/^[1-9]\d{0,15}$/.test(s)&&Number.isSafeInteger(Number(s))?Number(s):0;
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
const one=<T=unknown>(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).first<T>();
const all=async<T>(c:C,sql:string,...args:unknown[])=>(await stmt(c,sql,...args).all<T>()).results;
const adminGuard="EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin')";
const audit=(c:C,action:string,target:string)=>stmt(c,'INSERT INTO audit_log(actor_id,action,target) SELECT ?,?,? WHERE changes()=1',uid(c),action,target);
const redirect=(c:C,url:string)=>c.redirect(url,303);

export function mountMemberExtraRoutes(app:Hono<{Bindings:Bindings;Variables:Vars}>,{page,error,rate}:Services){
 app.get('/account/photo',async c=>{
  if(!uid(c))return error(c,'로그인이 필요합니다.',403);
  const p=await one(c,'SELECT user_id FROM profile_photos WHERE user_id=?',uid(c));
  const upload='<form method="post" action="/account/photo" data-profile-photo><input type="hidden" name="csrf" value="'+e(token(c))+'"><label>이미지 선택<input type="file" accept="image/png,image/jpeg,image/webp"></label><input type="hidden" name="photo" value=""><img class="profile-photo" width="96" height="96" alt="새 사진 미리보기" hidden><p role="status" aria-live="polite"></p><button type="submit" disabled>사진 저장</button></form><script src="/raster-variant.js?v=2" defer></script><script src="/profile-photo.js?v=2" defer></script>';
  return page(c,'프로필 사진',(p?photoMarkup(uid(c)): '<p class="muted">등록한 사진이 없습니다.</p>')+upload+(p?form('/account/photo/delete',token(c),button('사진 삭제')):'')+'<p class="muted">구글 로그인 시 저장된 사진이 없으면 구글 프로필을 자동 등록합니다. 사진을 삭제하면 자동 등록하지 않습니다. 직접 선택한 사진의 원본은 서버로 전송하지 않습니다. 브라우저에서 중앙을 잘라 128 × 128 WebP로 변환합니다. 공개 프로필을 활성화하면 사진도 공개되며 비공개·차단·탈퇴 상태에서는 다른 이용자가 볼 수 없습니다.</p>'+link('/account','회원정보','btn secondary'));
 });
 app.post('/account/photo',async c=>{
  if(!uid(c))return error(c,'로그인이 필요합니다.',403);
  const raw=field(c,'photo'),data=decodePhoto(raw);
  if(!data)return error(c,'128 × 128 정적 WebP 사진을 선택하세요. 최대 32KiB입니다.');
  if(!await rate(c,'profile-photo:'+uid(c),5,3600)||!await rate(c,'profile-photo-site',200,86400))return error(c,'사진 저장 요청이 너무 많습니다.',429);
  try{const p=await one(c,photoPutSql,raw,data.byteLength,uid(c));if(!p)return error(c,'회원 상태가 변경되었습니다.',409);}catch(err){if(String(err).includes('profile_photo_denied'))return error(c,'사진 보관 한도 또는 회원 상태를 확인하세요.',409);throw err;}
  return redirect(c,'/account/photo');
 });
 app.post('/account/photo/delete',async c=>{
  if(!uid(c))return error(c,'로그인이 필요합니다.',403);
  if(!await rate(c,'profile-photo-delete:'+uid(c),10,3600))return error(c,'요청이 너무 많습니다.',429);
  await c.env.DB.batch([stmt(c,'UPDATE users SET profile_photo_auto_disabled=1 WHERE id=? AND active=1',uid(c)),stmt(c,'DELETE FROM profile_photos WHERE user_id=? AND EXISTS(SELECT 1 FROM users u WHERE u.id=profile_photos.user_id AND u.active=1)',uid(c))]);
  return redirect(c,'/account/photo');
 });
 const servePhoto=(c:C,row:{data_base64:string;bytes:number;mime:string}|null)=>{
  if(!row)return c.text('Not found',404);
  const data=decodeStoredPhoto(row.data_base64,row.mime);
  if(!data||data.byteLength!==row.bytes)return c.text('Not found',404);
  return new Response(c.req.method==='HEAD'?null:data.buffer,{headers:{'Content-Type':row.mime,'Content-Length':String(data.byteLength),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"}});
 };
 app.get('/profile-photo/:id',async c=>servePhoto(c,await one<{data_base64:string;bytes:number;mime:string}>(c,photoReadSql,idOf(c.req.param('id')),uid(c))));
 app.get('/legacy-author-photo/:id',async c=>servePhoto(c,await one<{data_base64:string;bytes:number;mime:string}>(c,historicalIconSql,idOf(c.req.param('id')))));
 app.get('/admin/registration-policy',async c=>{
  const [rows,current,emailPolicy]=await Promise.all([all<RegistrationPolicy>(c,'SELECT id,notice,agreement_required,profile_choice,created_at FROM registration_policies ORDER BY id DESC LIMIT 100'),one<{value:string}>(c,"SELECT value FROM settings WHERE key='registration_policy_id'"),one<{value:string}>(c,"SELECT value FROM settings WHERE key='signup_email_required'")]);
  const p=rows.find(r=>String(r.id)===current?.value);
  const emailSettings='<h2>가입 이메일 인증</h2><p class="muted">메일 발송 서비스: '+(mailReady(await effectiveMail(c))?'설정됨 · 실제 수신 테스트 후 활성화하세요.':'미연결 · 발송 서비스를 먼저 연결해야 합니다.')+'</p>'+form('/admin/registration-policy/email',token(c),checkOption('신규 일반 회원가입 시 이메일 인증 필수','enabled',emailPolicy?.value==='1'?1:0)+button('인증 설정 저장'))+'<p class="muted">6자리 인증번호 · 15분 유효 · 기존 회원 및 제공자가 검증한 소셜 가입 이메일에는 재인증을 요구하지 않습니다. 활성화 후 발송 장애가 발생하면 인증을 건너뛸 수 없습니다.</p>';
  return page(c,'회원가입 정책','<p class="muted">현재 '+(p?'정책 #'+p.id:'기본 가입 방식')+' · 기존 회원의 가입 기록은 변경하지 않습니다.</p>'+emailSettings+form('/admin/registration-policy',token(c),area('가입 안내 (운영자가 작성, 일반 텍스트)','notice',p?.notice??'','maxlength="4000"')+checkOption('가입 안내 동의 필수','agreement_required',p?.agreement_required??0)+checkOption('가입 시 공개 프로필 선택 허용','profile_choice',p?.profile_choice??0)+button('새 정책 활성화'))+form('/admin/registration-policy/disable',token(c),button('기본 가입 방식으로 복귀'))+'<p class="muted">내용 변경 시 새 버전을 생성하며 이전 동의 기록을 보존합니다. 최대 100개 버전. 가입 동의 기능이 개인정보·법률 요건 충족을 보장하지는 않습니다.</p>'+table(['버전','동의 필수','공개 선택','등록일'],rows.map(r=>[link('/admin/registration-policy/'+r.id,'#'+r.id+(p?.id===r.id?' (현재)':'')),r.agreement_required?'예':'아니오',r.profile_choice?'예':'아니오',fmtDate(r.created_at)])),200,true);
 });
 app.get('/admin/registration-policy/:id',async c=>{
  const p=await one<RegistrationPolicy>(c,'SELECT * FROM registration_policies WHERE id=?',idOf(c.req.param('id')));
  if(!p)return error(c,'정책이 없습니다.',404);
  return page(c,'가입 정책 #'+p.id,'<p class="muted">'+fmtDate(p.created_at)+' · '+(p.agreement_required?'동의 필수':'동의 필수 아님')+'</p><div class="post-body">'+e(p.notice||'안내 없음')+'</div>'+link('/admin/registration-policy','정책 목록','btn secondary'),200,true);
 });
 app.post('/admin/registration-policy/email',async c=>{
  const enabled=field(c,'enabled');
  if(!['0','1'].includes(enabled)||(enabled==='1'&&!mailReady(await effectiveMail(c))))return error(c,'메일 발송 서비스를 먼저 연결하세요.',400);
  if(!await rate(c,'signup-email-policy:'+uid(c),20,3600))return error(c,'요청이 너무 많습니다.',429);
  await c.env.DB.batch([
   stmt(c,"INSERT INTO settings(key,value) SELECT 'signup_email_required',? WHERE "+adminGuard+" ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE settings.value<>excluded.value",enabled,uid(c)),
   audit(c,'registration.email',enabled),
   stmt(c,'DELETE FROM signup_email_challenges WHERE changes()=1')
  ]);
  return redirect(c,'/admin/registration-policy');
 });
 app.post('/admin/registration-policy',async c=>{
  const p=registrationPolicyInput(c.get('fields'));
  if(!p)return error(c,'가입 안내 및 정책 설정을 확인하세요.');
  if(!await rate(c,'signup-policy:'+uid(c),20,3600))return error(c,'요청이 너무 많습니다.',429);
  try{
   const r=await c.env.DB.batch([stmt(c,'INSERT INTO registration_policies(notice,agreement_required,profile_choice,created_by) SELECT ?,?,?,? WHERE '+adminGuard,p.notice,p.agreement_required,p.profile_choice,uid(c),uid(c)),stmt(c,"UPDATE settings SET value=CAST((SELECT MAX(id) FROM registration_policies) AS TEXT) WHERE key='registration_policy_id' AND changes()=1"),stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT ?,'registration.policy',value FROM settings WHERE key='registration_policy_id' AND changes()=1",uid(c))]);
   if(r[0].meta.changes!==1)return error(c,'권한이 변경되었습니다.',409);
  }catch(err){if(String(err).includes('registration_policy_invalid'))return error(c,'정책 보관 한도 또는 권한을 확인하세요.',409);throw err;}
  return redirect(c,'/admin/registration-policy');
 });
 app.post('/admin/registration-policy/disable',async c=>{
  await c.env.DB.batch([stmt(c,"UPDATE settings SET value='0' WHERE key='registration_policy_id' AND value<>'0' AND "+adminGuard,uid(c)),audit(c,'registration.policy_disable','0')]);
  return redirect(c,'/admin/registration-policy');
 });
 app.get('/admin/popular-search',async c=>{
  const day=searchDay(now()),[rows,s,q]=await Promise.all([all<PopularTerm>(c,termAdminSql,day-6,day),one<{value:string}>(c,"SELECT value FROM settings WHERE key='popular_search_enabled'"),one<{day:number;hits:number}>(c,'SELECT day,hits FROM search_daily_quota WHERE id=1')]);
  return page(c,'인기 검색어 관리',form('/admin/popular-search/switch',token(c),checkOption('공개 검색어 집계 사용','enabled',s?.value??'0')+button('저장'))+'<p class="muted">관리자가 등록한 공개 키워드와 정확히 일치하는 첫 통합 검색만 집계합니다. 등록하지 않은 검색어, 이용자 ID, IP, 검색 기록은 저장하지 않습니다. 5분 내 마지막 동일 검색은 근사 중복 제외, UTC 하루 '+SEARCH_DAILY_CAP+'회 성공 집계 상한, 30일 보존. 오늘 '+e(q?.day===day?q.hits:0)+'회.</p>'+table(['공개 검색어','최근 7일','상태'],rows.map(r=>[e(r.term),e(r.hits),form('/admin/popular-search/'+r.id,token(c),'<input type="hidden" name="enabled" value="'+(r.enabled?0:1)+'">'+button(r.enabled?'숨김':'사용'))]))+'<h2>공개 검색어 추가</h2>'+form('/admin/popular-search',token(c),input('공개 검색어 (2~40자)','term','','text','required minlength="2" maxlength="40"')+button('추가'))+'<p class="muted">개인 이름·연락처 등 민감한 검색어는 등록하지 마세요. 최대 100개. 숨김 처리하면 순위와 집계에서 제외됩니다.</p>',200,true);
 });
 app.post('/admin/popular-search/switch',async c=>{
  const enabled=field(c,'enabled');if(!['0','1'].includes(enabled))return error(c,'설정을 확인하세요.');
  await c.env.DB.batch([stmt(c,"UPDATE settings SET value=? WHERE key='popular_search_enabled' AND "+adminGuard,enabled,uid(c)),audit(c,'search.popular_switch',enabled)]);
  return redirect(c,'/admin/popular-search');
 });
 app.post('/admin/popular-search',async c=>{
  const term=approvedTerm(field(c,'term'));if(!term)return error(c,'공개 검색어 형식을 확인하세요.');
  if(!await rate(c,'popular-catalog:'+uid(c),30,3600))return error(c,'요청이 너무 많습니다.',429);
  try{const r=await c.env.DB.batch([stmt(c,'INSERT INTO search_terms(term) SELECT ? WHERE '+adminGuard+' ON CONFLICT DO NOTHING RETURNING id',term,uid(c)),audit(c,'search.term_add',term)]);if(!r[0].results.length)return error(c,'이미 등록된 검색어이거나 권한이 변경되었습니다.',409);}catch(err){if(String(err).includes('search_term_limit'))return error(c,'등록 한도에 도달했습니다.',409);throw err;}
  return redirect(c,'/admin/popular-search');
 });
 app.post('/admin/popular-search/:id',async c=>{
  const id=idOf(c.req.param('id')),enabled=field(c,'enabled');
  if(!id||!['0','1'].includes(enabled))return error(c,'설정을 확인하세요.');
  await c.env.DB.batch([stmt(c,'UPDATE search_terms SET enabled=? WHERE id=? AND '+adminGuard,Number(enabled),id,uid(c)),audit(c,'search.term_state',id+':'+enabled)]);
  return redirect(c,'/admin/popular-search');
 });
 app.get('/admin/profile-photos',async c=>{
  const q=await one<{photo_count:number}>(c,'SELECT photo_count FROM profile_photo_quota WHERE id=1');
  return page(c,'프로필 사진 저장 현황','<p class="metric">등록 사진<strong>'+e(q?.photo_count??0)+' / '+PHOTO_COUNT+'</strong></p><p class="muted">회원당 최대 '+PHOTO_BYTES+' bytes WebP 원본 데이터(인코딩 전), 전체 최대 512장. 사진은 DB에 별도 저장되며 R2와 무관합니다. 비공개 사진은 본인만 볼 수 있습니다. 차단·탈퇴 사진은 복구를 위해 보존하며 직접 삭제한 사진은 제거됩니다.</p>',200,true);
 });
}
