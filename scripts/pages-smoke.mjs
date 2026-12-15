// No credentials or remote writes: local or public development-site smoke test.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {remoteAuthPolicy,validateRemoteAuth} from './pages-auth-smoke.mjs';
const version=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
const base=process.argv.includes('--remote')?'https://dcwxx.pages.dev':'http://127.0.0.1:8794';
const remote=process.argv.includes('--remote');
const policy=remote?remoteAuthPolicy(process.argv):null;
let count=0;
async function get(path){const r=await fetch(base+path,{redirect:'manual',headers:remote?{'Sec-Purpose':'prefetch'}:undefined,signal:AbortSignal.timeout(20000)});return {status:r.status,headers:r.headers,body:await r.text()};}
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
const h=await get('/health');check('pages dynamic engine',h.status===200&&JSON.parse(h.body).engine==='CloudBoard'&&JSON.parse(h.body).version===version);check('preview noindex',h.headers.get('x-robots-tag')?.includes('noindex'));
const home=await get('/');check('home uses dynamic rendering',home.status===200&&home.body.includes('자유게시판')&&home.headers.get('cache-control')?.includes('no-store'));
check('home discovery panels',home.body.includes('class="home-feed"')&&home.body.includes('최신 게시글')&&home.body.includes('인기 게시글'));
check('per-board recent posts replace redundant board directory after the global feed',home.body.indexOf('class="board-recent-feed"')>home.body.indexOf('class="home-feed"')&&home.body.includes('data-board-recent="free"')&&home.body.includes('data-board-recent="notice"')&&!home.body.includes('class="board-directory"')&&!home.body.includes('directory-item'));
check('recent board panel headings and more links open the correct board',/data-board-recent="free"><div class="feed-heading"><h2><a href="\/board\/free">[^<]+<\/a><\/h2><a class="board-recent-more" href="\/board\/free"/.test(home.body));
check('guest home configuration denied',(await get('/admin/home')).status===403);
const recent=await get('/latest'),comments=await get('/latest-comments');
check('recent posts default tab',recent.status===200&&recent.body.includes('href="/latest" class="btn active" aria-current="page">최근글')&&recent.body.includes('href="/latest-comments" class="btn secondary">최근댓글'));
check('recent comments tab and old URL',comments.status===200&&comments.body.includes('href="/latest-comments" class="btn active" aria-current="page">최근댓글')&&comments.body.includes('href="/latest" class="btn secondary">최근글'));
check('poll page',(await get('/polls')).status===200);
const online=await get('/online');check('online activity page remains available',online.status===200);
check('public activity response has no personal presence table',!online.body.includes('id="online-presence-title"')&&!online.body.includes('<th>IP 주소</th>'));
check('administrator account online activity denied to guest',(await get('/account/online')).status===403);
for(const [name,html] of [['home',home.body],['online',online.body]]){
 const nav=html.match(/<div class="public-nav">([\s\S]*?)<\/div><\/nav>/)?.[1]??'';
 check(name+' public navigation omits home, polls and online',!!nav&&!/href="(?:\/|\/polls|\/online|\/latest-comments)"/.test(nav)&&nav.includes('href="/latest"')&&nav.includes('href="/search"')&&html.includes('<a href="/" class="brand">'));
}
for(const path of ['/admin/staff','/admin/polls','/admin/board-policy','/admin/views','/admin/password-reset','/admin/members-export','/admin/popular-search','/admin/registration-policy','/admin/profile-photos','/admin/point-expiry','/admin/thumbnails','/admin/group-access','/admin/staff-menus','/admin/staff-items','/admin/staff-board-display','/admin/mail','/admin/mail-announcements','/admin/social','/staff/console','/staff/items','/staff/board-display','/account/photo','/account/mail-preferences','/account/social','/staff','/staff/inquiries','/account/inquiries'])check('guest denied '+path,(await get(path)).status===403);
if(!remote)for(const path of ['/auth/google','/auth/google/callback','/password-reset'])check('unconfigured local feature denied '+path,(await get(path)).status===403);
const hashed=(stem,ext)=>new RegExp('/cb-static/'+stem+'-[a-f0-9]{24}\\.'+ext);
check('community layout is independent of admin console',home.body.includes('data-ui="public" data-mode="light"')&&home.body.includes('class="public-nav"')&&!home.body.includes('class="nav-pill"')&&home.body.includes('id="cb-appearance"')&&hashed('appearance','js').test(home.body)&&!home.body.includes('/admin.css')&&!hashed('admin','css').test(home.body));
check('header search removed; full search remains reachable',!home.body.includes('class="header-search"')&&home.body.includes('href="/search"')&&(await get('/search')).status===200);
check('public crowd layer is decorative and conditionally loaded',home.body.includes('class="public-crowd" aria-hidden="true"')&&home.body.includes('data-crowd-side="left"')&&home.body.includes('data-crowd-side="right"')&&/data-crowd-src="\/cb-static\/crowd-[a-f0-9]{24}\.js"/.test(home.body)&&!/<script src="\/(?:crowd\.js|cb-static\/crowd-)/.test(home.body));
const css=await get('/style.css?v=console-34');check('static CSS served',css.status===200&&css.headers.get('content-type')?.includes('text/css'));check('static CSS cache policy',css.headers.get('cache-control')?.includes('max-age=300'));
check('bulk selection script served',(await get('/board-bulk.js?v=2')).status===200);
check('public navigation centered with intrinsic scroll width',hashed('style','css').test(home.body)&&/\.public-nav\{[^}]*width:max-content;min-width:100%;[^}]*justify-content:center;/.test(css.body));
const adminCss=await get('/admin.css?v=1');check('admin-only CSS served',adminCss.status===200&&adminCss.headers.get('content-type')?.includes('text/css')&&adminCss.headers.get('cache-control')?.includes('max-age=300'));
const brandAsset=await get('/dcwx-brand.svg?v=2');check('selected white DCWX brain served as local SVG',brandAsset.status===200&&brandAsset.headers.get('content-type')?.includes('image/svg+xml')&&brandAsset.body.includes('viewBox="14 8 544 179"')&&brandAsset.body.includes('path fill="#ffffff"')&&!brandAsset.body.includes('#fffaf2')&&!brandAsset.body.includes('<script'));
const poster=await get('/dcwx-brand-poster.svg?v=2');check('matching first-frame 3D poster is a local SVG',poster.status===200&&poster.headers.get('content-type')?.includes('image/svg+xml')&&poster.body.includes('viewBox="14 8 544 179"')&&poster.body.includes('data:image/png;base64,')&&!poster.body.includes('<script'));
const googleIcon=await get('/google-signin-g.png?v=1');check('official local Google gradient G asset served',googleIcon.status===200&&googleIcon.headers.get('content-type')?.includes('image/png'));
for(const file of ['style.css','admin.css','appearance.js','dcwx-brand.svg','dcwx-brand-poster.svg','crowd.js']){
 const alias=await get('/'+file),digest=createHash('sha256').update(alias.body).digest('hex').slice(0,24),path='/cb-static/'+file.replace(/\.(css|js|svg)$/,'-'+digest+'.$1'),immutable=await get(path);
 check('exact immutable bytes '+file,alias.status===200&&immutable.status===200&&immutable.body===alias.body&&immutable.headers.get('cache-control')?.includes('max-age=31536000')&&immutable.headers.get('cache-control')?.includes('immutable')&&!alias.headers.get('cache-control')?.includes('immutable'));
 if(['style.css','appearance.js','crowd.js'].includes(file))check('home references exact fingerprint '+file,home.body.includes(path));
}
check('explicit favicon avoids missing default request',home.body.includes('<link rel="icon" type="image/svg+xml" href="'));
const stale=await get('/cb-static/style-'+'0'.repeat(24)+'.css');
check('stale public hash redirects safely without immutable caching',stale.status===302&&stale.headers.get('location')==='/style.css?v=console-42'&&stale.headers.get('cache-control')?.includes('no-store'));
for(const path of ['/editor.js','/upload.js','/site-popup.js','/appearance.js','/profile-photo.js','/raster-variant.js?v=3','/crowd.js?v=12','/crowd-3d.js?v=7']){const r=await get(path);check('static '+path,r.status===200&&/javascript/.test(r.headers.get('content-type')||''));}
const controller=await get('/crowd.js?v=12'),fingerprint=controller.body.match(/\/cb-static\/crowd-3d-([a-f0-9]{24})\.js/);
check('crowd controller references content-addressed module',!!fingerprint);
const appearance=await get('/appearance.js?v=9');
check('brand and crowd reference one shared immutable Three.js module',appearance.status===200&&appearance.body.includes(fingerprint[0])&&appearance.body.includes('createRelayScene'));
const staleThree=await get('/cb-static/crowd-3d-'+'0'.repeat(24)+'.js');
check('stale shared Three.js asset redirects to compatible alias',staleThree.status===302&&staleThree.headers.get('location')==='/crowd-3d.js?v=9'&&staleThree.headers.get('cache-control')?.includes('no-store'));
const immutable=await get(fingerprint[0]),alias=await get('/crowd-3d.js?v=7');
check('immutable module is exact hashed copy with one-year caching',immutable.status===200&&immutable.body===alias.body&&createHash('sha256').update(immutable.body).digest('hex').slice(0,24)===fingerprint[1]&&immutable.headers.get('cache-control')?.includes('immutable')&&immutable.headers.get('cache-control')?.includes('max-age=31536000'));
check('shared 3D module exports selected relay scene',immutable.body.includes('createRelayScene'));
const login=await get('/login');check('login cookie',login.status===200&&login.headers.getSetCookie().some(s=>s.startsWith('cb_csrf=')&&/HttpOnly/i.test(s)&&/SameSite=Lax/i.test(s)&&(!remote||/; Secure/i.test(s))));check('login CSP',login.headers.get('content-security-policy')?.includes("frame-ancestors 'none'"));
check('login form is free of crowd script',!login.body.includes('/crowd.js')&&!hashed('crowd','js').test(login.body)&&!login.body.includes('data-crowd-side'));
check('unauthenticated admin denied',(await get('/admin')).status===403);
check('unauthenticated stats denied',(await get('/admin/stats')).status===403);
check('unauthenticated backup denied',(await get('/admin/backup')).status===403);
check('unauthenticated permissions denied',(await get('/admin/permissions')).status===403);
check('unauthenticated report management denied',(await get('/admin/reports')).status===403);
check('unauthenticated moderation policy denied',(await get('/admin/moderation')).status===403);
check('unauthenticated own reports denied',(await get('/account/reports')).status===403);
check('guest direct post report denied',(await get('/board/free/post/1/report')).status===403);
check('guest direct comment report denied',(await get('/board/free/post/1/comment/1/report')).status===403);
check('unknown route is 404',(await get('/qa-pages-unknown')).status===404);
for(const path of ['/_worker.js','/_worker.js.map','/_routes.json','/_headers','/wrangler.jsonc','/src/index.ts','/.dev.vars','/package.json']){const r=await get(path);check('private artifact not exposed '+path,r.status===404);}
if(remote)validateRemoteAuth({login,google:await get('/auth/google'),callback:await get('/auth/google/callback'),register:await get('/register'),reset:await get('/password-reset')},policy,check);
for(const path of ['/vendor/tinymce-8.11.1/tinymce.min.js','/vendor/tinymce-8.11.1/langs/ko-KR.js','/vendor/tinymce-8.11.1/skins/ui/oxide/skin.min.css','/vendor/tinymce-8.11.1/skins/ui/oxide-dark/skin.min.css','/vendor/tinymce-8.11.1/skins/content/dark/content.min.css','/vendor/tinymce-8.11.1/SOURCE.txt']){const r=await get(path);const privateEditor=process.argv.includes('--private-editor');check((privateEditor?'private editor denied ':'public editor asset ')+path,privateEditor?r.status===404&&r.headers.get('cache-control')?.includes('no-store'):r.status===200&&r.body.length>10);}
for(const path of ['/open-source','/LICENSE.txt','/THIRD-PARTY.txt']){const r=await get(path);check('public license '+path,r.status===200&&r.body.length>100);}
console.log('Pages smoke '+count+' passed');
