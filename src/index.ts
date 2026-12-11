import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { escapeHtml as e, randomToken, digest, hashPassword, verifyPassword, validPassword, validUsername, validSlug, validEmail, canAccess, sameOrigin, escapeLike, intRange, equal } from './security';
import { layout, form, input, area, select, button, link, table, fmtDate, type Viewer, type Board } from './views';

type Bindings={DB:D1Database;ASSETS:Fetcher};
type Vars={viewer:Viewer|null;csrf:string;fields:Record<string,string>};
type C=Context<{Bindings:Bindings;Variables:Vars}>;
type User=Viewer & {email:string;password_hash:string;created_at:number};
type Group={id:number;name:string;sort_order:number};
type Post={id:number;board_id:number;author_id:number;title:string;body:string;category:string;pinned:number;deleted:number;created_at:number;updated_at:number;display_name:string;comment_count?:number};
type Comment={id:number;author_id:number;body:string;created_at:number;display_name:string};
const app=new Hono<{Bindings:Bindings;Variables:Vars}>();
const now=()=>Math.floor(Date.now()/1000);
const SESSION_TTL=60*60*24*7;
const levels:[number,string][]=Array.from({length:11},(_,i)=>[i,i===0?'비회원':i===10?'최고관리자':i+'등급']);
const skins:[string,string][]=[['list','기본 목록'],['gallery','갤러리(텍스트 카드)'],['downloads','자료실(기본 목록)'],['qna','질문답변(기본 목록)']];
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
async function all<T>(c:C,sql:string,...args:unknown[]){return (await stmt(c,sql,...args).all<T>()).results;}
async function one<T>(c:C,sql:string,...args:unknown[]){return stmt(c,sql,...args).first<T>();}
const run=(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).run();
const field=(c:C,k:string)=>c.get('fields')?.[k]??'';
const cut=(s:string,n:number)=>s.trim().slice(0,n);
const viewer=(c:C)=>c.get('viewer');
const level=(c:C)=>viewer(c)?.role==='admin'?10:viewer(c)?.level??0;
const isAdmin=(c:C)=>viewer(c)?.role==='admin';
const allow=(c:C,n:number)=>canAccess(level(c),n);
const token=(c:C)=>c.get('csrf');
const secure=(c:C)=>new URL(c.req.url).protocol==='https:';
const cookie=(c:C,name:string,value:string,age:number,httpOnly=true)=>setCookie(c,name,value,{path:'/',httpOnly,sameSite:'Lax',secure:secure(c),maxAge:age});
const redir=(c:C,url:string)=>c.redirect(url,303);
const idOf=(s:string|undefined)=>{const n=Number(s);return Number.isSafeInteger(n)&&n>0?n:0;};
async function settings(c:C){return Object.fromEntries((await all<{key:string;value:string}>(c,'SELECT key,value FROM settings')).map(x=>[x.key,x.value]));}
async function page(c:C,title:string,body:string,status:200|400|403|404|409|429|500=200,admin=false){
 const [s,boards]=await Promise.all([settings(c),all<Board>(c,'SELECT * FROM boards WHERE enabled=1 AND list_level<=? ORDER BY sort_order,id LIMIT 100',level(c))]);
 c.header('Cache-Control','private, no-store');
 return c.html(layout(title,body,viewer(c),token(c),s.site_name||'CloudBoard',boards,admin),status);
}
const error=(c:C,msg:string,status:400|403|404|409|429|500=400)=>page(c,'안내','<p class="error">'+e(msg)+'</p>'+link('/','홈으로','btn secondary'),status);
const audit=(c:C,action:string,target:string)=>run(c,'INSERT INTO audit_log(actor_id,action,target) VALUES (?,?,?)',viewer(c)!.id,action,target);
async function rate(c:C,key:string,max:number,seconds=900){
 const bucket=Math.floor(now()/seconds), k=await digest(key);
 const r=await one<{hits:number}>(c,'INSERT INTO rate_limits(key,window,hits) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN window=excluded.window THEN hits+1 ELSE 1 END,window=excluded.window RETURNING hits',k,bucket);
 return (r?.hits??max+1)<=max;
}
const ip=(c:C)=>c.req.header('CF-Connecting-IP')||'local';
async function startSession(c:C,uid:number){
 const t=randomToken(); await run(c,'INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,?)',await digest(t),uid,now()+SESSION_TTL); cookie(c,'cb_session',t,SESSION_TTL);
}
async function findBoard(c:C,slug:string){return one<Board>(c,'SELECT * FROM boards WHERE slug=? AND (enabled=1 OR ?=1)',slug,isAdmin(c)?1:0);}
async function findPost(c:C,b:Board,id:number){return one<Post>(c,'SELECT p.*,u.display_name FROM posts p JOIN users u ON u.id=p.author_id WHERE p.id=? AND p.board_id=? AND p.deleted=0',id,b.id);}
const canManage=(c:C,p:{author_id:number})=>!!viewer(c)&&(isAdmin(c)||viewer(c)!.id===p.author_id);

app.use('*',async(c,next)=>{
 c.header('X-Content-Type-Options','nosniff'); c.header('Referrer-Policy','same-origin');
 c.header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
 c.header('X-Frame-Options','DENY');
 if(c.req.path==='/health'){return next();}
 let csrf=getCookie(c,'cb_csrf')||'';
 if(!/^[a-f0-9]{64}$/.test(csrf)){csrf=randomToken();cookie(c,'cb_csrf',csrf,SESSION_TTL);}
 c.set('csrf',csrf);
 let v:Viewer|null=null;const session=getCookie(c,'cb_session');
 if(session&&/^[a-f0-9]{64}$/.test(session)){v=await one<Viewer>(c,'SELECT u.id,u.username,u.display_name,u.role,u.level,u.active FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1',await digest(session),now());}
 c.set('viewer',v);
 if(c.req.method==='POST'){
  if(!sameOrigin(c.req.header('Origin'),c.req.url))return error(c,'잘못된 요청 출처입니다.',403);
  const len=Number(c.req.header('Content-Length')||0);if(len>256000)return error(c,'요청 용량을 초과했습니다.');
  if(!c.req.header('Content-Type')?.startsWith('application/x-www-form-urlencoded'))return error(c,'지원하지 않는 요청 형식입니다.');
  const reader=c.req.raw.body?.getReader(); const decoder=new TextDecoder();let size=0,text='';
  if(reader){while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>256000){await reader.cancel();return error(c,'요청 용량을 초과했습니다.');}text+=decoder.decode(chunk.value,{stream:true});}text+=decoder.decode();}
  const fields=Object.fromEntries(new URLSearchParams(text));c.set('fields',fields);
  if(!equal(fields.csrf||'',csrf))return error(c,'요청 보안 토큰이 만료되었습니다. 다시 시도하세요.',403);
 }
 await next();
});
app.get('/health',c=>c.json({ok:true,engine:'CloudBoard',version:'0.1.0'}));
app.get('/',async c=>{
 const groups=await all<Group>(c,'SELECT * FROM board_groups ORDER BY sort_order,id LIMIT 100');
 const boards=await all<Board>(c,'SELECT * FROM boards WHERE enabled=1 AND list_level<=? ORDER BY sort_order,id LIMIT 100',level(c));
 return page(c,'커뮤니티',groups.map(g=>'<h2>'+e(g.name)+'</h2><div class="cards">'+boards.filter(b=>b.group_id===g.id).map(b=>'<a class="card" href="/board/'+e(b.slug)+'"><strong>'+e(b.name)+'</strong><span class="muted">'+e(b.description)+'</span></a>').join('')+'</div>').join('')||'<p>게시판이 없습니다.</p>');
});
app.get('/login',c=>page(c,'로그인',form('/login',token(c),input('아이디 또는 이메일','account','','text','required autocomplete="username" maxlength="254"')+input('비밀번호','password','','password','required autocomplete="current-password" maxlength="128"')+button('로그인'))));
app.post('/login',async c=>{
 const account=cut(field(c,'account'),254).toLowerCase(),password=field(c,'password');
 if(!account||password.length>128||!password)return error(c,'로그인 정보를 확인하세요.');
 if(!(await rate(c,'login:ip:'+ip(c),30))||!(await rate(c,'login:account:'+account,8)))return error(c,'로그인 요청이 너무 많습니다.',429);
 const u=await one<User>(c,'SELECT * FROM users WHERE username=? OR email=?',account,account);
 // Uniform PBKDF2 work even when the account is absent.
 const fake='pbkdf2-sha256$100000$00000000000000000000000000000000$'+'0'.repeat(64);
 const good=await verifyPassword(password,u?.password_hash||fake);
 if(!u||!u.active||!good)return error(c,'로그인 정보를 확인하세요.',403);
 const old=getCookie(c,'cb_session');if(old)await run(c,'DELETE FROM sessions WHERE token_hash=?',await digest(old));
 await startSession(c,u.id);return redir(c,u.role==='admin'?'/admin':'/');
});
app.get('/register',async c=>{if((await settings(c)).registration!=='1')return error(c,'회원가입이 중지되었습니다.',403);return page(c,'회원가입',form('/register',token(c),input('아이디 (영문·숫자·밑줄 3~24자)','username','','text','required maxlength="24" autocomplete="username"')+input('닉네임','display_name','','text','required maxlength="40"')+input('이메일','email','','email','required maxlength="254"')+input('비밀번호 (12자 이상)','password','','password','required minlength="12" maxlength="128" autocomplete="new-password"')+input('비밀번호 확인','confirm','','password','required minlength="12" maxlength="128" autocomplete="new-password"')+button('가입')));});
app.post('/register',async c=>{
 if((await settings(c)).registration!=='1')return error(c,'회원가입이 중지되었습니다.',403);
 if(!(await rate(c,'register:'+ip(c),5,3600)))return error(c,'가입 요청이 너무 많습니다.',429);
 const username=field(c,'username').trim().toLowerCase(),email=field(c,'email').trim().toLowerCase(),name=cut(field(c,'display_name'),40),password=field(c,'password');
 if(username==='admin'||email==='admin@cloudboard.invalid'||!validUsername(username)||!validEmail(email)||!name||!validPassword(password)||password!==field(c,'confirm'))return error(c,'입력 정보를 확인하세요.');
 const hash=await hashPassword(password);
 const u=await one<{id:number}>(c,'INSERT INTO users(username,email,display_name,password_hash) VALUES (?,?,?,?) ON CONFLICT DO NOTHING RETURNING id',username,email,name,hash);
 if(!u)return error(c,'이미 사용 중인 아이디 또는 이메일입니다.',409);
 await startSession(c,u.id);return redir(c,'/');
});
app.post('/logout',async c=>{const t=getCookie(c,'cb_session');if(t)await run(c,'DELETE FROM sessions WHERE token_hash=?',await digest(t));deleteCookie(c,'cb_session',{path:'/',secure:secure(c),sameSite:'Lax'});return redir(c,'/');});

app.get('/board/:slug',async c=>{
 const b=await findBoard(c,c.req.param('slug'));if(!b||!allow(c,b.list_level))return error(c,'게시판에 접근할 수 없습니다.',403);
 const p=intRange(c.req.query('page'),1,500,1),q=cut(c.req.query('q')||'',80),cat=cut(c.req.query('category')||'',50);
 const where=['p.board_id=?','p.deleted=0'],args:unknown[]=[b.id];
 if(cat){where.push('p.category=?');args.push(cat);}
 if(q){const val='%'+escapeLike(q)+'%';if(allow(c,b.read_level)){where.push("(p.title LIKE ? ESCAPE '\\' OR p.body LIKE ? ESCAPE '\\')");args.push(val,val);}else{where.push("p.title LIKE ? ESCAPE '\\'");args.push(val);}}
 const posts=await all<Post>(c,'SELECT p.id,p.title,p.category,p.pinned,p.created_at,u.display_name,(SELECT COUNT(*) FROM comments WHERE post_id=p.id AND deleted=0) comment_count FROM posts p JOIN users u ON u.id=p.author_id WHERE '+where.join(' AND ')+' ORDER BY p.pinned DESC,p.id DESC LIMIT ? OFFSET ?',...args,b.page_size+1,(p-1)*b.page_size);
 const more=posts.length>b.page_size;const rows=posts.slice(0,b.page_size);
 const url='/board/'+b.slug;
 const qlink=(n:number)=>url+'?'+new URLSearchParams({page:String(n),q,category:cat});
 const title=(x:Post)=>link(url+'/post/'+x.id,x.title)+(x.comment_count?' <span class="muted">['+x.comment_count+']</span>':'');
 const list=b.skin==='gallery'?'<div class="cards">'+rows.map(x=>'<div class="card">'+(x.pinned?'<span class="notice">공지</span> ':'')+'<strong>'+title(x)+'</strong><span class="muted">'+e(x.display_name)+' · '+fmtDate(x.created_at)+'</span></div>').join('')+'</div>':table(['번호','제목','작성자','날짜'],rows.map(x=>[x.pinned?'<span class="notice">공지</span>':String(x.id),(x.category?'<span class="muted">['+e(x.category)+']</span> ':'')+title(x),e(x.display_name),fmtDate(x.created_at)]));
 const categories=b.categories.split(',').map(s=>s.trim()).filter(Boolean);
 const search='<form method="get" action="'+e(url)+'">'+select('분류','category',[['','전체'],...categories.map(x=>[x,x] as [string,string])],cat)+input('검색','q',q,'search','maxlength="80"')+button('검색')+'</form>';
 return page(c,b.name,'<p class="muted">'+e(b.description)+'</p><div class="toolbar">'+search+(allow(c,b.write_level)&&viewer(c)?link(url+'/write','글쓰기','btn'):'')+'</div>'+list+'<div class="pagination">'+(p>1?link(qlink(p-1),'이전'):'')+'<strong>'+p+'</strong>'+(more&&p<500?link(qlink(p+1),'다음'):'')+'</div>');
});
function editor(b:Board,csrf:string,p?:Post,admin=false){
 const cats=b.categories.split(',').map(s=>s.trim()).filter(Boolean);
 const action='/board/'+b.slug+(p?'/post/'+p.id+'/edit':'/write');
 return form(action,csrf,(cats.length?select('분류','category',[['','미분류'],...cats.map(x=>[x,x] as [string,string])],p?.category||''):'')+input('제목','title',p?.title||'','text','required maxlength="150"')+area('내용','body',p?.body||'','required maxlength="20000"')+(admin?select('공지','pinned',[[0,'일반'],[1,'공지']],p?.pinned||0):'')+button('저장'));
}
app.get('/board/:slug/write',async c=>{const b=await findBoard(c,c.req.param('slug'));if(!b||!viewer(c)||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'글쓰기 권한이 없습니다.',403);return page(c,b.name+' 글쓰기',editor(b,token(c),undefined,isAdmin(c)));});
const postFields=(c:C,b:Board)=>{const title=cut(field(c,'title'),150),body=field(c,'body').trim(),category=cut(field(c,'category'),50);return {title,body,category,valid:!!title&&!!body&&body.length<=20000&&(!category||b.categories.split(',').map(x=>x.trim()).includes(category))};};
app.post('/board/:slug/write',async c=>{
 const b=await findBoard(c,c.req.param('slug')),v=viewer(c);if(!b||!v||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'글쓰기 권한이 없습니다.',403);
 if(!(await rate(c,'post:'+v.id,30,3600)))return error(c,'글쓰기 요청이 너무 많습니다.',429);
 const p=postFields(c,b);if(!p.valid)return error(c,'제목·내용·분류를 확인하세요.');
 const row=await one<{id:number}>(c,'INSERT INTO posts(board_id,author_id,title,body,category,pinned) VALUES (?,?,?,?,?,?) RETURNING id',b.id,v.id,p.title,p.body,p.category,isAdmin(c)&&field(c,'pinned')==='1'?1:0);
 return redir(c,'/board/'+b.slug+'/post/'+row!.id);
});
app.get('/board/:slug/post/:id',async c=>{
 const b=await findBoard(c,c.req.param('slug'));if(!b||!allow(c,b.list_level)||!allow(c,b.read_level))return error(c,'읽기 권한이 없습니다.',403);
 const p=await findPost(c,b,idOf(c.req.param('id')));if(!p)return error(c,'게시글이 없습니다.',404);
 const url='/board/'+b.slug+'/post/'+p.id, comments=await all<Comment>(c,'SELECT c.id,c.author_id,c.body,c.created_at,u.display_name FROM comments c JOIN users u ON u.id=c.author_id WHERE c.post_id=? AND c.deleted=0 ORDER BY c.id LIMIT 100',p.id);
 const actions=canManage(c,p)?'<div class="inline">'+link(url+'/edit','수정','btn secondary')+form(url+'/delete',token(c),button('삭제'))+'</div>':'';
 const list=comments.map(x=>'<div class="comment"><strong>'+e(x.display_name)+'</strong> <span class="muted">'+fmtDate(x.created_at)+'</span><div class="comment-body">'+e(x.body)+'</div>'+(canManage(c,x)?form(url+'/comment/'+x.id+'/delete',token(c),button('댓글 삭제')):'')+'</div>').join('');
 return page(c,p.title,'<div class="muted">'+e(p.display_name)+' · '+fmtDate(p.created_at)+'</div><div class="post-body">'+e(p.body)+'</div>'+actions+'<h2>댓글</h2>'+list+(viewer(c)&&allow(c,b.comment_level)?form(url+'/comment',token(c),area('댓글 작성','body','','required maxlength="3000"')+button('등록')):'')+link('/board/'+b.slug,'목록','btn secondary'));
});
app.get('/board/:slug/post/:id/edit',async c=>{const b=await findBoard(c,c.req.param('slug'));if(!b||!allow(c,b.read_level)||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'수정 권한이 없습니다.',403);const p=await findPost(c,b,idOf(c.req.param('id')));if(!p||!canManage(c,p))return error(c,'수정 권한이 없습니다.',403);return page(c,'글 수정',editor(b,token(c),p,isAdmin(c)));});
app.post('/board/:slug/post/:id/edit',async c=>{const b=await findBoard(c,c.req.param('slug'));if(!b||!allow(c,b.read_level)||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'수정 권한이 없습니다.',403);const p=await findPost(c,b,idOf(c.req.param('id')));if(!p||!canManage(c,p))return error(c,'수정 권한이 없습니다.',403);const x=postFields(c,b);if(!x.valid)return error(c,'내용을 확인하세요.');await run(c,'UPDATE posts SET title=?,body=?,category=?,pinned=?,updated_at=? WHERE id=?',x.title,x.body,x.category,isAdmin(c)?Number(field(c,'pinned')==='1'):p.pinned,now(),p.id);return redir(c,'/board/'+b.slug+'/post/'+p.id);});
app.post('/board/:slug/post/:id/delete',async c=>{const b=await findBoard(c,c.req.param('slug'));if(!b||!allow(c,b.read_level)||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'삭제 권한이 없습니다.',403);const p=await findPost(c,b,idOf(c.req.param('id')));if(!p||!canManage(c,p))return error(c,'삭제 권한이 없습니다.',403);await run(c,'UPDATE posts SET deleted=1,updated_at=? WHERE id=?',now(),p.id);return redir(c,'/board/'+b.slug);});
app.post('/board/:slug/post/:id/comment',async c=>{const b=await findBoard(c,c.req.param('slug')),v=viewer(c);if(!b||!v||!allow(c,b.read_level)||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.comment_level))return error(c,'댓글 권한이 없습니다.',403);const p=await findPost(c,b,idOf(c.req.param('id')));if(!p)return error(c,'게시글이 없습니다.',404);const body=field(c,'body').trim();if(!body||body.length>3000)return error(c,'댓글 내용을 확인하세요.');if(!(await rate(c,'comment:'+v.id,60,3600)))return error(c,'댓글 요청이 너무 많습니다.',429);await run(c,'INSERT INTO comments(post_id,author_id,body) VALUES (?,?,?)',p.id,v.id,body);return redir(c,'/board/'+b.slug+'/post/'+p.id);});
app.post('/board/:slug/post/:id/comment/:cid/delete',async c=>{const b=await findBoard(c,c.req.param('slug'));if(!b||!allow(c,b.read_level)||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.comment_level))return error(c,'삭제 권한이 없습니다.',403);const p=await findPost(c,b,idOf(c.req.param('id')));if(!p)return error(c,'게시글이 없습니다.',404);const x=await one<Comment>(c,'SELECT * FROM comments WHERE id=? AND post_id=? AND deleted=0',idOf(c.req.param('cid')),p.id);if(!x||!canManage(c,x))return error(c,'삭제 권한이 없습니다.',403);await run(c,'UPDATE comments SET deleted=1 WHERE id=?',x.id);return redir(c,'/board/'+b.slug+'/post/'+p.id);});

app.use('/admin/*',async(c,next)=>{if(!isAdmin(c))return error(c,'관리자만 접근할 수 있습니다.',403);await next();});
app.get('/admin',async c=>{
 if(!isAdmin(c))return error(c,'관리자만 접근할 수 있습니다.',403);
 const counts=await one<{users:number;boards:number;posts:number;comments:number}>(c,'SELECT (SELECT COUNT(*) FROM users) users,(SELECT COUNT(*) FROM boards) boards,(SELECT COUNT(*) FROM posts WHERE deleted=0) posts,(SELECT COUNT(*) FROM comments WHERE deleted=0) comments');
 const metrics=[['회원',counts?.users],['게시판',counts?.boards],['게시글',counts?.posts],['댓글',counts?.comments]];
 return page(c,'운영 현황','<div class="metrics">'+metrics.map(([n,v])=>'<div class="metric">'+e(n)+'<strong>'+e(v)+'</strong></div>').join('')+'</div><h2>시스템</h2><p>CloudBoard 0.1.0 · D1 · 한국어</p><p class="muted">R2 첨부파일 및 비용 보호는 후속 단계에서 구현합니다.</p>',200,true);
});
app.get('/admin/settings',async c=>{const s=await settings(c);return page(c,'환경설정',form('/admin/settings',token(c),input('사이트 이름','site_name',s.site_name,'text','required maxlength="80"')+area('사이트 소개','site_description',s.site_description,'maxlength="500"')+select('회원가입','registration',[[1,'허용'],[0,'중지']],s.registration)+button('저장')),200,true);});
app.post('/admin/settings',async c=>{const name=cut(field(c,'site_name'),80);if(!name)return error(c,'사이트 이름을 입력하세요.');await c.env.DB.batch([stmt(c,'UPDATE settings SET value=? WHERE key=?',name,'site_name'),stmt(c,'UPDATE settings SET value=? WHERE key=?',cut(field(c,'site_description'),500),'site_description'),stmt(c,'UPDATE settings SET value=? WHERE key=?',field(c,'registration')==='1'?'1':'0','registration'),stmt(c,'INSERT INTO audit_log(actor_id,action,target) VALUES (?,?,?)',viewer(c)!.id,'settings.update','site')]);return redir(c,'/admin/settings');});
app.get('/admin/groups',async c=>{const groups=await all<Group>(c,'SELECT * FROM board_groups ORDER BY sort_order,id LIMIT 100');return page(c,'게시판 그룹',table(['번호','그룹명','순서','관리'],groups.map(g=>[String(g.id),e(g.name),String(g.sort_order),link('/admin/groups/'+g.id,'수정')]))+'<h2>그룹 추가</h2>'+form('/admin/groups',token(c),input('그룹명','name','','text','required maxlength="80"')+input('순서','sort_order','0','number','min="0" max="9999"')+button('추가')),200,true);});
app.post('/admin/groups',async c=>{const name=cut(field(c,'name'),80);if(!name)return error(c,'그룹명을 입력하세요.');const r=await one<{id:number}>(c,'INSERT INTO board_groups(name,sort_order) VALUES (?,?) ON CONFLICT DO NOTHING RETURNING id',name,intRange(field(c,'sort_order'),0,9999,0));if(!r)return error(c,'동일한 그룹명이 있습니다.',409);await audit(c,'group.create',String(r.id));return redir(c,'/admin/groups');});
app.get('/admin/groups/:id',async c=>{const g=await one<Group>(c,'SELECT * FROM board_groups WHERE id=?',idOf(c.req.param('id')));if(!g)return error(c,'그룹이 없습니다.',404);return page(c,'그룹 수정',form('/admin/groups/'+g.id,token(c),input('그룹명','name',g.name,'text','required maxlength="80"')+input('순서','sort_order',g.sort_order,'number','min="0" max="9999"')+button('저장')),200,true);});
app.post('/admin/groups/:id',async c=>{const id=idOf(c.req.param('id')),name=cut(field(c,'name'),80);if(!name)return error(c,'그룹명을 입력하세요.');const existing=await one<Group>(c,'SELECT * FROM board_groups WHERE id=?',id);if(!existing)return error(c,'그룹이 없습니다.',404);if(await one(c,'SELECT id FROM board_groups WHERE name=? AND id<>?',name,id))return error(c,'동일한 그룹명이 있습니다.',409);await run(c,'UPDATE board_groups SET name=?,sort_order=? WHERE id=?',name,intRange(field(c,'sort_order'),0,9999,0),id);await audit(c,'group.update',String(id));return redir(c,'/admin/groups');});
function boardForm(csrf:string,groups:Group[],b?:Board){
 const vals=b||{slug:'',name:'',group_id:groups[0]?.id,description:'',skin:'list',categories:'',page_size:20,list_level:0,read_level:0,write_level:2,comment_level:2,download_level:2,enabled:1,sort_order:0};
 return form('/admin/boards'+(b?'/'+b.id:''),csrf,'<div class="form-grid">'+input('게시판 ID','slug',vals.slug,'text','required maxlength="40" '+(b?'readonly':''))+input('게시판명','name',vals.name,'text','required maxlength="80"')+select('게시판 그룹','group_id',groups.map(g=>[g.id,g.name]),vals.group_id)+select('스킨','skin',skins,vals.skin)+input('목록 수','page_size',vals.page_size,'number','min="10" max="50"')+input('정렬 순서','sort_order',vals.sort_order,'number','min="0" max="9999"')+select('목록 권한','list_level',levels,vals.list_level)+select('읽기 권한','read_level',levels,vals.read_level)+select('쓰기 권한','write_level',levels.slice(1),vals.write_level)+select('댓글 권한','comment_level',levels.slice(1),vals.comment_level)+select('다운로드 권한 (예약)','download_level',levels,vals.download_level)+select('상태','enabled',[[1,'사용'],[0,'숨김']],vals.enabled)+'</div>'+area('설명','description',vals.description,'maxlength="500"')+input('분류 (쉼표로 구분)','categories',vals.categories,'text','maxlength="500"')+button('저장'));
}
app.get('/admin/boards',async c=>{const [boards,groups]=await Promise.all([all<Board>(c,'SELECT * FROM boards ORDER BY sort_order,id LIMIT 100'),all<Group>(c,'SELECT * FROM board_groups ORDER BY sort_order,id LIMIT 100')]);return page(c,'게시판 관리',table(['ID','게시판명','스킨','상태','관리'],boards.map(b=>[e(b.slug),e(b.name),e(b.skin),b.enabled?'사용':'숨김',link('/admin/boards/'+b.id,'설정')]))+'<h2>게시판 생성</h2>'+boardForm(token(c),groups),200,true);});
app.get('/admin/boards/:id',async c=>{const b=await one<Board>(c,'SELECT * FROM boards WHERE id=?',idOf(c.req.param('id')));if(!b)return error(c,'게시판이 없습니다.',404);const groups=await all<Group>(c,'SELECT * FROM board_groups ORDER BY sort_order,id LIMIT 100');return page(c,'게시판 설정',boardForm(token(c),groups,b),200,true);});
async function saveBoard(c:C,existing?:Board){
 const slug=existing?.slug||field(c,'slug').trim(),name=cut(field(c,'name'),80),group=idOf(field(c,'group_id')),skin=field(c,'skin');
 if(!validSlug(slug)||!name||!skins.some(x=>x[0]===skin)||!await one(c,'SELECT id FROM board_groups WHERE id=?',group))return error(c,'게시판 정보를 확인하세요.');
 const cats=Array.from(new Set(field(c,'categories').split(',').map(x=>cut(x,50)).filter(Boolean))).slice(0,20).join(',');
 const args=[group,name,cut(field(c,'description'),500),skin,cats,intRange(field(c,'page_size'),10,50,20),intRange(field(c,'list_level'),0,10,0),intRange(field(c,'read_level'),0,10,0),intRange(field(c,'write_level'),1,10,2),intRange(field(c,'comment_level'),1,10,2),intRange(field(c,'download_level'),0,10,2),field(c,'enabled')==='1'?1:0,intRange(field(c,'sort_order'),0,9999,0)];
 if(existing){await run(c,'UPDATE boards SET group_id=?,name=?,description=?,skin=?,categories=?,page_size=?,list_level=?,read_level=?,write_level=?,comment_level=?,download_level=?,enabled=?,sort_order=? WHERE id=?',...args,existing.id);await audit(c,'board.update',slug);}
 else {const r=await one<{id:number}>(c,'INSERT INTO boards(slug,group_id,name,description,skin,categories,page_size,list_level,read_level,write_level,comment_level,download_level,enabled,sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id',slug,...args);if(!r)return error(c,'이미 존재하는 게시판 ID입니다.',409);await audit(c,'board.create',slug);}
 return redir(c,'/admin/boards');
}
app.post('/admin/boards',c=>saveBoard(c));
app.post('/admin/boards/:id',async c=>{const b=await one<Board>(c,'SELECT * FROM boards WHERE id=?',idOf(c.req.param('id')));if(!b)return error(c,'게시판이 없습니다.',404);return saveBoard(c,b);});
app.get('/admin/users',async c=>{const p=intRange(c.req.query('page'),1,500,1),q=cut(c.req.query('q')||'',80),like='%'+escapeLike(q)+'%';const users=await all<User>(c,"SELECT id,username,email,display_name,role,level,active,created_at FROM users WHERE username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 51 OFFSET ?",like,like,(p-1)*50);return page(c,'회원 관리','<form method="get">'+input('아이디·닉네임 검색','q',q,'search','maxlength="80"')+button('검색')+'</form>'+table(['ID','아이디','닉네임','등급','상태','관리'],users.slice(0,50).map(u=>[String(u.id),e(u.username),e(u.display_name),e(u.role==='admin'?'최고관리자':u.level),u.active?'정상':'차단',u.role==='admin'?'보호됨':link('/admin/users/'+u.id,'수정')]))+'<div class="pagination">'+(p>1?link('/admin/users?'+new URLSearchParams({q,page:String(p-1)}),'이전'):'')+(users.length>50&&p<500?link('/admin/users?'+new URLSearchParams({q,page:String(p+1)}),'다음'):'')+'</div>',200,true);});
app.get('/admin/users/:id',async c=>{const u=await one<User>(c,'SELECT id,username,email,display_name,role,level,active FROM users WHERE id=?',idOf(c.req.param('id')));if(!u||u.role==='admin')return error(c,'관리자 계정은 보호됩니다.',403);return page(c,'회원 수정',form('/admin/users/'+u.id,token(c),input('아이디','username',u.username,'text','readonly')+input('닉네임','display_name',u.display_name,'text','required maxlength="40"')+select('등급','level',levels.slice(1,10),u.level)+select('상태','active',[[1,'정상'],[0,'차단']],u.active)+button('저장')),200,true);});
app.post('/admin/users/:id',async c=>{const id=idOf(c.req.param('id')),u=await one<User>(c,'SELECT id,role FROM users WHERE id=?',id);if(!u||u.role==='admin')return error(c,'관리자 계정은 보호됩니다.',403);const name=cut(field(c,'display_name'),40),lvl=intRange(field(c,'level'),1,9,2),active=field(c,'active')==='1'?1:0;if(!name)return error(c,'닉네임을 입력하세요.');await c.env.DB.batch([stmt(c,'UPDATE users SET display_name=?,level=?,active=? WHERE id=? AND role=?',name,lvl,active,id,'member'),stmt(c,'DELETE FROM sessions WHERE user_id=?',id),stmt(c,'INSERT INTO audit_log(actor_id,action,target) VALUES (?,?,?)',viewer(c)!.id,'member.update',String(id))]);return redir(c,'/admin/users');});
app.get('/admin/audit',async c=>{const logs=await all<{action:string;target:string;created_at:number;display_name:string}>(c,'SELECT a.action,a.target,a.created_at,u.display_name FROM audit_log a JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 100');return page(c,'운영 기록',table(['작업','대상','관리자','일자'],logs.map(x=>[e(x.action),e(x.target),e(x.display_name),fmtDate(x.created_at)])),200,true);});
app.notFound(c=>error(c,'페이지가 없습니다.',404));
app.onError((err,c)=>{console.error('CloudBoard request failed',err.name);return c.html('<!doctype html><html lang="ko"><meta charset="utf-8"><h1>일시적인 오류입니다.</h1><p>다시 시도해주세요.</p></html>',500);});
export default app;
