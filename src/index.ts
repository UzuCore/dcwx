import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { escapeHtml as e, randomToken, digest, hashPassword, verifyPassword, validPassword, validUsername, validSlug, validEmail, canAccess, sameOrigin, escapeLike, intRange, equal } from './security';
import { layout, csrfField, form, input, area, select, checkOption, radioOptions, settingsSection, settingsNav, button, link, table, fmtDate, type Viewer, type Board } from './views';
import { MAX_FILE_BYTES, OP_LIMITS, safeFileName, disposition, reserveOperation, quota, attachmentList, attachmentListSql, type AttachmentListRow, reserveAttachment, activateAttachment, putAttachmentStream, deleteAttachment, storageLimitMessage, utcKeys, type Attachment } from './storage';
import { maintain } from './maintenance';
import { boardOptions, defaultBoardOptions, optionKeys, newSecret, profileBio } from './community';
import { TRASH_SECONDS, signedPoints, pointMessage, writeFailure } from './operations';
import { mailBox, mailCondition, messageFailure, type MailBox } from './communications';
import { RECOVERY_SECONDS, challengeMode, challengeMarkup, verifyChallenge, mailReady, issueEmailChallenge, confirmEmailChallenge, memberState, type ChallengeConfig, type ChallengeAction, type MailConfig } from './identity';
import { editorEnabled, editorField, editorImageScope, sanitizeRich, renderBody, MAX_TEXT_LENGTH, type ImageScope, type EditorImages } from './editor';
import {COMPOSE_TTL,composeId,composeFileIds,composeUploads,composePanel,composeMediaPath,removeComposeUpload,type ComposeUpload} from './compose-uploads';
import {privateEditorAsset} from './editor-assets';
import {downloadReadSql,readStoredFile,type DownloadRow} from './file-read';
import {DRAFT_TTL,draftId,draftRevision,draftPayload,draftListSql,draftLoadSql,draftInsertSql,draftUpdateSql,draftDeleteSql,draftPruneSql,draftTools} from './drafts';
import {rssBoardSql,rssPostsSql,renderRss,shareTools,type FeedPost} from './community-feed';
import {legacyFileEditSql} from './legacy-archive';
import {attachmentRows,attachmentTable} from './attachment-view';
import {tryRecoverLegacyMember} from './legacy-member-recovery';
import { MAX_IMAGE_BYTES, readRaster, rasterMime, postImagesSql, type PostImageRow, mediaPath } from './images';
import { accessGate, accessPrice, purchaseAccess, type AccessKind } from './access-points';
import { searchCursor, searchStart, searchNext, searchQuery, SEARCH_SPAN, SEARCH_TAKE, type SearchMode, type SearchRow } from './search';
import { auditAction, auditQuery, auditSelect, countSql, displayCount, type AuditRow } from './admin';
import { contentKind, kinds, kindLabels, contentInput, localDate, published, publishedPage, publishedPageLinks, publishedMenu, homePromotions, type ContentKind, type SiteContent, type MenuItem } from './site-content';
import {loadHomeSnapshot} from './home-page-data';
import { loadPageFrame, loadSearchFrame, asSettings, settingsSql, navSql, groupsSql, boardSql, sessionLookupSql, type NavBoard, type Setting } from './page-data';
import {postReadSql,detailQueries} from './post-read';
import {commentPaging,parseCommentPaging,commentPageLimitSql,commentPage,COMMENT_PAGE_MAX,COMMENT_UNPAGED_LIMIT} from './comment-paging';
import {pageAssets} from './page-assets';
import {guestAllowed,guestGate,guestName,guestPassword,guestCredentials,guestAuthorLabel,GUEST_AUTHOR,type GuestFields} from './guest-writing';
import {currentActivity,visitEvent, recordVisit, statsDays, loadStats, dashboardTrendStatements, dashboardTrendResult, dayStart, DASHBOARD_LIMIT, type OperationStatus} from './stats';
import {statsMarkup, backupMarkup} from './stats-views';
import {presenceEvent,presenceStamp,recordPresence,loadPresence,PRESENCE_INTERVAL} from './online-presence';
import {presenceMarkup,presenceNotice} from './presence-views';
import {contentPolicy,policyGuard,reportReason,reportState,reportTargetSql,targetArgs,reportContent,blockAuthor,reviewReport,reportListSql,literalTerm,moderationFailure,type ReportTarget,type ReportRow,type Policy} from './moderation';
import {reportLinks,reportForm,reportTable,reportLabels,policyMarkup} from './moderation-views';
import {bulkAction,selectedPosts,decodeSnapshot,previewBulk,bulkDestinations,executeBulk,bulkFailure,permissionLevel,signBulkReview,validBulkReview,type PermissionBoard} from './admin-bulk';
import {bulkLabels,bulkCheckbox,bulkControls,boardBulkControls,bulkDestinationForm,bulkReview,permissionMarkup} from './admin-bulk-views';
import {commentCount,recommendationCount,pinMark,mobilePin,postBottom,boardViewCount} from './post-list-markup';
import {activitySeries,trendChart,storageGauge,operationMeter} from './admin-charts';
import {uiIcon} from './ui-icons';
import {ENGINE_VERSION} from './version';
import {mountServiceRoutes} from './service-routes';
import {mountMemberExtraRoutes} from './member-extra-routes';
import {mountGroupAccessRoutes} from './group-access-routes';
import {mountStaffItemRoutes} from './staff-item-routes';
import {mountBoardPresentationRoutes} from './board-presentation-routes';
import {mountMailRoutes} from './mail-routes';
import {effectiveMail,type MailEntry} from './mail-config';
import {mountAnnouncementRoutes} from './mail-announcement-routes';
import {mountSocialRoutes,socialLoginLinks} from './social-routes';
import type {SocialConfig} from './social-login';
import {registrationPolicy,registrationFields,signupChoice,signupSql,verifiedSignupSql} from './registration-policy';
import {signupBrowserHash,signupEmailState,issueSignupEmail,verifySignupEmail} from './signup-email';
import {mailbox} from './mail';
import {approvedTerm,popularSql,recordAndReadPopular,searchDay,previousSearch,popularMarkup,type PopularTerm} from './popular-search';
import {photoMarkup,avatarMarkup,anonymousAvatar,authorPhotoKindSql} from './profile-photo';
import {groupGate,publicGroup,sameGroupPolicy} from './group-access';
import {decodeThumbnail,thumbnailReadSql,thumbnailPutSql,thumbnailPath,publicGalleryEnabled,THUMBNAIL_COUNT,THUMBNAIL_BYTES} from './thumbnails';
import {expiryDays,balanceSql,balanceMarkup,type PointBalance} from './point-expiry';
import {recordView,recordDownloadSql,viewEvent,latestCommentsSql,latestPostsSql,latestActivityPage,memberPostsSql,activityTable,type ActivityItem,memberCsv,type ExportMember,VIEW_CAP,publicViewBoard} from './activity-extras';
import {reportQueue,reportSummary,openReasonSql} from './report-insights';
import {REPORT_REASONS} from './moderation';
import {issuePasswordReset,completePasswordReset} from './password-reset';
import {commentVisible,commentSecret} from './comment-privacy';
import {extraValues,extraForm,extraMarkup,type PostExtras} from './post-extras';
import {homeConfig,validHomeConfig,HOME_KEYS,homeFeed,boardRecentFeed,boardOrder,DISCOVERY_WINDOW} from './discovery';
import {boardTotalQuery,initialBoardListQuery,boardPageSnapshotQuery,parseBoardCursor} from './board-list';
import {nicknameDays,nicknameAvailableAt,NICKNAME_MAX_DAYS,profileUpdateSql} from './nickname';
import {memberExtraFilters,pointFilters,pointPageTotals,operationBudgets,maintenanceHealth,type OperationRow} from './admin-insights';
import {archiveMediaGetSql,archiveBoardReadSql,archivePostListQuery,archivePostTotalSql,archivePostReadSql,archivePublicMediaSql,archivePublicImageSql,archivePublicPresentationSql,archivePublicBodyImageSql,archiveAdminBodyImageSql,archiveFilesOnly,renderArchivePresentation,archiveSourceBoardSql,archiveSourcePostSql,type ArchiveListMode,type ArchiveMediaRow,type PublishedArchiveBoard,type PublishedArchivePost} from './legacy-archive';
import {liveArchivePresentationSql,liveArchiveSourceSql,liveArchiveMediaSql,liveArchiveBodyImageSql,liveArchiveInlineSql,liveArchiveSourceBoardSql,liveArchiveSourcePostSql,liveArchiveAdminMediaSql,liveMovedPostSql} from './legacy-archive';
import {legacySourceLocation,type LegacySourceBody} from './legacy-presentation';

export type Bindings=ChallengeConfig & MailConfig & SocialConfig & {DB:D1Database;ASSETS:Fetcher;FILES:R2Bucket;DEVELOPMENT_PREVIEW?:string;EDITOR_GPL?:string;EDITOR_PRIVATE?:string;PAGES_ASSET_MAP?:string};
export type Vars={viewer:Viewer|null;csrf:string;fields:Record<string,string>;settingsPromise:Promise<Record<string,string>>;navPromise:Promise<NavBoard[]>;mailPromise:Promise<MailEntry>};
export type C=Context<{Bindings:Bindings;Variables:Vars}>;
type User=Viewer & {email:string;password_hash:string;created_at:number;point_balance:number;withdrawn_at:number|null;recovery_blocked:number;email_verified_at:number|null};
type Group={id:number;name:string;sort_order:number};
type Post=PostExtras & GuestFields & {legacy_original?:number;legacy_live?:number;id:number;board_id:number;author_id:number;title:string;body:string;body_html:string|null;category:string;pinned:number;deleted:number;created_at:number;updated_at:number;display_name:string;comment_count?:number;secret:number;good_count:number;bad_count:number;profile_public:number;photo_kind?:number;view_count:number;parent_post_id:number|null;trashed_at:number|null;read_unlocked:number;download_unlocked:number;read_cost:number;download_cost:number;gallery_preview_json?:string|null};
type Comment=GuestFields & {legacy_original?:number;legacy_live?:number;id:number;author_id:number;body:string;secret:number;created_at:number;display_name:string;profile_public:number;photo_kind?:number;parent_id:number|null;edited_at:number};
const app=new Hono<{Bindings:Bindings;Variables:Vars}>();
const now=()=>Math.floor(Date.now()/1000);
const SESSION_TTL=60*60*24*7;
const levels:[number,string][]=Array.from({length:11},(_,i)=>[i,i===0?'비회원':i===10?'최고관리자':i+'등급']);
const skins:[string,string][]=[['list','기본 목록'],['gallery','갤러리(텍스트 카드)'],['downloads','자료실(기본 목록)'],['qna','질문답변(기본 목록)']];
const stmt=(c:C,sql:string,...args:unknown[])=>c.env.DB.prepare(sql).bind(...args);
async function all<T>(c:C,sql:string,...args:unknown[]){return (await stmt(c,sql,...args).all<T>()).results;}
async function one<T>(c:C,sql:string,...args:unknown[]){return stmt(c,sql,...args).first<T>();}
const run=(c:C,sql:string,...args:unknown[])=>stmt(c,sql,...args).run();
// Read related rows from a single D1 transport. Disabled features contribute
// no statements; every enabled query keeps its existing authorization gates.
async function readBundle<T extends readonly unknown[]>(c:C,slots:{[K in keyof T]:D1PreparedStatement|null}):Promise<{[K in keyof T]:T[K][]}>{
 const active=slots.filter((s):s is D1PreparedStatement=>s!==null);
 const results=active.length?await c.env.DB.batch(active):[];
 let i=0;
 return slots.map(s=>s?results[i++].results:[]) as {[K in keyof T]:T[K][]};
}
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
function settings(c:C){let p=c.get('settingsPromise');if(!p){p=all<Setting>(c,settingsSql).then(asSettings);c.set('settingsPromise',p);}return p;}
function visibleBoards(c:C){let p=c.get('navPromise');if(!p){p=all<NavBoard>(c,navSql,level(c),isAdmin(c)?1:0,viewer(c)?.id??0);c.set('navPromise',p);}return p;}
function rememberFrame(c:C,f:{settings:Record<string,string>;boards:NavBoard[]}){
 c.set('settingsPromise',Promise.resolve(f.settings));c.set('navPromise',Promise.resolve(f.boards));
}
async function pageFrame(c:C,home=false,slug?:string){
 if(!c.get('settingsPromise')&&!c.get('navPromise')){
  const f=await loadPageFrame(c.env.DB,level(c),isAdmin(c),home,slug,viewer(c)?.id??0);
  rememberFrame(c,f);return f;
 }
 const [s,boards,groups,board]=await Promise.all([settings(c),visibleBoards(c),home?all<Group>(c,groupsSql,isAdmin(c)?1:0,viewer(c)?.id??0,level(c)):Promise.resolve([]),slug===undefined?Promise.resolve(null):findBoard(c,slug)]);
 return {settings:s,boards,groups,board};
}
async function page(c:C,title:string,body:string,status:200|400|403|404|409|429|500=200,admin=false,homeMenus?:MenuItem[]){
 const {settings:s,boards}=admin?{settings:await settings(c),boards:[]}:await pageFrame(c);
 c.header('Cache-Control','private, no-store');
 const menus=!admin&&s.site_content_enabled==='1'?(homeMenus??await publishedMenu(c.env.DB,level(c),now())):[];
 if(!admin&&s.visit_stats_enabled==='1'){
  const event=visitEvent(c.req.method,c.req.path,status,now(),getCookie(c,'cb_visit_bucket')||'',(c.req.header('Sec-Purpose')||'')+' '+(c.req.header('Purpose')||''),!!viewer(c));
  if(event){cookie(c,'cb_visit_bucket',String(event.bucket),172800);c.executionCtx.waitUntil(recordVisit(c.env.DB,event,c.req.header('User-Agent')||'').catch(()=>console.warn('CloudBoard visit aggregation failed')));}
 }
 if(s.visit_stats_enabled==='1'){
  const event=presenceEvent(c.req.method,c.req.path,status,(c.req.header('Sec-Purpose')||'')+' '+(c.req.header('Purpose')||''),c.req.header('CF-Connecting-IP')||'',viewer(c)?.id??null,now());
  if(event){
   const stamp=await presenceStamp(event,getCookie(c,'cb_presence')||'');
   if(stamp){cookie(c,'cb_presence',stamp,PRESENCE_INTERVAL);c.executionCtx.waitUntil(recordPresence(c.env.DB,event).catch(()=>console.warn('CloudBoard online presence failed')));}
  }
 }
 return c.html(layout(title,body,viewer(c),token(c),s.site_name||'CloudBoard',boards,admin,c.req.path,c.req.query('trash')==='1',menus,pageAssets(c.env.PAGES_ASSET_MAP),s.visit_stats_enabled==='1'),status);
}
const error=(c:C,msg:string,status:400|403|404|409|429|500=400)=>page(c,'안내','<p class="error">'+e(msg)+'</p>'+link('/','홈으로','btn secondary'),status);
const audit=(c:C,action:string,target:string)=>run(c,'INSERT INTO audit_log(actor_id,action,target) VALUES (?,?,?)',viewer(c)!.id,action,target);
async function rate(c:C,key:string,max:number,seconds=900){
 const bucket=Math.floor(now()/seconds), k=await digest(key), expiry=(bucket+1)*seconds;
 const r=await one<{hits:number}>(c,'INSERT INTO rate_limits(key,window,hits,expires_at) VALUES (?,?,1,?) ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN window=excluded.window THEN hits+1 ELSE 1 END,window=excluded.window,expires_at=excluded.expires_at WHERE rate_limits.window<excluded.window OR (rate_limits.window=excluded.window AND rate_limits.hits<?) RETURNING hits',k,bucket,expiry,max);
 return (r?.hits??max+1)<=max;
}
const ip=(c:C)=>c.req.header('CF-Connecting-IP')||'local';
const FAKE_PASSWORD='pbkdf2-sha256$100000$00000000000000000000000000000000$'+'0'.repeat(64);
const challenge=(c:C,action:ChallengeAction)=>verifyChallenge(c.env,c.env.DB,field(c,'cf-turnstile-response'),action,new URL(c.req.url).hostname,c.req.header('CF-Connecting-IP'));
async function startSession(c:C,uid:number,passwordHash:string,admin=false){
 const t=randomToken(),ttl=admin?43200:SESSION_TTL;
 const created=await one<{token_hash:string}>(c,'INSERT INTO sessions(token_hash,user_id,expires_at) SELECT ?,id,? FROM users WHERE id=? AND password_hash=? AND active=1 RETURNING token_hash',await digest(t),now()+ttl,uid,passwordHash);
 if(!created)return false;
 if(!admin)await tryRecoverLegacyMember(c.env,uid);
 cookie(c,'cb_session',t,ttl);cookie(c,'cb_csrf',randomToken(),SESSION_TTL);return true;
}
async function findBoard(c:C,slug:string){return one<Board>(c,boardSql,slug,isAdmin(c)?1:0,isAdmin(c)?1:0,viewer(c)?.id??0);}
async function findPost(c:C,b:Board,id:number,allowLocked=false){
 return one<Post>(c,postReadSql('id',allowLocked),viewer(c)?.id??0,isAdmin(c)?1:0,id,b.id,level(c),level(c));
}
function purchaseForm(c:C,url:string,kind:AccessKind,price:number){
 const label=kind==='read'?'게시글 열람':'첨부파일 이용';
 return '<p class="notice">'+e(label)+' 포인트 '+e(price)+' P · 회원별 게시글당 한 번만 차감됩니다.</p>'+(viewer(c)?form(url+'/access/'+kind,token(c),'<input type="hidden" name="price" value="'+price+'">'+button(label+' 승인 ('+price+' P)')):link('/login','로그인 후 이용','btn secondary'));
}
function archiveAuthor(name:string){return '<span class="author-with-avatar">'+anonymousAvatar()+e(name)+'</span>';}
function authorLink(x:{author_id:number;display_name:string;profile_public:number;photo_kind?:number}){const name=x.author_id===GUEST_AUTHOR?guestAuthorLabel(x.display_name):x.profile_public?link('/member/'+x.author_id,x.display_name):e(x.display_name);return '<span class="author-with-avatar">'+avatarMarkup(x.author_id,x.photo_kind??0)+name+'</span>';}
const canManage=(c:C,p:{author_id:number;legacy_original?:number;legacy_live?:number})=>(!p.legacy_original||!!p.legacy_live)&&!!viewer(c)&&(isAdmin(c)||viewer(c)!.id===p.author_id);

app.use('*',async(c,next)=>{
 c.header('X-Content-Type-Options','nosniff'); c.header('Referrer-Policy','same-origin');
 const challengePage=challengeMode(c.env)==='ready'&&(['/login','/register','/register/email','/register/verify','/account/recover','/password-reset','/auth/google','/auth/naver','/auth/kakao'].includes(c.req.path)||/^\/board\/[a-z0-9-]+\/(?:write|post\/\d+)$/.test(c.req.path));
 const richEditorPage=c.req.method==='GET'&&editorEnabled(c.env,true)&&(/^(?:\/board\/[a-z0-9-]+\/(?:write|post\/\d+\/(?:edit|guest\/edit))|\/admin\/site-content\/page(?:\/\d+)?)$/.test(c.req.path));
 const origin=challengePage?' https://challenges.cloudflare.com':'';
 // Chromium also checks form-action against the destination of a POST
 // redirect. Permit only the fixed OAuth authorization hosts, only on
 // the corresponding consent forms; all other forms remain same-origin.
 const oauthForms:Record<string,string>={'/login':' https://accounts.google.com https://nid.naver.com https://kauth.kakao.com','/admin/social/google/link':' https://accounts.google.com','/auth/google':' https://accounts.google.com','/auth/naver':' https://nid.naver.com','/auth/kakao':' https://kauth.kakao.com','/account/social':' https://accounts.google.com https://nid.naver.com https://kauth.kakao.com'};
 const oauthRedirect=c.req.method==='GET'?(Object.hasOwn(oauthForms,c.req.path)?oauthForms[c.req.path]:''):'';
 c.header('Content-Security-Policy',"default-src 'self'; script-src 'self'"+origin+"; style-src 'self'"+(richEditorPage?" 'unsafe-inline'":"")+"; img-src 'self' data:; frame-src "+(challengePage?("https://challenges.cloudflare.com"+(richEditorPage?" 'self'":"")):richEditorPage?"'self'":"'none'")+"; connect-src 'self'"+origin+"; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"+oauthRedirect);
 c.header('X-Frame-Options','DENY');
 c.header('Cache-Control','private, no-store'); if(secure(c))c.header('Strict-Transport-Security','max-age=31536000');
 if(c.env.DEVELOPMENT_PREVIEW==='1')c.header('X-Robots-Tag','noindex, nofollow');
 if(c.req.path==='/health'&&c.req.method==='GET'){return next();}
 let csrf=getCookie(c,'cb_csrf')||'';
 if(!/^[a-f0-9]{64}$/.test(csrf)){csrf=randomToken();cookie(c,'cb_csrf',csrf,SESSION_TTL);}
 c.set('csrf',csrf);
 let v:Viewer|null=null;const session=getCookie(c,'cb_session');
 if(session&&/^[a-f0-9]{64}$/.test(session)){
  const headerPhoto=!/^\/(?:media|thumbnail|profile-photo|legacy-author-photo|archive-image|compose-media|download)\//.test(c.req.path)&&!['image','script','style','font','video','audio'].includes(c.req.header('Sec-Fetch-Dest')||'');
  // Media/download requests need the same live session and user checks, but
  // never render an account avatar. Avoid the redundant photo-table lookup.
  v=await one<Viewer>(c,sessionLookupSql(headerPhoto),await digest(session),now());
 }
 c.set('viewer',v);
 if(c.req.method==='POST'){
  if(!sameOrigin(c.req.header('Origin'),c.req.url))return error(c,'잘못된 요청 출처입니다.',403);
  if(/^\/board\/[a-z][a-z0-9-]{1,39}\/(?:post\/\d+\/attachments|compose-uploads)$/.test(c.req.path)){
   if(!v||!equal(c.req.header('X-CB-CSRF')||'',csrf))return c.json({ok:false,message:'로그인 또는 보안 토큰을 확인하세요.'},403);
   return next();
  }
  const len=Number(c.req.header('Content-Length')||0);if(len>256000)return error(c,'요청 용량을 초과했습니다.');
  if(!c.req.header('Content-Type')?.startsWith('application/x-www-form-urlencoded'))return error(c,'지원하지 않는 요청 형식입니다.');
  const reader=c.req.raw.body?.getReader(); const decoder=new TextDecoder();let size=0,text='';
  if(reader){while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>256000){await reader.cancel();return error(c,'요청 용량을 초과했습니다.');}text+=decoder.decode(chunk.value,{stream:true});}text+=decoder.decode();}
  const fields=Object.fromEntries(new URLSearchParams(text));c.set('fields',fields);
  if(!equal(fields.csrf||'',csrf))return error(c,'요청 보안 토큰이 만료되었습니다. 다시 시도하세요.',403);
 }
 await next();
});
app.get('/health',c=>c.json({ok:true,engine:'CloudBoard',version:ENGINE_VERSION}));
// In personal-use deployments vendor assets pass through the same session checks as admin pages.
app.get('/vendor/tinymce-8.11.1/*',async c=>{
 const path=new URL(c.req.url).pathname;
 if(c.env.EDITOR_PRIVATE!=='1'||!isAdmin(c)||!editorEnabled(c.env,true)||!privateEditorAsset(path))return c.text('Not found',404);
 const asset=await c.env.ASSETS.fetch(new URL(path,c.req.url).toString());
 if(asset.status!==200)return c.text('Not found',404);
 const headers=new Headers(asset.headers);headers.delete('set-cookie');headers.set('Cache-Control','private, no-store');headers.set('Vary','Cookie');headers.set('Cross-Origin-Resource-Policy','same-origin');headers.set('X-Content-Type-Options','nosniff');headers.set('X-Robots-Tag','noindex, nofollow');
 return new Response(asset.body,{status:200,headers});
});
app.get('/robots.txt',c=>c.text(c.env.DEVELOPMENT_PREVIEW==='1'?'User-agent: *\nDisallow: /\n':'User-agent: *\nDisallow: /admin\nDisallow: /account\n'));
async function rss(c:C,slug?:string){
 const b=slug?await one<{id:number;name:string;slug:string}>(c,rssBoardSql,slug):null;
 if(slug&&!b)return c.text('Not found',404);
 const rows=await all<FeedPost>(c,rssPostsSql(!!b),...(b?[b.id]:[]));
 const title=b?.name||(await settings(c)).site_name||'CloudBoard';
 return c.body(renderRss(new URL(c.req.url).origin,title,b?'/board/'+b.slug:'/',rows),200,{'Content-Type':'application/rss+xml; charset=UTF-8','Cache-Control':'private, no-store'});
}
app.get('/rss',c=>rss(c));
app.get('/board/:slug/rss',c=>rss(c,c.req.param('slug')));
app.get('/',async c=>{
 const {frame,banners,popups,menus,rows,boardRows}=await loadHomeSnapshot(c.env.DB,level(c),isAdmin(c),viewer(c)?.id??0,now());
 rememberFrame(c,frame);
 const config=homeConfig(frame.settings);
 const feed=homeFeed(config,rows),recent=boardRecentFeed(boardRows);
 return page(c,'커뮤니티',homePromotions(banners,popups)+(config.home_layout==='boards-first'?recent+feed:feed+recent),200,false,menus);
});
app.get('/faq',async c=>{
 if((await settings(c)).site_content_enabled!=='1')return error(c,'페이지가 없습니다.',404);
 const n=intRange(c.req.query('page')||'1',1,5,1),rows=await published(c.env.DB,'faq',level(c),now(),21,(n-1)*20);
 return page(c,'자주 묻는 질문',(rows.length?'<div class="faq-list">'+rows.slice(0,20).map(x=>'<details><summary>'+e(x.title)+'</summary><div class="post-body">'+e(x.body)+'</div></details>').join('')+'</div>':'<p class="muted">등록된 질문이 없습니다.</p>')+'<div class="pagination">'+(n>1?link('/faq?page='+(n-1),'이전'):'')+(rows.length>20?link('/faq?page='+(n+1),'다음'):'')+'</div>');
});
app.get('/content',async c=>{
 if((await settings(c)).site_content_enabled!=='1')return error(c,'페이지가 없습니다.',404);
 const rows=await publishedPageLinks(c.env.DB,level(c),now());
 return page(c,'사이트 안내',table(['제목'],rows.map(x=>[link('/content/'+x.slug,x.title)])));
});
app.get('/content/:slug',async c=>{
 if((await settings(c)).site_content_enabled!=='1'||!validSlug(c.req.param('slug')))return error(c,'페이지가 없습니다.',404);
 const row=await publishedPage(c.env.DB,c.req.param('slug'),level(c),now());
 return row?page(c,row.title,'<div class="post-body'+(row.body_html?' rich-body':'')+'">'+renderBody(row)+'</div>'):error(c,'페이지가 없습니다.',404);
});
app.get('/login',async c=>page(c,'로그인',form('/login',token(c),input('아이디 또는 이메일','account','','text','required autocomplete="username" maxlength="254"')+input('비밀번호','password','','password','required autocomplete="current-password" maxlength="128"')+challengeMarkup(c.env,'login')+button('로그인'))+'<div class="auth-links">'+link('/register','회원가입')+link('/password-reset','비밀번호 찾기')+link('/account/recover','탈퇴 계정 복구')+'</div>'+await socialLoginLinks(c)));
app.get('/password-reset',async c=>{
 if((await settings(c)).password_reset_enabled!=='1'||!mailReady(await effectiveMail(c)))return error(c,'비밀번호 찾기가 현재 비활성화되어 있습니다.',403);
 return page(c,'비밀번호 찾기',form('/password-reset/request',token(c),input('인증한 이메일','email','','email','required maxlength="254" autocomplete="email"')+challengeMarkup(c.env,'password-reset')+button('재설정 코드 요청'))+'<p class="muted">이메일 인증을 완료한 일반 회원만 이용 가능합니다. 관리자 계정과 탈퇴·차단 계정은 제외합니다.</p><h2>코드로 변경</h2>'+form('/password-reset/confirm',token(c),input('이메일 재설정 코드','code','','text','required minlength="64" maxlength="64" autocomplete="one-time-code"')+input('새 비밀번호','password','','password','required minlength="8" maxlength="128" autocomplete="new-password"')+input('비밀번호 확인','confirm','','password','required minlength="8" maxlength="128" autocomplete="new-password"')+button('비밀번호 변경')));
});
app.post('/password-reset/request',async c=>{
 if((await settings(c)).password_reset_enabled!=='1'||!mailReady(await effectiveMail(c)))return error(c,'비밀번호 찾기가 현재 비활성화되어 있습니다.',403);
 const email=field(c,'email').trim().toLowerCase();
 if(!validEmail(email))return error(c,'이메일 형식을 확인하세요.');
 if(!await rate(c,'reset-ip:'+ip(c),10,3600)||!await rate(c,'reset-email:'+email,3,3600)||!await rate(c,'reset-site',50,86400))return error(c,'요청이 너무 많습니다.',429);
 if(!await challenge(c,'password-reset'))return error(c,'보안 인증에 실패했습니다.',403);
 try{await issuePasswordReset(await effectiveMail(c),c.env.DB,email);}catch{console.warn('CloudBoard password reset request unavailable');}
 return page(c,'재설정 코드 요청','<p>해당 이메일이 재설정 조건을 충족하는 경우 코드를 발송합니다. 이메일을 확인하세요.</p>'+link('/password-reset','코드 입력','btn secondary'));
});
app.post('/password-reset/confirm',async c=>{
 if((await settings(c)).password_reset_enabled!=='1'||!mailReady(await effectiveMail(c)))return error(c,'비밀번호 찾기가 현재 비활성화되어 있습니다.',403);
 if(!await rate(c,'reset-confirm:'+ip(c),10,3600))return error(c,'요청이 너무 많습니다.',429);
 const code=field(c,'code').trim(),password=field(c,'password');
 if(!validPassword(password)||password!==field(c,'confirm')||!await completePasswordReset(c.env.DB,code,password))return error(c,'코드 또는 비밀번호를 확인하세요.',403);
 return redir(c,'/login');
});
app.post('/login',async c=>{
 const account=cut(field(c,'account'),254).toLowerCase(),password=field(c,'password');
 if(!account||password.length>128||!password)return error(c,'로그인 정보를 확인하세요.');
 if(!(await rate(c,'login:ip:'+ip(c),30))||!(await rate(c,'login:account:'+account,8)))return error(c,'로그인 요청이 너무 많습니다.',429);
 if(!await challenge(c,'login'))return error(c,'보안 인증에 실패했습니다.',403);
 const u=await one<User>(c,'SELECT * FROM users WHERE username=? OR email=?',account,account);
 // Uniform PBKDF2 work even when the account is absent.
 const good=await verifyPassword(password,u?.password_hash||FAKE_PASSWORD);
 // Credential comparison is shared with the recovery flow.
 if(!u||!u.active||!good)return error(c,'로그인 정보를 확인하세요.',403);
 const old=getCookie(c,'cb_session');if(old)await run(c,'DELETE FROM sessions WHERE token_hash=?',await digest(old));
 if(!await startSession(c,u.id,u.password_hash,u.role==='admin'))return error(c,'로그인 정보를 다시 확인하세요.',403);return redir(c,u.role==='admin'?'/admin':'/');
});
async function signupPage(c:C,message='',status:200|400|403|409|429=200){
 const s=await settings(c);if(s.registration!=='1')return error(c,'회원가입이 중지되었습니다.',403);
 const required=(s.signup_email_required??'0')!=='0',state=required?await signupEmailState(c.env.DB,token(c)):null;
 const notice=message?'<p class="notice" role="status">'+e(message)+'</p>':'';
 const step=(n:number)=>'<div class="signup-steps" aria-label="회원가입 단계">'+(n===1?'<strong aria-current="step">1. 이메일 인증</strong>':'<span>1. 이메일 인증 완료</span>')+'<span aria-hidden="true">›</span>'+(n===2?'<strong aria-current="step">2. 회원정보 입력</strong>':'<span>2. 회원정보 입력</span>')+'</div>';
 if(required&&!state?.verified_at){
  const pending=!!state?.sent&&state.attempts<5;
  const verify=pending?'<p>인증번호를 보낸 이메일: <strong>'+e(state.email)+'</strong></p>'+form('/register/verify',token(c),input('6자리 인증번호','code','','text','required inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" autocomplete="one-time-code"')+button('인증 확인'))+'<p class="muted">15분 이내에 입력해 주세요. 남은 입력 횟수: '+(5-state.attempts)+'회</p>':'';
  const send=mailReady(await effectiveMail(c))?form('/register/email',token(c),input('이메일','email',state?.email||'','email','required maxlength="254" autocomplete="email"')+challengeMarkup(c.env,'register')+button(pending?'인증번호 다시 발송':'인증번호 발송')):'<p class="notice">현재 이메일 발송 서비스를 이용할 수 없습니다. 잠시 후 다시 시도해 주세요.</p>';
  return page(c,'회원가입',notice+step(1)+verify+send+'<p class="muted">인증번호는 15분 동안 유효하며, 재발송은 1분 후 가능합니다. 인증 메일이 보이지 않으면 스팸함도 확인하세요.</p>',status);
 }
 const policy=await registrationPolicy(c.env.DB,s.registration_policy_id);
 const email=required&&state?.verified_at?input('이메일 (인증 완료)','email',state.email,'email','required readonly autocomplete="email"'):input('이메일','email','','email','required maxlength="254" autocomplete="email"');
 return page(c,'회원가입',notice+(required?step(2):'')+form('/register',token(c),input('아이디 (영문·숫자·밑줄 3~24자)','username','','text','required maxlength="24" autocomplete="username"')+input('닉네임','display_name','','text','required maxlength="40"')+email+input('비밀번호 (8자 이상)','password','','password','required minlength="8" maxlength="128" autocomplete="new-password"')+input('비밀번호 확인','confirm','','password','required minlength="8" maxlength="128" autocomplete="new-password"')+registrationFields(policy)+challengeMarkup(c.env,'register')+button('가입'))+(required?form('/register/restart',token(c),'<button class="secondary" type="submit">다른 이메일로 인증</button>'):''),status);
}
app.get('/register',c=>signupPage(c));
app.post('/register/email',async c=>{
 const s=await settings(c);if(s.registration!=='1'||s.signup_email_required!=='1'||!mailReady(await effectiveMail(c)))return error(c,'가입 이메일 인증을 이용할 수 없습니다.',403);
 const email=field(c,'email').trim().toLowerCase();
 if(!mailbox(email))return signupPage(c,'올바른 이메일 주소를 입력하세요.',400);
 if(!await rate(c,'signup-mail-ip:'+ip(c),10,3600)||!await rate(c,'signup-mail-browser:'+token(c),3,3600)||!await rate(c,'signup-mail-email:'+email,3,3600))return signupPage(c,'인증 요청이 너무 많습니다. 잠시 후 다시 시도하세요.',429);
 if(!await challenge(c,'register'))return signupPage(c,'보안 인증에 실패했습니다.',403);
 if(!await issueSignupEmail(await effectiveMail(c),c.env.DB,token(c),email))return signupPage(c,'인증번호를 발송하지 못했습니다. 이메일 주소를 확인하고 잠시 후 다시 시도하세요.',409);
 return redir(c,'/register');
});
app.post('/register/verify',async c=>{
 const s=await settings(c);if(s.registration!=='1'||s.signup_email_required!=='1')return error(c,'가입 이메일 인증을 이용할 수 없습니다.',403);
 if(!await rate(c,'signup-verify:'+ip(c),60,3600))return signupPage(c,'인증 요청이 너무 많습니다.',429);
 if(!await verifySignupEmail(c.env.DB,token(c),field(c,'code').trim()))return signupPage(c,'인증번호가 올바르지 않거나 만료되었습니다.',400);
 return redir(c,'/register');
});
app.post('/register/restart',async c=>{
 if((await settings(c)).signup_email_required!=='1')return redir(c,'/register');
 // Keep the same browser token so the hourly request rate cannot be reset.
 await run(c,'UPDATE signup_email_challenges SET verified_at=NULL,sent=0,attempts=5 WHERE browser_hash=? AND verified_at IS NOT NULL',await signupBrowserHash(token(c)));
 return redir(c,'/register');
});
app.post('/register',async c=>{
 const s=await settings(c);if(s.registration!=='1')return error(c,'회원가입이 중지되었습니다.',403);
 if(!(await rate(c,'register:'+ip(c),5,3600)))return error(c,'가입 요청이 너무 많습니다.',429);
 if(!await challenge(c,'register'))return error(c,'보안 인증에 실패했습니다.',403);
 const username=field(c,'username').trim().toLowerCase(),email=field(c,'email').trim().toLowerCase(),name=cut(field(c,'display_name'),40),password=field(c,'password');
 if((username==='admin'||username==='root')||email==='admin@cloudboard.invalid'||!validUsername(username)||!validEmail(email)||!name||!validPassword(password)||password!==field(c,'confirm'))return error(c,'입력 정보를 확인하세요.');
 const required=(s.signup_email_required??'0')!=='0';
 if(required){
  const proof=await signupEmailState(c.env.DB,token(c));
  if(!proof?.verified_at||proof.email!==email)return signupPage(c,'먼저 등록할 이메일의 인증을 완료하세요.',403);
 }
 const policy=await registrationPolicy(c.env.DB,s.registration_policy_id),choice=signupChoice(policy,c.get('fields'),now());
 if(!choice)return error(c,'현재 가입 안내를 다시 확인하고 필요한 동의를 선택하세요.',409);
 const hash=await hashPassword(password);
 let u:{id:number}|null;
 const args=[name,hash,intRange(s.default_member_level,1,9,2),choice.id,choice.agreed,choice.public,s.registration_policy_id||'0'];
 try{u=required?await one<{id:number}>(c,verifiedSignupSql,username,...args,await signupBrowserHash(token(c)),email):await one<{id:number}>(c,signupSql,username,email,...args);}
 catch(err){if(String(err).includes('signup_policy_changed'))return error(c,'가입 정책이 변경되었습니다. 다시 시도하세요.',409);throw err;}
 if(!u)return error(c,'이미 사용 중인 아이디·이메일이거나 가입 설정이 변경되었습니다.',409);
 if(!await startSession(c,u.id,hash))return error(c,'가입은 완료되었습니다. 다시 로그인해주세요.',409);return redir(c,'/');
});
app.post('/logout',async c=>{const t=getCookie(c,'cb_session');if(t)await run(c,'DELETE FROM sessions WHERE token_hash=?',await digest(t));deleteCookie(c,'cb_session',{path:'/',secure:secure(c),sameSite:'Lax'});cookie(c,'cb_csrf',randomToken(),SESSION_TTL);return redir(c,'/');});

app.post('/board/:slug/post/:id/access/:kind',async c=>{
 const v=viewer(c),b=await findBoard(c,c.req.param('slug')),kind=c.req.param('kind');
 if(!v||!b||!['read','download'].includes(kind)||!allow(c,b.list_level)||!allow(c,b.read_level)||(kind==='download'&&!allow(c,b.download_level)))return error(c,'이용 권한이 없습니다.',403);
 const p=await findPost(c,b,idOf(c.req.param('id')),true);
 if(!p)return error(c,'게시글이 없습니다.',404);
 const url='/board/'+b.slug+'/post/'+p.id;
 if(kind==='download'&&!p.read_unlocked)return error(c,'먼저 게시글 열람을 승인하세요.',403);
 if(kind==='read'?p.read_unlocked:p.download_unlocked)return redir(c,url);
 if(kind==='download'&&!c.env.FILES)return error(c,'파일 저장소를 이용할 수 없습니다.',409);
 const price=accessPrice(field(c,'price'));
 if(!price||price!==(kind==='read'?p.read_cost:p.download_cost))return error(c,'포인트 정책이 변경되었습니다. 게시글에서 다시 확인하세요.',409);
 if(!await rate(c,'access:'+v.id,60,3600))return error(c,'이용 요청이 너무 많습니다.',429);
 try{
  const paid=await purchaseAccess(c.env.DB,kind as AccessKind,v.id,p.id,b.id,price);
  if(!paid){
   const current=await findPost(c,b,p.id,true);
   if(!current||(kind==='download'&&!current.read_unlocked)||!(kind==='read'?current.read_unlocked:current.download_unlocked))return error(c,'이용 조건이 변경되었습니다. 다시 확인하세요.',409);
  }
 }catch(err){const msg=String(err);if(msg.includes('point_insufficient'))return error(c,'포인트가 부족합니다.',409);const known=writeFailure(err);if(known)return error(c,known,409);throw err;}
 return redir(c,url);
});
app.get('/search',async c=>{
 const q=cut(c.req.query('q')||'',80),board=cut(c.req.query('board')||'',40),mode=c.req.query('mode')||'all',raw=c.req.query('before')||'',category=cut(c.req.query('category')||'',50),period=c.req.query('period')||'all';
 const since=period==='all'?0:dayStart(Math.floor((now()+32400)/86400)-Number(period)+1);
 if(!['all','title','body','author'].includes(mode)||!['all','7','30'].includes(period)||(board&&!validSlug(board))||(raw&&!searchCursor(raw)))return error(c,'검색 조건을 확인하세요.');
 const actor={uid:viewer(c)?.id??0,admin:isAdmin(c),level:level(c)},hasQuery=Array.from(q).length>=2;
 const query=hasQuery?searchQuery(actor,q,mode as SearchMode,raw?searchCursor(raw)!:null,board,{category,since}):null;
 const frame=await loadSearchFrame(c.env.DB,actor.level,actor.admin,actor.uid,hasQuery&&!raw,query?[stmt(c,query.sql,...query.args)]:[]);
 c.set('settingsPromise',Promise.resolve(frame.settings));c.set('navPromise',Promise.resolve(frame.boards));
 const boards=frame.searchBoards;
 const searchForm='<form method="get" action="/search"><div class="form-grid">'+input('검색어','q',q,'search','required minlength="2" maxlength="80"')+radioOptions('검색 범위','mode',[['all','제목 + 본문'],['title','제목'],['body','본문'],['author','작성자 닉네임']],mode)+select('게시판','board',[['','전체'],...boards.map(b=>[b.slug,b.name] as [string,string])],board)+radioOptions('기간 (한국 시간)','period',[['all','전체'],['7','최근 7일'],['30','최근 30일']],period)+'</div>'+button('검색')+'</form>';
 const popularEnabled=(await settings(c)).popular_search_enabled==='1',day=searchDay(now());
 let popularRows:PopularTerm[]|undefined;
 const popular=async()=>popularEnabled?popularMarkup(popularRows??await all<PopularTerm>(c,popularSql,day-6,day)):'';
 const note='<p class="muted">최신 글부터 검색합니다. 한 번에 최대 '+SEARCH_SPAN+'개의 글 번호 범위를 확인하며, 다음 구간을 선택하면 이전 글을 계속 검색합니다. 열람할 수 없는 본문은 검색하지 않습니다.</p>';
 if(!hasQuery)return page(c,'통합 검색',searchForm+note+await popular()+'<p>검색어를 두 글자 이상 입력하세요.</p>');
 const before=raw?searchCursor(raw)!:searchStart(frame.maxId);
 const entries=frame.extra[0].results as SearchRow[];
 const next=searchNext(before,entries),rows=entries.slice(0,SEARCH_TAKE);
 if(popularEnabled&&!raw&&!board&&!category&&period==='all'&&mode==='all'&&c.req.method==='GET'&&!/prefetch|prerender/i.test((c.req.header('Sec-Purpose')||'')+' '+(c.req.header('Purpose')||''))){
  const term=approvedTerm(q),ts=now();
  if(term){try{const recorded=await recordAndReadPopular(c.env.DB,term,previousSearch(getCookie(c,'cb_popular_search')||'',ts),ts,day);popularRows=recorded.rows;if(recorded.hit)cookie(c,'cb_popular_search',recorded.hit.term_id+'.'+Math.floor(ts/300),300);}catch{console.warn('CloudBoard search aggregation failed');}}
 }
 const url=(cursor?:number)=>'/search?'+new URLSearchParams({q,mode,board,category,period,...(cursor?{before:String(cursor)}:{})});
 const results=table(['게시판','제목','작성자','날짜'],rows.map(x=>[e(x.board_name),(x.secret?'<span class="notice">비밀글</span> ':'')+link('/board/'+x.slug+'/post/'+x.id,x.title)+(x.readable?'':' <span class="muted">열람 제한</span>'),authorLink(x),fmtDate(x.created_at)]),'search');
 return page(c,'통합 검색',searchForm+note+await popular()+'<h2 class="result-heading">검색 결과 <small>'+rows.length+'개</small></h2>'+results+(!rows.length&&next?'<p class="muted">이 구간에는 일치하는 글이 없습니다. 이전 구간을 계속 검색할 수 있습니다.</p>':'')+'<div class="pagination">'+(raw?link(url(),'처음'):'')+(next?link(url(next),'다음 검색 구간'):'')+'</div>');
});
const archiveLevel=(c:C)=>Math.max(1,level(c));
const liveArchiveArgs=(c:C)=>[viewer(c)?.id??0,isAdmin(c)?1:0,level(c)] as const;
app.get('/bbs/board.php',async c=>{
 const old=legacySourceLocation('/bbs/board.php',new URL(c.req.url).searchParams);
 if(!old)return error(c,'이전 주소를 찾을 수 없습니다.',404);
 const target=old.id?(await one<{slug:string;id:number}>(c,liveArchiveSourcePostSql,...liveArchiveArgs(c),old.board,old.board+'-'+old.id)??await one<{slug:string;id:number}>(c,archiveSourcePostSql,archiveLevel(c),old.board,old.board+'-'+old.id)):(await one<{slug:string;id?:number}>(c,liveArchiveSourceBoardSql,...liveArchiveArgs(c),old.board)??await one<{slug:string;id?:number}>(c,archiveSourceBoardSql,archiveLevel(c),old.board));
 if(!target)return error(c,'이전 주소를 찾을 수 없습니다.',404);
 return c.redirect('/board/'+target.slug+(target.id?'/post/'+target.id:''),302);
});
const boardTotalMarkup=(total:number)=>'<p class="board-total muted">총 게시물 <strong>'+e(total.toLocaleString('ko-KR'))+'</strong>개</p>';
async function publishedArchiveList(c:C){
 const b=await one<PublishedArchiveBoard>(c,archiveBoardReadSql,archiveLevel(c),c.req.param('slug'));
 if(!b)return error(c,'게시판에 접근할 수 없습니다.',403);
 const q=cut(c.req.query('q')||'',80),n=intRange(c.req.query('page'),1,500,1),size=Math.max(10,Math.min(50,b.page_size));
 const mode=c.req.query('mode')||'all',sort=c.req.query('sort')||'latest';
 if(!['all','title','body','author'].includes(mode)||!['latest','comments'].includes(sort))return error(c,'검색 및 정렬 조건을 확인하세요.');
 const pattern='%'+escapeLike(q)+'%';
 const [rows,total]=await Promise.all([all<{id:number;title:string;pinned:number;created_at:number;comment_count:number;good_count:number;display_name:string}>(c,archivePostListQuery(mode as ArchiveListMode,sort as 'latest'|'comments'),archiveLevel(c),b.id,q,pattern,...(mode==='all'?[pattern]:[]),size+1,(n-1)*size),one<{total:number}>(c,archivePostTotalSql,archiveLevel(c),b.id)]);
 const url='/board/'+b.slug,qlink=(p:number)=>url+'?'+new URLSearchParams({page:String(p),q,mode,sort});
 const list=table(['추천','제목','작성자','날짜','조회수'],rows.slice(0,size).map(r=>[recommendationCount(r.good_count,!!r.pinned),mobilePin(!!r.pinned)+link(url+'/post/'+r.id,r.title)+commentCount(r.comment_count),archiveAuthor(r.display_name),fmtDate(r.created_at),boardViewCount(0,false)]),'board',rows.slice(0,size).map(r=>!!r.pinned));
 const sorting='<div class="board-list-bar"><nav class="board-sort" aria-label="게시글 정렬">'+[['latest','최신순'],['comments','댓글순']].map(([value,label])=>'<a href="'+e(url+'?'+new URLSearchParams({q,mode,sort:value}))+'"'+(sort===value?' class="btn active" aria-current="page"':' class="btn secondary"')+'>'+e(label)+'</a>').join('')+'</nav></div>';
 return page(c,b.name,boardTotalMarkup(total?.total??0)+'<p class="notice">이전 자료 · 읽기 전용</p>'+sorting+list+'<div class="pagination">'+(n>1?link(qlink(n-1),'이전'):'')+(rows.length>size?link(qlink(n+1),'다음'):'')+'</div><section class="board-search-panel" aria-label="게시판 검색"><form method="get" action="'+e(url)+'" class="board-search-form"><input type="hidden" name="sort" value="'+e(sort)+'"><div class="form-grid">'+input('검색어','q',q,'search','maxlength="80"')+radioOptions('검색 범위','mode',[['all','제목 + 본문'],['title','제목'],['body','본문'],['author','작성자']],mode)+'</div><div class="search-actions">'+link(url,'초기화','btn secondary')+button('검색')+'</div></form></section>');
}
async function publishedArchiveDetail(c:C){
 const p=await one<PublishedArchivePost>(c,archivePostReadSql,archiveLevel(c),c.req.param('slug'),idOf(c.req.param('id')));
 if(!p)return await one<PublishedArchiveBoard>(c,archiveBoardReadSql,archiveLevel(c),c.req.param('slug'))?error(c,'게시글이 없습니다.',404):error(c,'읽기 권한이 없습니다.',403);
 const url='/board/'+c.req.param('slug')+'/post/'+p.id,after=idOf(c.req.query('comments_after')),before=after?0:idOf(c.req.query('comments_before'));
 const [comments,media]=await Promise.all([
  all<{id:number;body:string;created_at:number;display_name:string;parent_id:number|null}>(c,'SELECT c.id,c.body,c.created_at,c.parent_id,u.display_name FROM comments c JOIN users u ON u.id=c.author_id WHERE c.post_id=? AND c.deleted=0 AND c.secret=0 AND NOT EXISTS(SELECT 1 FROM legacy_complete_records lr WHERE lr.kind=\'comment\' AND lr.target_id=c.id AND lr.original_secret=1)'+(after?' AND c.id>?':before?' AND c.id<?':'')+' ORDER BY c.id '+(before?'DESC':'ASC')+' LIMIT '+commentPageLimitSql,p.id,...(after||before?[after||before]:[])),
  all<ArchiveMediaRow>(c,archivePublicPresentationSql,archiveLevel(c),c.req.param('slug'),p.id)
 ]);
 const files=archiveFilesOnly(media);
 const rows=attachmentRows([],files,url,token(c),{download:!!p.download_allowed,manage:false,manageOriginal:false});
 const fileList=rows.length?'<section class="attachment-panel"><h2>첨부파일</h2>'+attachmentTable(rows)+'</section>':'';
 const {items:visibleComments,nav}=commentPage(comments,after,before,await settings(c),url);
 const list=visibleComments.map(r=>'<div id="comment-'+r.id+'" class="comment'+(r.parent_id?' reply':'')+'">'+(r.parent_id?'<p class="muted">답글 · 댓글 #'+e(r.parent_id)+'</p>':'')+'<strong>'+archiveAuthor(r.display_name)+'</strong> <span class="muted">'+fmtDate(r.created_at)+'</span><div class="comment-body">'+e(r.body)+'</div></div>').join('');
 return page(c,p.title,'<p class="notice">이전 자료 · 읽기 전용</p><div class="post-meta"><strong>'+archiveAuthor(p.display_name)+'</strong><span class="post-date">'+fmtDate(p.created_at)+'</span></div><div class="post-body'+(p.source_format!=='text'?' rich-body':'')+'">'+await renderArchivePresentation(p,media,p)+'</div>'+fileList+'<section class="post-discussion"><h2 id="comments">댓글 ('+p.comment_count+')</h2>'+list+nav+'</section>'+postBottom(c.req.param('slug')!,p.previous_id,p.next_id));
}
app.get('/board/:slug',async c=>{
 const slug=c.req.param('slug'),first=!c.req.query('cursor')&&!c.req.query('q')&&!c.req.query('category')&&(c.req.query('sort')||'latest')==='latest'&&['all','title','body'].includes(c.req.query('mode')||'all')&&intRange(c.req.query('page'),1,500,1)===1;
 const requestedOrder=boardOrder(c.req.query('sort')||'latest'),requestedMode=c.req.query('mode')||'all';
 const initial=first?initialBoardListQuery(slug,level(c),isAdmin(c),viewer(c)?.id??0):requestedOrder&&['all','title','body'].includes(requestedMode)?boardPageSnapshotQuery(slug,level(c),isAdmin(c),viewer(c)?.id??0,{order:requestedOrder,mode:requestedMode as 'all'|'title'|'body',q:cut(c.req.query('q')||'',80),category:cut(c.req.query('category')||'',50),page:c.req.query('page'),cursor:c.req.query('cursor')||''}):null;
 const totalQuery=boardTotalQuery(slug,level(c),isAdmin(c),viewer(c)?.id??0);
 const firstFrame=initial?await loadPageFrame(c.env.DB,level(c),isAdmin(c),false,slug,viewer(c)?.id??0,[stmt(c,initial.sql,...initial.args),stmt(c,totalQuery.sql,...totalQuery.args)]):null;
 if(firstFrame)rememberFrame(c,firstFrame);
 const {board:b}=firstFrame??await pageFrame(c,false,slug);if(!b)return publishedArchiveList(c);if(!allow(c,b.list_level))return error(c,'게시판에 접근할 수 없습니다.',403);
 const live=b.legacy_live===1;
 const order=boardOrder(c.req.query('sort')||'latest'),mode=c.req.query('mode')||'all';
 if(!order||!['all','title','body'].includes(mode))return error(c,'검색 및 정렬 조건을 확인하세요.');
 const cursorRaw=c.req.query('cursor')||'',cursor=parseBoardCursor(cursorRaw,live);
 if(cursorRaw&&(!cursor||order!=='latest'))return error(c,'페이지 이동 정보가 올바르지 않습니다.');
 const p=intRange(c.req.query('page'),1,order==='latest'?(cursor?1000000:500):Math.ceil(DISCOVERY_WINDOW/b.page_size),1),q=cut(c.req.query('q')||'',80),cat=cut(c.req.query('category')||'',50);
 const bodyAllowed=allow(c,b.read_level)&&(isAdmin(c)||b.read_cost===0||(await settings(c)).points_enabled!=='1');
 const showViews=bodyAllowed&&publicViewBoard(b,await settings(c));
 if(order==='views'&&!showViews)return error(c,'조회수 정렬을 사용할 수 없습니다.',403);
 if(order!=='latest'&&!bodyAllowed)return error(c,'이 게시판의 인기·댓글 정렬은 열람 권한이 있는 경우에만 이용할 수 있습니다.',403);
 // All valid normal-board list shapes were resolved in the frame snapshot.
 // Invalid inputs and read-only archive fallback have already returned.
 if(!firstFrame)throw new Error('Missing board snapshot');
 const posts=firstFrame.extra[0].results as Post[];
 const more=posts.length>b.page_size,rows=posts.slice(0,b.page_size);
 if(cursor?.previous)rows.reverse();
 const hasPrevious=rows.length>0&&(cursor?cursor.previous?more:true:p>1);
 const hasNext=rows.length>0&&(cursor?.previous?true:more);
 const url='/board/'+b.slug;
 const firstLink=url+'?'+new URLSearchParams({q,category:cat,sort:order,mode});
 const qlink=(n:number,direction:'n'|'p',x:Post)=>url+'?'+new URLSearchParams({page:String(Math.max(1,n)),q,category:cat,sort:order,mode,...(order==='latest'?{cursor:direction+'.'+x.pinned+'.'+(live?x.created_at+'.':'')+x.id}:{})});
 const title=(x:Post)=>(x.secret?'<span class="notice board-secret">비밀글</span> ':'')+link(url+'/post/'+x.id,x.title)+commentCount(x.comment_count);
 const views=(x:Post)=>boardViewCount(x.view_count,showViews&&!x.secret);
 const preview=(x:Post)=>{const img=x.gallery_preview_json?JSON.parse(x.gallery_preview_json) as {id:number;thumbnail:number}:null,href=url+'/post/'+x.id;return '<a class="gallery-cover" href="'+e(href)+'" aria-label="'+e(x.title)+'">'+(img?'<img class="gallery-preview" width="384" height="384" loading="lazy" decoding="async" src="'+e(img.thumbnail?thumbnailPath(x.id,img.id):mediaPath(x.id,img.id))+'" alt="">':'<span class="gallery-placeholder" aria-hidden="true">'+(x.secret?'비밀글':'이미지 없음')+'</span>')+'</a>';};
 const selectable=isAdmin(c)&&rows.length>0;
 const pick=(x:Post)=>selectable?'<span class="board-row-select">'+bulkCheckbox(x.id,true):'';
 const endPick=selectable?'</span>':'';
 const list=b.skin==='gallery'?(rows.length?'<div class="cards gallery-list">'+rows.map(x=>'<article class="card gallery-item">'+(selectable?'<span class="gallery-bulk-pick">'+bulkCheckbox(x.id,true)+'</span>':'')+preview(x)+'<div class="gallery-card-info">'+(x.pinned?pinMark():'')+'<strong>'+title(x)+'</strong><span class="gallery-meta muted">'+authorLink(x)+' · '+fmtDate(x.created_at)+'</span><span class="gallery-view-meta">'+views(x)+'</span></div></article>').join('')+'</div>':'<p class="empty">게시글이 없습니다.</p>'):table(['추천','제목','작성자','날짜','조회수'],rows.map(x=>[pick(x)+recommendationCount(x.good_count,!!x.pinned)+endPick,mobilePin(!!x.pinned)+(x.category?'<span class="muted">['+e(x.category)+']</span> ':'')+title(x),authorLink(x),fmtDate(x.created_at),views(x)]),'board',rows.map(x=>!!x.pinned));
 const categories=b.categories.split(',').map(s=>s.trim()).filter(Boolean);
 const search='<form method="get" action="'+e(url)+'" class="board-search-form"><input type="hidden" name="category" value="'+e(cat)+'"><input type="hidden" name="sort" value="'+e(order)+'"><div class="form-grid">'+input('검색','q',q,'search','maxlength="80"')+radioOptions('검색 범위','mode',[['all','제목 + 본문'],['title','제목'],['body','본문']],mode)+'</div><div class="search-actions">'+link(url,'초기화','btn secondary')+button('검색')+'</div></form>';
 const canWrite=(allow(c,b.read_level)&&allow(c,b.write_level)&&viewer(c))||(!viewer(c)&&guestAllowed(b,'write',(await settings(c)).points_enabled==='1')&&b.group_public===1);
 const tabs=categories.length?'<nav class="board-categories" aria-label="게시글 분류">'+[['','전체'],...categories.map(x=>[x,x])].map(([value,label])=>'<a href="'+e(url+'?'+new URLSearchParams({q,category:value,sort:order,mode}))+'"'+(cat===value?' class="btn active" aria-current="page"':' class="btn secondary"')+'>'+e(label)+'</a>').join('')+'</nav>':'';
 const sorts:[string,string][]=bodyAllowed?[['latest','최신순'],['popular','추천순'],['comments','댓글순'],...(showViews?[['views','조회순'] as [string,string]]:[])]:[['latest','최신순']];
 const sortLinks='<nav class="board-sort" aria-label="게시글 정렬">'+sorts.map(([value,label])=>'<a href="'+e(url+'?'+new URLSearchParams({q,category:cat,sort:value,mode}))+'"'+(order===value?' class="btn active" aria-current="page"':' class="btn secondary"')+'>'+e(label)+'</a>').join('')+'</nav>';
 return page(c,b.name,boardTotalMarkup((firstFrame.extra[1].results[0] as {total:number}|undefined)?.total??0)+tabs+'<div class="board-list-bar">'+sortLinks+'<div class="inline">'+(b.list_level===0&&b.read_level===0?link(url+'/rss','RSS','btn secondary'):'')+(canWrite?link(url+'/write','글쓰기','btn'):'')+'</div></div>'+(order==='latest'?'':'<p class="muted">최근 '+DISCOVERY_WINDOW+'개 게시 기록 내 정렬 · 공지 우선 · 새 활동에 따라 순위가 달라질 수 있습니다.</p>')+(selectable?boardBulkControls(list,token(c)):list)+'<div class="pagination">'+(p>1||cursor?link(firstLink,'처음'):'')+(hasPrevious?link(qlink(p-1,'p',rows[0]),'이전'):'')+'<strong aria-current="page">'+p+'</strong>'+(hasNext?link(qlink(p+1,'n',rows[rows.length-1]),'다음'):'')+'</div><section class="board-search-panel" aria-label="게시판 검색">'+search+'</section>');
});
function editor(b:Board,csrf:string,p?:Post,admin=false,rich=false,images?:EditorImages,privacyEditable=false,guest=false,guestExtra='',filesPanel=''){
 const cats=b.categories.split(',').map(s=>s.trim()).filter(Boolean);
 const action='/board/'+b.slug+(p?'/post/'+p.id+(guest?'/guest/edit':'/edit'):'/write');
 const category=(cats.length?select('분류','category',[['','미분류'],...cats.map(x=>[x,x] as [string,string])],p?.category||''):'');
 const visibility=(!guest&&!p?(b.secret_mode===1?radioOptions('공개 범위','secret',[[0,'전체 공개'],[1,'작성자·관리자만 보기']],0):b.secret_mode===2?'<p class="muted">이 게시판은 비밀글 전용입니다.</p>':''):(p&&privacyEditable?'<input type="hidden" name="privacy_previous" value="'+p.secret+'">'+radioOptions('공개 범위','secret',[[0,'일반글 (전체 공개)'],[1,b.secret_mode===0?'비밀글 유지':'비밀글 (작성자·관리자만 보기)']],p.secret)+(p.secret?'<p class="muted">일반글로 변경하면 게시글은 공개되고 기존 댓글은 비밀댓글로 유지됩니다. 첨부파일은 게시판의 다운로드 권한을 따릅니다.</p>':''):p?.secret?'<p class="muted">비밀글 · 공개 범위 유지</p>':''));
 const notice=(admin?checkOption('공지사항으로 등록','pinned',p?.pinned||0):'');
 const extras=extraForm(p??b,p);
 const options=category+visibility+notice+extras;
 const metadata=options?'<section class="compose-options" aria-label="게시글 옵션"><h2 class="compose-section-title">게시글 옵션</h2>'+options+'</section>':'';
 const content='<section class="compose-content" aria-label="게시글 내용">'+input('','title',p?.title||'','text','required maxlength="150" aria-label="제목" placeholder="제목을 입력하세요"')+editorField(p??(b.write_template?{body:b.write_template}:undefined),rich,images,false)+'</section>';
 return form(action,csrf,metadata+content+filesPanel+(guest?'<section class="compose-guest" aria-label="비회원 정보"><h2 class="compose-section-title">비회원 정보</h2>'+guestCredentials(p?.guest_name||'',!p)+guestExtra+'</section>':'')+'<div class="compose-actions">'+link('/board/'+b.slug+(p?'/post/'+p.id:''),'취소','btn secondary')+button('저장')+'</div>');
}
app.get('/board/:slug/write',async c=>{
 const b=await findBoard(c,c.req.param('slug')),v=viewer(c);if(!b)return error(c,'글쓰기 권한이 없습니다.',403);
 if(c.req.query('reply_to'))return error(c,'게시글 답글 작성 기능은 제공하지 않습니다.',403);
 if(!v){if(!guestAllowed(b,'write',(await settings(c)).points_enabled==='1')||!await one(c,'SELECT 1 FROM board_groups WHERE id=? AND members_only=0',b.group_id))return error(c,'글쓰기 권한이 없습니다.',403);return page(c,b.name+' 비회원 글쓰기',editor(b,token(c),undefined,false,editorEnabled(c.env),undefined,false,true,challengeMarkup(c.env,'guest-write')));}
 if(!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'글쓰기 권한이 없습니다.',403);
 const rich=editorEnabled(c.env,isAdmin(c)),id=randomToken().slice(0,32),canUpload=canComposeUpload(c,b)&&!!c.env.FILES,url='/board/'+b.slug+'/compose-uploads';
 const images:EditorImages|undefined=rich&&canUpload&&allow(c,b.download_level)?{postId:0,composeId:id,uploadUrl:url,items:[]}:undefined;
 const panel=canUpload?composePanel({url,composeId:id,count:b.upload_count,bytes:b.upload_bytes,images:allow(c,b.download_level),gallery:publicGalleryEnabled(b,(await settings(c)).points_enabled==='1')&&!!await one(c,'SELECT 1 FROM board_groups WHERE id=? AND members_only=0',b.group_id)}):'';
 const markup=editor(b,token(c),undefined,isAdmin(c),rich,images,false,false,'',panel);
 return page(c,b.name+' 글쓰기',markup.replace('<div class="compose-actions">',draftTools(b.slug,0,id)+'<div class="compose-actions">'));
});
async function draftContext(c:C,raw:string){
 const b=await findBoard(c,c.req.param('slug')||''),v=viewer(c);
 if(!b||!v||raw||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return null;
 return {b,v,parent:0};
}
app.get('/board/:slug/drafts',async c=>{
 const ctx=await draftContext(c,c.req.query('reply_to')==='0'?'':c.req.query('reply_to')||'');
 if(!ctx)return c.json({ok:false},403);
 const {b,v,parent}=ctx,op=c.req.query('op');
 if(op==='list')return c.json({drafts:await all(c,draftListSql,v.id,b.id,parent,now()-DRAFT_TTL)});
 const id=draftId(c.req.query('id')||'');
 if(op!=='load'||!id)return c.json({ok:false},400);
 const row=await one<{id:string;payload:string;revision:number;updated_at:number}>(c,draftLoadSql,id,v.id,b.id,parent,now()-DRAFT_TTL);
 if(!row)return c.json({ok:false},404);
 const {link_1:_oldLink1,link_2:_oldLink2,...payload}=JSON.parse(row.payload);
 return c.json({...row,payload});
});
app.post('/board/:slug/drafts',async c=>{
 const ctx=await draftContext(c,field(c,'reply_to')==='0'?'':field(c,'reply_to'));
 if(!ctx)return c.json({ok:false},403);
 const {b,v,parent}=ctx,id=draftId(field(c,'id')),revision=draftRevision(field(c,'revision')),op=field(c,'op');
 if(!id||revision===null)return c.json({ok:false},400);
 if(!await rate(c,'draft:'+v.id,180,3600))return c.json({ok:false},429);
 if(op==='delete'){
  const row=await one(c,draftDeleteSql,id,v.id,b.id,parent,revision);
  return c.json({ok:!!row},row?200:409);
 }
 if(op!=='save')return c.json({ok:false},400);
 const compose=composeId(field(c,'compose_id')),ids=composeFileIds(field(c,'compose_files'));
 if((field(c,'compose_id')&&!compose)||!ids||(ids.length&&(!compose||!canComposeUpload(c,b))))return c.json({ok:false},400);
 const staged=ids.length?await composeUploads(c.env.DB,v.id,b.id,compose!):[],selected=staged.filter(f=>ids.includes(f.id));
 if(selected.length!==ids.length)return c.json({ok:false},409);
 const payload=draftPayload(c.get('fields'),{postId:0,ids:new Set(),composeIds:new Set(selected.filter(f=>rasterMime(f.image_mime)).map(f=>f.id))});
 if(!payload)return c.json({ok:false},400);
 try{
  const data=JSON.stringify(payload),title=payload.title||'';
  if(revision===0)await run(c,draftPruneSql,now()-DRAFT_TTL);
  const row=revision===0?await one(c,draftInsertSql,id,v.id,b.id,parent,title,data):await one(c,draftUpdateSql,title,data,id,v.id,b.id,parent,revision,now()-DRAFT_TTL);
  return row?c.json(row):c.json({ok:false},409);
 }catch(err){if(String(err).includes('draft_storage_full'))return c.json({ok:false},409);throw err;}
});
const postFields=(c:C,b:Board,scope?:ImageScope)=>{
 const title=cut(field(c,'title'),150),raw=field(c,'body').trim(),category=cut(field(c,'category'),50),format=field(c,'body_format');
 const rich=format==='html'?sanitizeRich(raw,scope):null;
 const body=rich?.text??raw,bodyHtml=rich?.html??null;
 return {title,body,bodyHtml,category,valid:!!title&&!!body&&body.length<=MAX_TEXT_LENGTH&&(!format||format==='text'||(format==='html'&&!!rich))&&(!category||b.categories.split(',').map(x=>x.trim()).includes(category))};
};

async function guestPermit(c:C,b:Board,kind:'write'|'comment'){
 return !viewer(c)&&guestAllowed(b,kind,(await settings(c)).points_enabled==='1')&&!!await one(c,'SELECT 1 FROM board_groups WHERE id=? AND members_only=0',b.group_id);
}
async function guestCreateProof(c:C,kind:'write'|'comment'){
 const name=guestName(field(c,'guest_name')),password=field(c,'guest_password');
 if(!name||!guestPassword(password))return {error:'비회원 이름과 글 비밀번호(8~128자)를 확인하세요.',status:400 as const};
 if(!await rate(c,'guest-create-ip:'+kind+':'+ip(c),kind==='write'?10:30,3600)||!await rate(c,'guest-create-global:'+kind,kind==='write'?100:300,86400))return {error:'작성 요청이 너무 많습니다.',status:429 as const};
 if(!await challenge(c,kind==='write'?'guest-write':'guest-comment'))return {error:'보안 인증을 확인하세요.',status:403 as const};
 return {name,password};
}
async function createGuestPost(c:C,b:Board){
 if(!await guestPermit(c,b,'write'))return error(c,'비회원 글쓰기 권한이 없습니다.',403);
 if(field(c,'reply_to')||field(c,'secret')==='1'||field(c,'pinned')==='1')return error(c,'공개 일반 게시글만 비회원으로 작성할 수 있습니다.',400);
 const p=postFields(c,b),fields=c.get('fields'),extra=extraValues(b,fields);
 if(!p.valid||Array.from(p.body).length<b.body_min||Array.from(p.body).length>b.body_max||!extra)return error(c,'제목·내용·분류 및 추가 항목을 확인하세요.',400);
 if((fields.extra_schema_1!==undefined||fields.extra_schema_2!==undefined)&&(fields.extra_schema_1!==b.extra_label_1||fields.extra_schema_2!==b.extra_label_2))return error(c,'추가 항목 설정이 변경되었습니다.',409);
 const proof=await guestCreateProof(c,'write');if('error' in proof)return error(c,proof.error!,proof.status!);
 const policy=await contentPolicy(c.env.DB,false,proof.name!,p.title,p.body,extra.extra_value_1,extra.extra_value_2);
 if(policy.blocked)return error(c,'금지어가 포함되어 있습니다.',400);
 try{
  const row=await one<{id:number}>(c,'INSERT INTO posts(board_id,author_id,title,body,body_html,category,pinned,secret,extra_label_1,extra_label_2,extra_value_1,extra_value_2,guest_name,guest_password_hash) SELECT ?,-1,?,?,?,?,0,0,?,?,?,?,?,? WHERE '+policyGuard+' RETURNING id',b.id,p.title,p.body,p.bodyHtml,p.category,extra.extra_label_1,extra.extra_label_2,extra.extra_value_1,extra.extra_value_2,proof.name,await hashPassword(proof.password!),policy.revision);
  if(!row)return error(c,'작성 정책이 변경되었습니다.',409);
  return redir(c,'/board/'+b.slug+'/post/'+row.id);
 }catch(err){const msg=writeFailure(err);if(msg||String(err).includes('post_extra_invalid')||String(err).includes('board_body_policy'))return error(c,msg||'게시판 정책이 변경되었습니다.',409);throw err;}
}
async function createGuestComment(c:C,b:Board){
 if(!await guestPermit(c,b,'comment'))return error(c,'비회원 댓글 권한이 없습니다.',403);
 const p=await findPost(c,b,idOf(c.req.param('id')));if(!p||p.secret)return error(c,'게시글이 없습니다.',404);
 const body=field(c,'body').trim();
 if(!body||body.length>3000||commentSecret(field(c,'secret'))!==0)return error(c,'공개 댓글 내용을 확인하세요.',400);
 const proof=await guestCreateProof(c,'comment');if('error' in proof)return error(c,proof.error!,proof.status!);
 const policy=await contentPolicy(c.env.DB,false,proof.name!,body);if(policy.blocked)return error(c,'금지어가 포함되어 있습니다.',400);
 try{
  const row=await one<{id:number}>(c,'INSERT INTO comments(post_id,author_id,body,parent_id,secret,guest_name,guest_password_hash) SELECT ?,-1,?,?,0,?,? WHERE '+policyGuard+' RETURNING id',p.id,body,null,proof.name,await hashPassword(proof.password!),policy.revision);
  if(!row)return error(c,'작성 정책이 변경되었습니다.',409);
  return redir(c,'/board/'+b.slug+'/post/'+p.id+'#comment-'+row.id);
 }catch(err){const msg=writeFailure(err);if(msg)return error(c,msg,409);throw err;}
}
async function guestTarget(c:C,comment:boolean){
 const b=await findBoard(c,c.req.param('slug')||'');if(!b||!await guestPermit(c,b,comment?'comment':'write'))return null;
 const p=await findPost(c,b,idOf(c.req.param('id')));if(!p||p.secret)return null;
 if(!comment)return p.author_id===GUEST_AUTHOR?{b,p,x:null}:null;
 const x=await one<Comment>(c,'SELECT * FROM comments WHERE id=? AND post_id=? AND deleted=0 AND secret=0 AND author_id=-1',idOf(c.req.param('cid')),p.id);
 return x?{b,p,x}:null;
}
async function guestManage(c:C,comment:boolean,remove:boolean){
 const t=await guestTarget(c,comment);if(!t)return error(c,'비회원 작성물 또는 권한이 없습니다.',403);
 const {b,p,x}=t,url='/board/'+b.slug+'/post/'+p.id,record=x||p;
 const action=url+(x?'/comment/'+x.id:'')+'/guest/'+(remove?'delete':'edit');
 if(c.req.method==='GET'){
  if(remove)return page(c,'비회원 삭제',form(action,token(c),'<p>삭제하려면 작성 시 비밀번호를 입력하세요.</p>'+guestCredentials('',false)+button('삭제')));
  if(x)return page(c,'비회원 댓글 수정',form(action,token(c),area('댓글','body',x.body,'required maxlength="3000"')+guestCredentials('',false)+button('저장')));
  const historical=await historicalEdit(c,b,p);
  return page(c,'비회원 글 수정',editor(b,token(c),historical.shown,false,editorEnabled(c.env),historical.images,false,true));
 }
 if(!await rate(c,'guest-manage-ip:'+ip(c),20,3600)||!await rate(c,'guest-manage-target:'+(comment?'c:':'p:')+record.id,10,3600)||!await rate(c,'guest-manage-global',600,86400))return error(c,'요청이 너무 많습니다.',429);
 const password=field(c,'guest_password');
 if(!guestPassword(password)||!await verifyPassword(password,record.guest_password_hash))return error(c,'글 비밀번호를 확인하세요.',403);
 const gate=guestGate(comment?'comment':'write');
 let changed:{id:number}|null;
 if(x){
  if(remove)changed=await one(c,'UPDATE comments SET deleted=1 WHERE id=? AND post_id=? AND author_id=-1 AND guest_password_hash=? AND deleted=0 AND secret=0 AND EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.id=comments.post_id AND p.board_id=? AND p.secret=0 AND p.deleted=0 AND '+gate+') RETURNING id',x.id,p.id,x.guest_password_hash,b.id);
  else{
   const body=field(c,'body').trim();if(!body||body.length>3000)return error(c,'댓글 내용을 확인하세요.',400);
   const policy=await contentPolicy(c.env.DB,false,body);if(policy.blocked)return error(c,'금지어가 포함되어 있습니다.',400);
   changed=await one(c,'UPDATE comments SET body=?,edited_at=unixepoch() WHERE id=? AND post_id=? AND author_id=-1 AND guest_password_hash=? AND deleted=0 AND secret=0 AND EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.id=comments.post_id AND p.board_id=? AND p.secret=0 AND p.deleted=0 AND '+gate+') AND '+policyGuard+' RETURNING id',body,x.id,p.id,x.guest_password_hash,b.id,policy.revision);
  }
 }else if(remove){
  changed=await one(c,'UPDATE posts SET deleted=1,updated_at=unixepoch() WHERE id=? AND board_id=? AND author_id=-1 AND guest_password_hash=? AND secret=0 AND deleted=0 AND EXISTS(SELECT 1 FROM boards b WHERE b.id=posts.board_id AND '+gate+' AND (b.delete_comment_limit=0 OR posts.comment_count<b.delete_comment_limit)) RETURNING id',p.id,b.id,p.guest_password_hash);
 }else{
  const historical=await historicalEdit(c,b,p);
  const y=postFields(c,b,historical.scope),extra=extraValues(p,c.get('fields'),p);
  if(!y.valid||!extra)return error(c,'내용과 추가 항목을 확인하세요.',400);
  const policy=await contentPolicy(c.env.DB,false,y.title,y.body,extra.extra_value_1,extra.extra_value_2);if(policy.blocked)return error(c,'금지어가 포함되어 있습니다.',400);
  changed=await one(c,'UPDATE posts SET title=?,body=?,body_html=?,category=?,extra_value_1=?,extra_value_2=?,updated_at=unixepoch() WHERE id=? AND board_id=? AND author_id=-1 AND guest_password_hash=? AND secret=0 AND deleted=0 AND EXISTS(SELECT 1 FROM boards b WHERE b.id=posts.board_id AND '+gate+' AND length(?) BETWEEN b.body_min AND b.body_max AND (b.edit_comment_limit=0 OR posts.comment_count<b.edit_comment_limit)) AND '+policyGuard+' RETURNING id',y.title,y.body,y.bodyHtml,y.category,extra.extra_value_1,extra.extra_value_2,p.id,b.id,p.guest_password_hash,y.body,policy.revision);
 }
 if(!changed)return error(c,'권한 또는 작성 정책이 변경되었습니다.',409);
 return redir(c,remove&&!x?'/board/'+b.slug:url+(x&&!remove?'#comment-'+x.id:''));
}
app.get('/board/:slug/post/:id/guest/edit',c=>guestManage(c,false,false));
app.post('/board/:slug/post/:id/guest/edit',c=>guestManage(c,false,false));
app.get('/board/:slug/post/:id/guest/delete',c=>guestManage(c,false,true));
app.post('/board/:slug/post/:id/guest/delete',c=>guestManage(c,false,true));
app.get('/board/:slug/post/:id/comment/:cid/guest/edit',c=>guestManage(c,true,false));
app.post('/board/:slug/post/:id/comment/:cid/guest/edit',c=>guestManage(c,true,false));
app.get('/board/:slug/post/:id/comment/:cid/guest/delete',c=>guestManage(c,true,true));
app.post('/board/:slug/post/:id/comment/:cid/guest/delete',c=>guestManage(c,true,true));

app.post('/board/:slug/write',async c=>{
 const b=await findBoard(c,c.req.param('slug')),v=viewer(c);if(!b)return error(c,'글쓰기 권한이 없습니다.',403);
 if(field(c,'reply_to'))return error(c,'게시글 답글 작성 기능은 제공하지 않습니다.',400);
 if(!v){if(field(c,'compose_id')||field(c,'compose_files'))return error(c,'비회원은 파일을 첨부할 수 없습니다.',403);return createGuestPost(c,b);}
 if(!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'글쓰기 권한이 없습니다.',403);
 const nonce=composeId(field(c,'compose_id')),ids=composeFileIds(field(c,'compose_files'));
 if((field(c,'compose_id')&&!nonce)||!ids||(ids.length&&!nonce))return error(c,'첨부파일 정보를 확인하세요.',400);
 const success=(post:number)=>c.req.header('X-CB-Compose-Submit')==='1'?c.json({ok:true,location:'/board/'+b.slug+'/post/'+post}):redir(c,'/board/'+b.slug+'/post/'+post);
 if(nonce){const existing=await one<{id:number;deleted:number}>(c,'SELECT id,deleted FROM posts WHERE compose_nonce=? AND author_id=? AND board_id=?',nonce,v.id,b.id);if(existing)return existing.deleted?error(c,'이미 처리된 작성 요청입니다.',409):success(existing.id);}
 if(ids.length&&!canComposeUpload(c,b))return error(c,'첨부 권한이 없습니다.',403);
 const staged=ids.length?await composeUploads(c.env.DB,v.id,b.id,nonce!):[],selected=staged.filter(f=>ids.includes(f.id));
 if(selected.length!==ids.length)return error(c,'첨부파일이 변경되었거나 만료되었습니다. 다시 확인하세요.',409);
 if(!(await rate(c,'post:'+v.id,30,3600)))return error(c,'글쓰기 요청이 너무 많습니다.',429);
 const p=postFields(c,b,{postId:0,ids:new Set(),composeIds:new Set(selected.filter(f=>rasterMime(f.image_mime)).map(f=>f.id))});if(!p.valid||(!isAdmin(c)&&(Array.from(p.body).length<b.body_min||Array.from(p.body).length>b.body_max)))return error(c,'제목·내용·분류 및 게시판 글자 수 제한을 확인하세요.');
 const fields=c.get('fields');
 if((fields.extra_schema_1!==undefined||fields.extra_schema_2!==undefined)&&(fields.extra_schema_1!==b.extra_label_1||fields.extra_schema_2!==b.extra_label_2))return error(c,'추가 항목 설정이 변경되었습니다. 다시 작성하세요.',409);
 const extra=extraValues(b,fields);if(!extra)return error(c,'추가 항목을 확인하세요.');
 const policy=await contentPolicy(c.env.DB,isAdmin(c),p.title,p.body,extra.extra_value_1,extra.extra_value_2);if(policy.blocked)return error(c,'제목 또는 본문에 금지어가 포함되어 있습니다.');
 let row:{id:number}|null;
 try{row=await one<{id:number}>(c,'INSERT INTO posts(board_id,author_id,title,body,body_html,category,pinned,secret,extra_label_1,extra_label_2,extra_value_1,extra_value_2,compose_nonce,compose_files) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE '+policyGuard+' RETURNING id',b.id,v.id,p.title,p.body,p.bodyHtml,p.category,isAdmin(c)&&field(c,'pinned')==='1'?1:0,newSecret(b.secret_mode,field(c,'secret')),extra.extra_label_1,extra.extra_label_2,extra.extra_value_1,extra.extra_value_2,nonce,ids.length?JSON.stringify(ids):null,policy.revision);}catch(err){if(String(err).includes('compose_upload_invalid'))return error(c,'첨부파일이 변경되었거나 만료되었습니다. 다시 확인하세요.',409);if(String(err).includes('posts.compose_nonce')&&nonce){const saved=await one<{id:number}>(c,'SELECT id FROM posts WHERE compose_nonce=? AND author_id=? AND board_id=? AND deleted=0',nonce,v.id,b.id);return saved?success(saved.id):error(c,'작성 요청이 이미 처리되었습니다.',409);}const uploadMessage=storageLimitMessage(err);if(uploadMessage)return error(c,uploadMessage,409);if(String(err).includes('post_extra_invalid'))return error(c,'추가 항목 설정이 변경되었습니다. 다시 작성하세요.',409);if(String(err).includes('board_body_policy'))return error(c,'게시판 글자 수 제한이 변경되었습니다.',409);const moderation=moderationFailure(err);if(moderation)return error(c,moderation,429);const msg=writeFailure(err);if(msg)return error(c,msg,409);throw err;}
 if(!row)return error(c,'작성 정책이 변경되었습니다. 다시 시도하세요.',409);
 const savedId=draftId(field(c,'draft_id')),savedRevision=draftRevision(field(c,'draft_revision'));
 if(savedId&&savedRevision)await run(c,draftDeleteSql,savedId,v.id,b.id,0,savedRevision).catch(()=>console.warn('CloudBoard draft cleanup deferred'));
 if(c.req.header('X-CB-Compose-Submit')==='1'&&selected.length){
  const attachments=await all<{id:number;object_key:string}>(c,'SELECT id,object_key FROM attachments WHERE post_id=? AND state=\'active\' ORDER BY id LIMIT 10',row.id);
  const thumbnailEligible=newSecret(b.secret_mode,field(c,'secret'))===0&&publicGalleryEnabled(b,(await settings(c)).points_enabled==='1')&&!!await one(c,'SELECT 1 FROM board_groups WHERE id=? AND members_only=0',b.group_id);
  return c.json({ok:true,location:'/board/'+b.slug+'/post/'+row.id,thumbnailEligible,attachments:selected.flatMap(f=>{const a=attachments.find(a=>a.object_key===f.object_key);return a?[{stageId:f.id,id:a.id}]:[]})});
 }
 return success(row.id);
});
async function onlineActivity(c:C,title:string,details=false){
 const s=await settings(c);
 if(s.visit_stats_enabled!=='1')return page(c,title,'<p class="muted">방문 집계가 중지되어 현재 활동을 표시할 수 없습니다.</p>');
 const ts=now(),[r,rows]=await Promise.all([currentActivity(c.env.DB,ts),details?loadPresence(c.env.DB,ts):Promise.resolve([])]);
 return page(c,title,'<div class="metrics"><div class="metric">현재 5분 구간 활동<strong>'+e(r.guests+r.members)+'</strong></div><div class="metric">비회원 활동<strong>'+e(r.guests)+'</strong></div><div class="metric">회원 활동<strong>'+e(r.members)+'</strong></div></div><p class="muted">5분 구간에 성공한 방문 집계입니다. 실시간 동시 접속자 또는 고유 인원 수가 아니며, 쿠키·자동화·수집 실패에 따라 차이가 있습니다. '+(r.capped?'집계 상한에 도달했습니다.':'')+'</p>'+(details?presenceMarkup(rows):presenceNotice));
}
app.get('/online',c=>onlineActivity(c,'접속 현황'));
app.get('/account/online',c=>{
 if(!isAdmin(c))return error(c,'관리자만 접속자 현황을 확인할 수 있습니다.',403);
 return onlineActivity(c,'접속자 현황',true);
});
app.get('/board/:slug/post/:id',async c=>{
 const slug=c.req.param('slug'),postId=idOf(c.req.param('id')),actor=viewer(c)?.id??0,admin=isAdmin(c),lvl=level(c);
 const after=idOf(c.req.query('comments_after')),before=after?0:idOf(c.req.query('comments_before'));
 const queries=detailQueries(slug,postId,actor,admin,lvl,after,before),keys=Object.keys(queries) as (keyof typeof queries)[];
 const active=keys.filter(k=>queries[k]!==null);
 const frame=await loadPageFrame(c.env.DB,lvl,admin,false,slug,actor,active.map(k=>{const q=queries[k]!;return stmt(c,q.sql,...q.args)}));
 const rows=<T>(key:keyof typeof queries)=>(frame.extra[active.indexOf(key)]?.results??[]) as T[];
 rememberFrame(c,frame);
 const b=frame.board;if(!b)return publishedArchiveDetail(c);if(!allow(c,b.list_level)||!allow(c,b.read_level))return error(c,'읽기 권한이 없습니다.',403);
 const p=rows<Post & {previous_id:number|null;next_id:number|null}>('post')[0];if(!p||p.board_id!==b.id){const moved=await one<{slug:string;id:number}>(c,liveMovedPostSql,...liveArchiveArgs(c),b.slug,postId);if(moved&&moved.slug!==b.slug)return c.redirect('/board/'+moved.slug+'/post/'+moved.id,302);return error(c,'게시글이 없습니다.',404);}
 if(!p.read_unlocked)return page(c,p.title,purchaseForm(c,'/board/'+b.slug+'/post/'+p.id,'read',p.read_cost)+link('/board/'+b.slug,'목록','btn secondary'));
 const url='/board/'+b.slug+'/post/'+p.id;
 const showViews=!p.secret&&publicViewBoard(b,await settings(c));
 const heldAdmin=b.enabled===0&&admin;
 const commentRows=rows<Comment>('comments'),files=rows<AttachmentListRow>('files'),interactions=rows<{reaction:number|null;saved:number}>('interactions'),archiveMedia=rows<ArchiveMediaRow>(heldAdmin?'heldMedia':'media'),sources=rows<LegacySourceBody>(heldAdmin?'heldSource':'source');
 const interaction=interactions[0]??null,archiveSource=sources[0]??null;
 const originalFiles=archiveFilesOnly(archiveMedia);
 const archiveImages=archiveMedia.filter(f=>f.kind==='image'&&f.available&&rasterMime(f.image_mime));
 const imageScope:ImageScope|undefined=p.legacy_original?{postId:p.id,ids:new Set([...archiveImages.flatMap(f=>f.inline_id?[f.inline_id]:[]),...(allow(c,b.download_level)&&p.download_unlocked?files.filter(f=>rasterMime(f.image_mime)).map(f=>f.id):[])]),archiveIds:new Set(archiveImages.map(f=>f.id)),legacy:true}:p.body_html&&p.body_html.includes('<img ')&&allow(c,b.download_level)&&p.download_unlocked?{postId:p.id,ids:new Set(files.filter(f=>rasterMime(f.image_mime)).map(f=>f.id))}:undefined;
 const {items:comments,nav:commentNav}=commentPage(commentRows,after,before,frame.settings,url);
 const actions=canManage(c,p)&&allow(c,b.write_level)?'<div class="inline">'+link(url+'/edit','수정','btn secondary')+form(url+'/delete',token(c),button('삭제'))+'</div>':'';
 const canComment=!!viewer(c)&&b.comments_enabled===1&&allow(c,b.comment_level);
 const guestComment=!viewer(c)&&!p.secret&&guestAllowed(b,'comment',(await settings(c)).points_enabled==='1')&&b.group_public===1;
 const list=comments.map(x=>'<div id="comment-'+x.id+'" class="comment'+(x.parent_id?' reply':'')+'">'+(x.parent_id?'<p class="muted">답글 · 댓글 #'+e(x.parent_id)+'</p>':'')+(x.secret?'<span class="notice">비밀댓글</span> ':'')+'<strong>'+authorLink(x)+'</strong> <span class="muted">'+fmtDate(x.created_at)+(x.edited_at?' · 수정됨':'')+'</span><div class="comment-body">'+e(x.body)+'</div><div class="inline comment-manage">'+(canManage(c,x)&&allow(c,b.comment_level)?link(url+'/comment/'+x.id+'/edit','수정','btn secondary')+form(url+'/comment/'+x.id+'/delete',token(c),'<button type="submit" class="btn secondary">삭제</button>'):'')+'</div>'+(!viewer(c)&&x.author_id===GUEST_AUTHOR?'<div class="inline comment-manage">'+link(url+'/comment/'+x.id+'/guest/edit','수정','btn secondary')+link(url+'/comment/'+x.id+'/guest/delete','삭제','btn secondary')+'</div>':'')+reportLinks(url+'/comment/'+x.id,x.author_id,viewer(c)?.id??0,isAdmin(c))+'</div>').join('');
 if(showViews&&c.req.method==='GET'){const event=viewEvent(p.id,now(),getCookie(c,'cb_post_view')||'',(c.req.header('Sec-Purpose')||'')+' '+(c.req.header('Purpose')||''));if(event){cookie(c,'cb_post_view',event,300);c.executionCtx.waitUntil(recordView(c.env.DB,p.id,b.id).catch(()=>console.warn('CloudBoard view aggregation failed')));}}
 const tools=actions+(p.author_id===GUEST_AUTHOR&&!viewer(c)?'<div class="inline">'+link(url+'/guest/edit','비회원 수정','btn secondary')+link(url+'/guest/delete','비회원 삭제','btn secondary')+'</div>':'')+(!p.secret&&b.list_level===0&&b.read_level===0&&p.read_cost===0?shareTools(url):'')+reportLinks(url,p.author_id,viewer(c)?.id??0,isAdmin(c));
 const attachments=fileSection(c,b,p,url,files,originalFiles);
 const composer=canComment?form(url+'/comment',token(c),area('댓글 작성','body','','required maxlength="3000"')+privateCommentOption()+button('등록')):guestComment?form(url+'/comment',token(c),area('비회원 댓글 작성','body','','required maxlength="3000"')+guestCredentials()+challengeMarkup(c.env,'guest-comment')+button('등록')):'';
 return page(c,p.title,'<article class="post-article"><div class="post-meta"><strong>'+authorLink(p)+'</strong><span class="post-date">'+fmtDate(p.created_at)+'</span>'+(showViews?'<span>조회 '+e(p.view_count)+'</span>':'')+'</div>'+(p.secret?'<p class="notice">비밀글 · 작성자와 관리자만 열람</p>':'')+extraMarkup(p)+'<div class="post-body'+(p.body_html||archiveSource&&archiveSource.source_format!=='text'?' rich-body':'')+'">'+(archiveSource?await renderArchivePresentation(p,archiveMedia,archiveSource):renderBody(p,imageScope))+'</div>'+(attachments?'<section class="attachment-panel">'+attachments+'</section>':'')+interactionSection(c,b,p,url,interaction)+(tools?'<div class="post-actions">'+tools+'</div>':'')+'</article><section class="post-discussion"><h2 id="comments">댓글 ('+e(p.comment_count??0)+')</h2>'+list+commentNav+composer+'</section>'+postBottom(b.slug,p.previous_id,p.next_id));
});
async function historicalEdit(c:C,b:Board,p:Post){
 const [items,media,sources]=await readBundle<[PostImageRow,ArchiveMediaRow,LegacySourceBody]>(c,[
  stmt(c,postImagesSql,p.id),
  p.legacy_live?stmt(c,liveArchivePresentationSql,...liveArchiveArgs(c),b.slug,p.id):null,
  p.legacy_live?stmt(c,liveArchiveSourceSql,...liveArchiveArgs(c),b.slug,p.id):null
 ]);
 const originals=media.filter(f=>f.kind==='image'&&f.available&&rasterMime(f.image_mime));
 const imageItems=new Map(items.map(f=>[f.id,{id:f.id,name:f.name}]));
 // The historical import can contain more than ten inline images. Include
 // every verified binding for this post, not just the normal upload limit.
 for(const f of originals)if(f.inline_id&&!imageItems.has(f.inline_id))imageItems.set(f.inline_id,{id:f.inline_id,name:f.name});
 const images:EditorImages={postId:p.id,items:[...imageItems.values()],...(p.legacy_live?{legacy:true,archiveIds:originals.map(f=>f.id)}:{})};
 const source=sources[0]??null;
 const shown=source?{...p,body_html:await renderArchivePresentation(p,media,source)}:p;
 const scope=editorImageScope(images);
 const canonical=shown.body_html?sanitizeRich(shown.body_html,scope):null;
 return {images,scope,shown,canonical};
}
app.get('/board/:slug/post/:id/edit',async c=>{
 const b=await findBoard(c,c.req.param('slug'));if(!b||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'수정 권한이 없습니다.',403);
 const p=await findPost(c,b,idOf(c.req.param('id')));if(!p||!canManage(c,p))return error(c,'수정 권한이 없습니다.',403);
 const rich=editorEnabled(c.env,isAdmin(c)),historical=await historicalEdit(c,b,p);
 const canUpload=(!p.legacy_original||!!p.legacy_live)&&canComposeUpload(c,b)&&!!c.env.FILES,uploadUrl='/board/'+b.slug+'/post/'+p.id+'/attachments';
 const images:EditorImages={...historical.images,...(canUpload&&rich&&allow(c,b.download_level)?{uploadUrl}:{})};
 const panel=canUpload?composePanel({url:uploadUrl,count:b.upload_count,bytes:b.upload_bytes,gallery:!p.secret&&publicGalleryEnabled(b,(await settings(c)).points_enabled==='1')&&!!await one(c,'SELECT 1 FROM board_groups WHERE id=? AND members_only=0',b.group_id),items:await attachmentList(c.env.DB,p.id)}):'';
 const privacyEditable=p.author_id!==GUEST_AUTHOR&&(!p.legacy_original||!!p.legacy_live)&&!p.parent_post_id&&(b.secret_mode===1||(b.secret_mode===0&&p.secret===1))&&!await one(c,'SELECT 1 FROM posts WHERE parent_post_id=? LIMIT 1',p.id);
 return page(c,'글 수정',editor(b,token(c),historical.shown,isAdmin(c),rich,images,privacyEditable,false,'',panel));
});
app.post('/board/:slug/post/:id/edit',async c=>{
 const b=await findBoard(c,c.req.param('slug'));if(!b||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'수정 권한이 없습니다.',403);
 const p=await findPost(c,b,idOf(c.req.param('id')));if(!p||!canManage(c,p))return error(c,'수정 권한이 없습니다.',403);
 const historical=await historicalEdit(c,b,p);
 const x=postFields(c,b,historical.scope);if(!x.valid)return error(c,'내용을 확인하세요.');
 // Saving the unchanged editor content must not replace the original historical representation.
 if(p.legacy_live&&((historical.canonical&&x.bodyHtml===historical.canonical.html)||(!historical.canonical&&!x.bodyHtml&&x.body===p.body))){x.body=p.body;x.bodyHtml=p.body_html;}
 if(!await rate(c,'post-edit:'+viewer(c)!.id,60,3600))return error(c,'수정 요청이 너무 많습니다.',429);
 const extra=extraValues(p,c.get('fields'),p);if(!extra)return error(c,'추가 항목을 확인하세요.');
 const policy=await contentPolicy(c.env.DB,isAdmin(c),x.title,x.body,extra.extra_value_1,extra.extra_value_2);if(policy.blocked)return error(c,'제목 또는 본문에 금지어가 포함되어 있습니다.');
 const requested=field(c,'secret'),secret=requested===''?p.secret:commentSecret(requested);
 if(secret===null)return error(c,'공개 범위를 확인하세요.',400);
 if(requested!==''&&field(c,'privacy_previous')!==String(p.secret))return error(c,'공개 범위가 변경되었습니다. 수정 화면을 다시 열어 확인하세요.',409);
 let changed:{id:number}|null;
 try{changed=await one<{id:number}>(c,"UPDATE posts SET title=?,body=?,body_html=?,category=?,extra_value_1=?,extra_value_2=?,pinned=?,secret=?,updated_at=? WHERE id=? AND board_id=? AND secret=? AND deleted=0 AND EXISTS(SELECT 1 FROM boards b JOIN users u ON u.id=? WHERE b.id=posts.board_id AND u.active=1 AND (u.role='admin' OR (posts.author_id=u.id AND b.enabled=1 AND "+groupGate('b.group_id','u.id',"u.role='admin'")+" AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level AND length(?) BETWEEN b.body_min AND b.body_max AND (b.edit_comment_limit=0 OR posts.comment_count<b.edit_comment_limit)))) AND "+policyGuard+" RETURNING id",x.title,x.body,x.bodyHtml,x.category,extra.extra_value_1,extra.extra_value_2,isAdmin(c)?Number(field(c,'pinned')==='1'):p.pinned,secret,now(),p.id,b.id,p.secret,viewer(c)!.id,x.body,policy.revision);}catch(err){if(String(err).includes('post_secret_immutable')||String(err).includes('legacy_content_identity'))return error(c,'답글 관계, 미공개 이관 원본 또는 게시판 정책 때문에 공개 범위를 변경할 수 없습니다.',409);throw err;}
 if(!changed)return error(c,'게시글 권한 또는 작성 정책이 변경되었습니다.',409);
 return redir(c,'/board/'+b.slug+'/post/'+p.id);
});
app.post('/board/:slug/post/:id/delete',async c=>{const b=await findBoard(c,c.req.param('slug'));if(!b||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'삭제 권한이 없습니다.',403);const p=await findPost(c,b,idOf(c.req.param('id')));if(!p||!canManage(c,p))return error(c,'삭제 권한이 없습니다.',403);const changed=await one(c,"UPDATE posts SET deleted=1,updated_at=? WHERE id=? AND board_id=? AND deleted=0 AND EXISTS(SELECT 1 FROM boards b JOIN users u ON u.id=? WHERE b.id=posts.board_id AND u.active=1 AND (u.role='admin' OR (posts.author_id=u.id AND b.enabled=1 AND "+groupGate('b.group_id','u.id',"u.role='admin'")+" AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level AND (b.delete_comment_limit=0 OR posts.comment_count<b.delete_comment_limit)))) RETURNING id",now(),p.id,b.id,viewer(c)!.id);if(!changed)return error(c,'권한 또는 댓글 수 제한을 확인하세요.',409);return redir(c,'/board/'+b.slug);});
function privateCommentOption(){return checkOption('비밀댓글','secret',0,'작성자·게시글 작성자·관리자만 열람');}
app.post('/board/:slug/post/:id/comment',async c=>{
 const b=await findBoard(c,c.req.param('slug')),v=viewer(c);
 if(!b||!b.comments_enabled)return error(c,'댓글 권한이 없습니다.',403);
 if(field(c,'parent_id'))return error(c,'댓글 답글 작성 기능은 제공하지 않습니다.',400);
 if(!v)return createGuestComment(c,b);
 if(!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.comment_level))return error(c,'댓글 권한이 없습니다.',403);
 const p=await findPost(c,b,idOf(c.req.param('id')));if(!p)return error(c,'게시글이 없습니다.',404);
 const body=field(c,'body').trim(),secret=commentSecret(field(c,'secret'));
 if(secret===null||!body||body.length>3000)return error(c,'댓글 내용을 확인하세요.');
 if(!(await rate(c,'comment:'+v.id,60,3600)))return error(c,'댓글 요청이 너무 많습니다.',429);
 const policy=await contentPolicy(c.env.DB,isAdmin(c),body);if(policy.blocked)return error(c,'댓글에 금지어가 포함되어 있습니다.');
 try{const row=await one<{id:number}>(c,'INSERT INTO comments(post_id,author_id,body,parent_id,secret) SELECT ?,?,?,?,? WHERE '+policyGuard+' RETURNING id',p.id,v.id,body,null,secret,policy.revision);if(!row)return error(c,'작성 정책이 변경되었습니다. 다시 시도하세요.',409);}
 catch(err){const moderation=moderationFailure(err);if(moderation)return error(c,moderation,429);const msg=writeFailure(err);if(msg)return error(c,msg,409);throw err;}
 return redir(c,'/board/'+b.slug+'/post/'+p.id);
});
app.post('/board/:slug/post/:id/comment/:cid/delete',async c=>{const b=await findBoard(c,c.req.param('slug'));if(!b||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.comment_level))return error(c,'삭제 권한이 없습니다.',403);const p=await findPost(c,b,idOf(c.req.param('id')));if(!p)return error(c,'게시글이 없습니다.',404);const x=await one<Comment>(c,'SELECT c.*,EXISTS(SELECT 1 FROM legacy_complete_records lr WHERE lr.kind=\'comment\' AND lr.post_id=c.post_id AND lr.target_id=c.id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases live WHERE live.source=lr.source)) AS legacy_original FROM comments c WHERE c.id=? AND c.post_id=? AND c.deleted=0',idOf(c.req.param('cid')),p.id);if(!x||!canManage(c,x))return error(c,'삭제 권한이 없습니다.',403);await run(c,'UPDATE comments SET deleted=1 WHERE id=? AND EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.id=comments.post_id AND '+groupGate('b.group_id','?','?=1')+')',x.id,isAdmin(c)?1:0,viewer(c)!.id);return redir(c,'/board/'+b.slug+'/post/'+p.id);});

async function commentTarget(c:C){
 const b=await findBoard(c,c.req.param('slug')||'');
 if(!b||!viewer(c)||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.comment_level))return null;
 const p=await findPost(c,b,idOf(c.req.param('id')));if(!p)return null;
 const x=await one<Comment>(c,'SELECT c.*,EXISTS(SELECT 1 FROM legacy_complete_records lr WHERE lr.kind=\'comment\' AND lr.post_id=c.post_id AND lr.target_id=c.id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases live WHERE live.source=lr.source)) AS legacy_original FROM comments c WHERE c.id=? AND c.post_id=? AND c.deleted=0',idOf(c.req.param('cid')),p.id);
 return x&&canManage(c,x)?{b,p,x}:null;
}
app.get('/board/:slug/post/:id/comment/:cid/edit',async c=>{
 const t=await commentTarget(c);if(!t||!t.b.comments_enabled)return error(c,'댓글 수정 권한이 없습니다.',403);
 return page(c,'댓글 수정',form('/board/'+t.b.slug+'/post/'+t.p.id+'/comment/'+t.x.id+'/edit',token(c),area('댓글', 'body',t.x.body,'required maxlength="3000"')+button('저장')));
});
app.post('/board/:slug/post/:id/comment/:cid/edit',async c=>{
 const t=await commentTarget(c);if(!t||!t.b.comments_enabled)return error(c,'댓글 수정 권한이 없습니다.',403);
 const body=field(c,'body').trim();if(!body||body.length>3000)return error(c,'댓글 내용을 확인하세요.');
 if(!await rate(c,'comment-edit:'+viewer(c)!.id,60,3600))return error(c,'수정 요청이 너무 많습니다.',429);
 const policy=await contentPolicy(c.env.DB,isAdmin(c),body);if(policy.blocked)return error(c,'댓글에 금지어가 포함되어 있습니다.');
 const changed=await one<{id:number}>(c,"UPDATE comments SET body=?,edited_at=unixepoch() WHERE id=? AND post_id=? AND deleted=0 AND EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=? WHERE p.id=comments.post_id AND p.board_id=? AND p.deleted=0 AND b.comments_enabled=1 AND u.active=1 AND (u.role='admin' OR (comments.author_id=u.id AND b.enabled=1 AND "+groupGate('b.group_id','u.id',"u.role='admin'")+" AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.comment_level AND (p.secret=0 OR p.author_id=u.id)))) AND "+policyGuard+" RETURNING id",body,t.x.id,t.p.id,viewer(c)!.id,t.b.id,policy.revision);
 if(!changed)return error(c,'댓글 또는 권한이 변경되었습니다.',409);
 return redir(c,'/board/'+t.b.slug+'/post/'+t.p.id+'#comment-'+t.x.id);
});
// Member reports and communication blocks use the same current visibility check.
function reportTarget(c:C):ReportTarget|null{
 const v=viewer(c),slug=c.req.param('slug')||'',post=idOf(c.req.param('id')),raw=c.req.param('cid'),comment=idOf(raw);
 return v?.role==='member'&&validSlug(slug)&&post&&(!raw||comment)?{uid:v.id,post,slug,comment}:null;
}
const reportUrl=(t:ReportTarget)=>'/board/'+t.slug+'/post/'+t.post+(t.comment?'/comment/'+t.comment:'');
async function showReport(c:C){
 const t=reportTarget(c);if(!t)return error(c,'신고할 수 없는 대상입니다.',403);
 if(!await one(c,reportTargetSql,...targetArgs(t)))return error(c,'신고할 수 없는 대상입니다.',404);
 return page(c,'신고 및 쪽지 차단',reportForm(reportUrl(t),token(c))+link('/board/'+t.slug+'/post/'+t.post+(t.comment?'#comment-'+t.comment:''),'게시글로 돌아가기','btn secondary'));
}
async function submitReport(c:C){
 const t=reportTarget(c);if(!t)return error(c,'신고할 수 없는 대상입니다.',403);
 const reason=reportReason(field(c,'reason')),detail=field(c,'detail').trim();
 if(!reason||Array.from(detail).length>300)return error(c,'신고 사유와 설명을 확인하세요.');
 if(!await rate(c,'report-day:'+t.uid,10,86400))return error(c,'오늘 신고 요청 한도에 도달했습니다.',429);
 try{if(!await reportContent(c.env.DB,t,reason,detail))return error(c,'이미 신고했거나 신고할 수 없는 대상입니다.',409);}
 catch(err){const msg=moderationFailure(err);if(msg)return error(c,msg,409);throw err;}
 return redir(c,'/account/reports');
}
async function blockWriter(c:C){
 const t=reportTarget(c);if(!t)return error(c,'차단할 수 없는 대상입니다.',403);
 if(!await rate(c,'message-block:'+t.uid,30,3600))return error(c,'차단 요청이 너무 많습니다.',429);
 try{if(!await blockAuthor(c.env.DB,t))return error(c,'이미 차단했거나 차단할 수 없는 대상입니다.',409);}
 catch(err){const msg=messageFailure(err);if(msg)return error(c,msg,409);throw err;}
 return redir(c,'/account/communications');
}
for(const root of ['/board/:slug/post/:id','/board/:slug/post/:id/comment/:cid']){
 app.get(root+'/report',showReport);app.post(root+'/report',submitReport);app.post(root+'/block',blockWriter);
}
app.get('/account/reports',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const before=idOf(c.req.query('before'))||Number.MAX_SAFE_INTEGER;
 const rows=await all<ReportRow>(c,reportListSql+' WHERE reporter_id=? AND id<? ORDER BY id DESC LIMIT 51',v.id,before),visible=rows.slice(0,50);
 return page(c,'내 신고 내역','<p class="muted">본인 신고의 상태만 표시합니다. 처리된 신고는 90일 뒤 정리됩니다. 신고 접수는 자동 처벌을 뜻하지 않습니다.</p>'+reportTable(visible,false)+'<div class="pagination">'+(before!==Number.MAX_SAFE_INTEGER?link('/account/reports','처음'):'')+(rows.length>50?link('/account/reports?before='+visible[49].id,'다음'):'')+'</div>'+link('/account','회원정보','btn secondary'));
});
type PointEntry={id:number;user_id:number;kind:string;event_key:string;delta:number;reason:string;balance_after:number;created_at:number;username?:string;actor?:string};
const pointKind=(kind:string,event:string)=>event.startsWith('expire:')?'유효기간 만료':event.startsWith('poll:')?'설문 참여':event.startsWith('access:read:')?'열람':event.startsWith('access:download:')?'첨부 이용':({signup:'가입',post:'글쓰기',comment:'댓글',adjustment:'관리자 조정'}[kind]??kind);
const pointTable=(rows:PointEntry[],admin=false)=>table([...(admin?['회원','처리자']:[]),'구분','사유','변동','잔액','날짜'],rows.map(x=>[...(admin?[link('/admin/points?user_id='+x.user_id,x.username||String(x.user_id)),e(x.actor||'자동')]:[]),e(pointKind(x.kind,x.event_key)),e(x.reason),e(pointMessage(x.delta)),e(x.balance_after.toLocaleString('ko-KR')+' P'),fmtDate(x.created_at)]));
app.get('/account/points',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const before=idOf(c.req.query('before'))||Number.MAX_SAFE_INTEGER;
 const [u,entries,s]=await Promise.all([one<PointBalance>(c,balanceSql+' AND u.active=1',v.id),all<PointEntry>(c,'SELECT id,user_id,kind,event_key,delta,reason,balance_after,created_at FROM point_ledger WHERE user_id=? AND id<? ORDER BY id DESC LIMIT 51',v.id,before),settings(c)]);
 if(!u)return error(c,'회원정보가 없습니다.',403);
 const rows=entries.slice(0,50);
 return page(c,'포인트 내역',balanceMarkup(u)+'<p class="muted">'+(s.points_enabled==='1'?'포인트 사용 중':'자동 포인트 사용 중지')+' · 현금 가치가 없는 사이트 내부 포인트입니다.</p>'+pointTable(rows)+'<div class="pagination">'+(before!==Number.MAX_SAFE_INTEGER?link('/account/points','처음'):'')+(entries.length>50?link('/account/points?before='+rows[rows.length-1].id,'다음'):'')+'</div>');
});

function interactionSection(c:C,b:Board,p:Post,url:string,state:{reaction:number|null;saved:number}|null){
 const v=viewer(c),eligible=!!v&&v.id!==p.author_id&&!p.secret;
 const control=(label:string,recommend=false)=>'<button type="submit" class="btn secondary'+(recommend?' post-recommend':'')+'">'+e(label)+'</button>';
 const status=(label:string,recommend=false)=>'<span class="btn secondary post-interaction-status'+(recommend?' post-recommend':'')+'">'+e(label)+'</span>';
 let body='';
 if(!p.secret){
  if(b.good_enabled)body+=eligible&&!state?.reaction?form(url+'/reaction',token(c),'<input type="hidden" name="kind" value="1">'+control('추천 '+p.good_count,true)):status('추천 '+p.good_count,true);
  if(b.bad_enabled)body+=eligible&&!state?.reaction?form(url+'/reaction',token(c),'<input type="hidden" name="kind" value="-1">'+control('비추천 '+p.bad_count)):status('비추천 '+p.bad_count);
  if(state?.reaction)body+='<span class="muted">'+(state.reaction===1?'추천 완료':'비추천 완료')+'</span>';
 }
 if(v&&(b.scrap_enabled||state?.saved))body+=form(url+'/scrap',token(c),'<input type="hidden" name="action" value="'+(state?.saved?'remove':'add')+'">'+control(state?.saved?'스크랩 해제':'스크랩'));
 return body?'<div class="inline post-interactions">'+body+'</div>':'';
}
app.post('/board/:slug/post/:id/reaction',async c=>{
 const v=viewer(c),b=await findBoard(c,c.req.param('slug'));
 if(!b||!v||!allow(c,b.list_level)||!allow(c,b.read_level))return error(c,'추천 권한이 없습니다.',403);
 const p=await findPost(c,b,idOf(c.req.param('id'))),kind=field(c,'kind');
 if(!p)return error(c,'게시글이 없습니다.',404);
 if(p.secret||p.author_id===v.id||!(kind==='1'&&b.good_enabled||kind==='-1'&&b.bad_enabled))return error(c,'이 게시글에는 추천할 수 없습니다.',403);
 if(!await rate(c,'reaction:'+v.id,60,3600))return error(c,'추천 요청이 너무 많습니다.',429);
 try{
  const row=await one<{post_id:number}>(c,'INSERT INTO post_reactions(post_id,user_id,kind) VALUES (?,?,?) ON CONFLICT DO NOTHING RETURNING post_id',p.id,v.id,Number(kind));
  if(!row)return error(c,'이미 추천 또는 비추천한 게시글입니다.',409);
 }catch(err){if(String(err).includes('reaction_forbidden'))return error(c,'추천 권한이 변경되었습니다.',403);throw err;}
 return redir(c,'/board/'+b.slug+'/post/'+p.id);
});
app.post('/board/:slug/post/:id/scrap',async c=>{
 const v=viewer(c),b=await findBoard(c,c.req.param('slug'));
 if(!b||!v||!allow(c,b.list_level)||!allow(c,b.read_level))return error(c,'스크랩 권한이 없습니다.',403);
 const p=await findPost(c,b,idOf(c.req.param('id')));if(!p)return error(c,'게시글이 없습니다.',404);
 const action=field(c,'action');
 if(action==='remove')await run(c,'DELETE FROM scraps WHERE user_id=? AND post_id=?',v.id,p.id);
 else if(action==='add'&&b.scrap_enabled){
  if(!await rate(c,'scrap:'+v.id,60,3600))return error(c,'스크랩 요청이 너무 많습니다.',429);
  try{await run(c,'INSERT INTO scraps(user_id,post_id) VALUES (?,?) ON CONFLICT DO NOTHING',v.id,p.id);}
  catch(err){if(String(err).includes('scrap_limit'))return error(c,'스크랩은 최대 500개까지 저장할 수 있습니다.',409);if(String(err).includes('scrap_forbidden'))return error(c,'스크랩 권한이 변경되었습니다.',403);throw err;}
 }else return error(c,'스크랩 설정을 확인하세요.',403);
 return redir(c,'/board/'+b.slug+'/post/'+p.id);
});
app.get('/account',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const u=await one<{display_name:string;bio:string;profile_public:number;created_at:number;nickname_changed_at:number;has_photo:number;signup_policy_id:number|null;signup_agreed_at:number|null}>(c,'SELECT u.display_name,u.bio,u.profile_public,u.created_at,u.nickname_changed_at,u.signup_policy_id,u.signup_agreed_at,EXISTS(SELECT 1 FROM profile_photos p WHERE p.user_id=u.id) AS has_photo FROM users u WHERE u.id=? AND u.active=1',v.id);
 if(!u)return error(c,'회원정보를 확인할 수 없습니다.',403);
 const days=nicknameDays((await settings(c)).nickname_change_days),available=nicknameAvailableAt(u.created_at,u.nickname_changed_at,days),locked=v.role!=='admin'&&available>now();
 return page(c,'회원정보','<div class="member-summary">'+(u.has_photo?photoMarkup(v.id):anonymousAvatar(72))+'<div><strong>'+e(u.display_name)+'</strong><p>아이디: '+e(v.username)+' · 등급: '+e(v.level)+' · 가입일: '+fmtDate(u.created_at)+'</p>'+link('/account/photo','프로필 사진 변경')+(u.profile_public?' · '+link('/member/'+v.id,'내 공개 프로필'):'')+'</div></div><h2>기본 정보 수정</h2>'+form('/account',token(c),input('닉네임','display_name',u.display_name,'text','required maxlength="40"'+(locked?' readonly':''))+(locked?'<p class="muted nickname-limit">닉네임 변경 가능일: '+fmtDate(available)+' (한국 시간)</p>':days&&v.role!=='admin'?'<p class="muted nickname-limit">변경 후 '+days+'일간 다시 변경할 수 없습니다.</p>':'')+area('자기소개','bio',u.bio,'maxlength="500"')+radioOptions('공개 프로필','profile_public',[[0,'비공개'],[1,'닉네임·자기소개·등록한 사진 공개']],u.profile_public)+button('회원정보 저장'))+(u.signup_policy_id?'<p class="muted">가입 안내 버전 #'+e(u.signup_policy_id)+(u.signup_agreed_at?' · 동의 '+fmtDate(u.signup_agreed_at):' · 동의 필수 아님')+'</p>':''));
});
app.post('/account',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const name=cut(field(c,'display_name'),40),bio=profileBio(field(c,'bio'));
 if(!name)return error(c,'닉네임을 입력하세요.');
 if(!await rate(c,'profile:'+v.id,10,3600))return error(c,'회원정보 수정 요청이 너무 많습니다.',429);
 const updated=await one<{id:number}>(c,profileUpdateSql,name,bio,field(c,'profile_public')==='1'?1:0,v.id,name);
 if(!updated)return error(c,'닉네임 변경 제한 기간이 지나지 않았습니다. 회원정보에서 변경 가능일을 확인하세요.',409);
 return redir(c,'/account');
});
const latestActivity=async(c:C,comments:boolean)=>{
 const lvl=level(c),frame=await loadPageFrame(c.env.DB,lvl,isAdmin(c),false,undefined,viewer(c)?.id??0,[stmt(c,comments?latestCommentsSql:latestPostsSql,Number.MAX_SAFE_INTEGER,lvl,lvl)]);
 rememberFrame(c,frame);
 const rows=frame.extra[0].results as ActivityItem[];
 return page(c,'최근글',latestActivityPage(rows,comments));
};
app.get('/latest',c=>latestActivity(c,false));
app.get('/latest-comments',c=>latestActivity(c,true));
app.get('/member/:id',async c=>{
 const u=await one<{display_name:string;bio:string;has_photo:number}>(c,'SELECT u.display_name,u.bio,EXISTS(SELECT 1 FROM profile_photos p WHERE p.user_id=u.id) AS has_photo FROM users u WHERE u.id=? AND u.active=1 AND u.profile_public=1',idOf(c.req.param('id')));
 if(!u)return error(c,'공개 프로필이 없습니다.',404);
 const posts=await all<ActivityItem>(c,memberPostsSql,idOf(c.req.param('id')),Number.MAX_SAFE_INTEGER,level(c),level(c));
 return page(c,u.display_name+' 님의 프로필',(u.has_photo?photoMarkup(idOf(c.req.param('id'))):anonymousAvatar(72))+'<div class="post-body">'+e(u.bio||'등록된 자기소개가 없습니다.')+'</div><h2>최근 공개 게시글</h2>'+activityTable(posts.slice(0,20))+(viewer(c)&&viewer(c)!.id!==idOf(c.req.param('id'))?link('/account/messages/new?member='+idOf(c.req.param('id')),'쪽지 보내기','btn secondary'):''));
});
app.get('/account/scraps',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const before=idOf(c.req.query('before'))||Number.MAX_SAFE_INTEGER;
 // Authorisation is re-evaluated when saved entries are listed, not only when they were saved.
 const rows=await all<{id:number;title:string;slug:string;name:string}>(c,'SELECT p.id,p.title,b.slug,b.name FROM scraps s JOIN posts p ON p.id=s.post_id JOIN boards b ON b.id=p.board_id WHERE s.user_id=? AND s.post_id<? AND p.deleted=0 AND (?=1 OR (b.enabled=1 AND b.list_level<=? AND b.read_level<=? AND (p.secret=0 OR p.author_id=?))) AND '+groupGate('b.group_id','?','?=1')+' ORDER BY s.post_id DESC LIMIT 31',v.id,before,isAdmin(c)?1:0,level(c),level(c),v.id,isAdmin(c)?1:0,v.id);
 const show=rows.slice(0,30);
 return page(c,'스크랩',table(['게시판','제목','관리'],show.map(x=>[e(x.name),link('/board/'+x.slug+'/post/'+x.id,x.title),form('/account/scraps/'+x.id+'/remove',token(c),button('해제'))]))+'<div class="pagination">'+(before!==Number.MAX_SAFE_INTEGER?link('/account/scraps','처음'):'')+(rows.length>30?link('/account/scraps?before='+show[show.length-1].id,'다음'):'')+'</div>'+form('/account/scraps/cleanup',token(c),button('접근 불가능한 스크랩 정리')));
});
app.post('/account/scraps/:id/remove',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 await run(c,'DELETE FROM scraps WHERE user_id=? AND post_id=?',v.id,idOf(c.req.param('id')));
 return redir(c,'/account/scraps');
});
app.post('/account/scraps/cleanup',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 await run(c,'DELETE FROM scraps WHERE user_id=? AND NOT EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.id=scraps.post_id AND p.deleted=0 AND (?=1 OR (b.enabled=1 AND b.list_level<=? AND b.read_level<=? AND (p.secret=0 OR p.author_id=?))))',v.id,isAdmin(c)?1:0,level(c),level(c),v.id);
 return redir(c,'/account/scraps');
});

function fileSection(c:C,b:Board,p:Post,url:string,files:AttachmentListRow[],originals:ArchiveMediaRow[]=[]){
 const writable=!p.legacy_original||!!p.legacy_live;
 const manage=writable&&canManage(c,p)&&allow(c,b.write_level);
 const download=allow(c,b.download_level)&&!!p.download_unlocked;
 const list=attachmentRows(writable?files:[],originals,url,token(c),{download,manage,manageOriginal:manage&&!!p.legacy_live,heldAdmin:b.enabled===0&&isAdmin(c),postId:p.id});
 const purchase=allow(c,b.download_level)&&!p.download_unlocked&&(!!p.legacy_original||list.length>0)?purchaseForm(c,url,'download',p.download_cost):'';
 if(!list.length&&!purchase)return '';
 return '<h2>첨부파일</h2>'+purchase+(list.length?attachmentTable(list):'');
}
const uploadError=(c:C,message:string,status:400|403|404|409|429|503)=>c.json({ok:false,message},status);
function canComposeUpload(c:C,b:Board){return !!viewer(c)&&allow(c,b.list_level)&&allow(c,b.read_level)&&allow(c,b.write_level)&&allow(c,b.upload_level)&&b.upload_count>0;}
async function incomingUpload(c:C,b:Board){
 if(!c.env.FILES)return uploadError(c,'파일 저장소가 연결되지 않았습니다.',503);
 const sizeHeader=c.req.header('X-CB-File-Size')||'',encodedName=c.req.header('X-CB-File-Name')||'',length=c.req.header('Content-Length');
 const image=c.req.header('X-CB-Inline-Image')==='1';
 if(image&&!allow(c,b.download_level))return uploadError(c,'이미지 열람 권한이 없습니다.',403);
 if(c.req.header('Content-Type')!=='application/octet-stream'||!c.req.raw.body||!/^\d{1,8}$/.test(sizeHeader)||!encodedName||encodedName.length>2000)return uploadError(c,'파일 정보를 확인하세요.',400);
 const bytes=Number(sizeHeader);
 if(bytes<1||bytes>Math.min(image?MAX_IMAGE_BYTES:MAX_FILE_BYTES,b.upload_bytes)||(length!==undefined&&Number(length)!==bytes))return uploadError(c,'게시판의 파일 크기 제한 또는 실제 크기를 확인하세요.',400);
 let name:string;try{name=safeFileName(decodeURIComponent(encodedName));}catch{return uploadError(c,'파일명을 확인하세요.',400);}
 if(!await rate(c,'upload:'+viewer(c)!.id,30,3600))return uploadError(c,'업로드 요청이 너무 많습니다.',429);
 const raster=image?await readRaster(c.req.raw.body,bytes):null;
 if(image&&!raster)return c.json({ok:false,code:'raster_invalid',message:'PNG, JPEG, WebP 정지 이미지(최대 4096×4096, 5MB)만 사용할 수 있습니다.'},400);
 if(!await reserveOperation(c.env.DB,'A'))return uploadError(c,'저장소 업로드 요청 한도에 도달했습니다.',429);
 return {bytes,name,raster,source:c.req.raw.body!};
}
async function storeIncoming(c:C,key:string,upload:Exclude<Awaited<ReturnType<typeof incomingUpload>>,Response>){
 const {raster,source,bytes}=upload;
 const stored=raster?await c.env.FILES.put(key,raster.data,{storageClass:'Standard',httpMetadata:{contentType:raster.info.mime}}):await putAttachmentStream(c.env.FILES,key,source,bytes);
 if(!stored||stored.size!==bytes)throw Error('Attachment size mismatch');
}
app.get('/board/:slug/compose-uploads',async c=>{
 const b=await findBoard(c,c.req.param('slug')),v=viewer(c),id=composeId(c.req.query('compose_id')||'');
 if(!b||!v||!id||!canComposeUpload(c,b))return uploadError(c,'첨부 권한이 없습니다.',403);
 const rows=await composeUploads(c.env.DB,v.id,b.id,id);
 return c.json({items:rows.map(({id,name,bytes,image_mime})=>({id,name,bytes,image_mime}))});
});
app.post('/board/:slug/compose-uploads',async c=>{
 const b=await findBoard(c,c.req.param('slug')),v=viewer(c),id=composeId(c.req.header('X-CB-Compose')||'');
 if(!b||!v||!id||!canComposeUpload(c,b))return uploadError(c,'첨부 권한이 없습니다.',403);
 const upload=await incomingUpload(c,b);if(upload instanceof Response)return upload;
 const {bytes,name,raster}=upload,key='files/'+randomToken();
 let row:{id:number}|null;
 try{row=await one<{id:number}>(c,'INSERT INTO compose_uploads(compose_id,user_id,board_id,object_key,name,bytes,image_mime) VALUES(?,?,?,?,?,?,?) RETURNING id',id,v.id,b.id,key,name,bytes,raster?.info.mime??null);}
 catch(err){const message=storageLimitMessage(err);if(message)return uploadError(c,message,409);throw err;}
 if(!row)return uploadError(c,'파일 예약에 실패했습니다.',503);
 try{
  await storeIncoming(c,key,upload);
  const ready=await one(c,"UPDATE compose_uploads SET state='ready',updated_at=unixepoch() WHERE id=? AND state='pending' RETURNING id",row.id);
  if(!ready)return uploadError(c,'첨부 상태가 변경되었습니다.',409);
  return c.json({ok:true,id:row.id,name,bytes,image_mime:raster?.info.mime??null,...(raster?{location:composeMediaPath(row.id)}:{})},201);
 }catch{console.warn('CloudBoard compose upload failed; reservation retained');return uploadError(c,'업로드 실패. 임시 파일은 자동 정리됩니다.',503);}
});
app.post('/board/:slug/compose-uploads/:id/delete',async c=>{
 const b=await findBoard(c,c.req.param('slug')),v=viewer(c),compose=composeId(field(c,'compose_id')),id=idOf(c.req.param('id'));
 if(!b||!v||!compose||!id||!canComposeUpload(c,b))return uploadError(c,'첨부 권한이 없습니다.',403);
 const row=await one<ComposeUpload>(c,"UPDATE compose_uploads SET state='deleting',updated_at=unixepoch() WHERE id=? AND user_id=? AND board_id=? AND compose_id=? AND state='ready' RETURNING id,object_key",id,v.id,b.id,compose);
 if(!row)return uploadError(c,'첨부파일이 없거나 이미 삭제되었습니다.',404);
 try{await removeComposeUpload(c.env.DB,c.env.FILES,row.id,row.object_key);}catch{console.warn('CloudBoard compose deletion queued');}
 return c.json({ok:true});
});
app.get('/compose-media/:id',async c=>{
 const v=viewer(c),id=idOf(c.req.param('id'));if(!v||!id||c.req.header('Sec-Fetch-Site')==='cross-site'||!c.env.FILES)return c.text('Not found',404);
 const f=await one<ComposeUpload>(c,"SELECT s.id,s.object_key,s.bytes,s.image_mime FROM compose_uploads s JOIN boards b ON b.id=s.board_id JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.user_id=? AND s.state='ready' AND s.updated_at>unixepoch()-? AND s.image_mime IS NOT NULL AND u.active=1 AND (u.role='admin' OR (b.enabled=1 AND u.level>=max(b.list_level,b.read_level,b.write_level,b.upload_level,b.download_level) AND "+groupGate('b.group_id','u.id',"u.role='admin'")+"))",id,v.id,COMPOSE_TTL);
 if(!f||!rasterMime(f.image_mime))return c.text('Not found',404);
 if(!await reserveOperation(c.env.DB,'B'))return c.text('Request limit',429);
 const object=await readStoredFile(c.env.FILES,f.object_key,f.bytes,c.req.method==='HEAD',f.image_mime);if(!object)return c.text('Not found',404);
 return new Response(object.body,{headers:{'Content-Type':f.image_mime,'Content-Length':String(f.bytes),'Content-Disposition':'inline','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox",'X-Frame-Options':'DENY'}});
});
app.post('/board/:slug/post/:id/attachments',async c=>{
 const b=await findBoard(c,c.req.param('slug')),v=viewer(c);
 if(!b||!v||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level)||!allow(c,b.upload_level)||b.upload_count===0)return uploadError(c,'첨부 권한이 없습니다.',403);
 const p=await findPost(c,b,idOf(c.req.param('id')));
 if(!p||!canManage(c,p))return uploadError(c,'첨부 권한이 없습니다.',403);
 const upload=await incomingUpload(c,b);if(upload instanceof Response)return upload;
 const {bytes,name,raster}=upload,key='files/'+randomToken();
 let reservation:{id:number}|null;
 try{reservation=await reserveAttachment(c.env.DB,p.id,v.id,key,name,bytes,raster?.info.mime);}
 catch(err){const message=storageLimitMessage(err);if(message)return uploadError(c,message,409);throw err;}
 if(!reservation)return uploadError(c,'파일 예약에 실패했습니다.',503);
 try{
  await storeIncoming(c,key,upload);
  if(!await activateAttachment(c.env.DB,reservation.id))return uploadError(c,'게시글 상태가 변경되었습니다. 임시 파일은 자동 정리됩니다.',409);
  return c.json({ok:true,id:reservation.id,...(raster?{location:mediaPath(p.id,reservation.id),thumbnailEligible:!p.secret&&publicGalleryEnabled(b,(await settings(c)).points_enabled==='1')&&!!await one(c,'SELECT 1 FROM board_groups g WHERE g.id=? AND g.members_only=0',b.group_id)}:{})},201);
 }catch{console.warn('CloudBoard attachment upload failed; reservation retained');return uploadError(c,'업로드 실패. 임시 파일은 자동 정리됩니다.',503);}
});
app.post('/board/:slug/post/:id/attachments/:aid/thumbnail',async c=>{
 const v=viewer(c),post=idOf(c.req.param('id')),aid=idOf(c.req.param('aid')),raw=field(c,'thumbnail');
 if(!v||!post||!aid)return c.json({ok:false},403);
 const data=decodeThumbnail(raw);if(!data)return c.json({ok:false},400);
 if(!await rate(c,'thumbnail:'+v.id,30,3600)||!await rate(c,'thumbnail-site',200,86400))return c.json({ok:false},429);
 try{const result=await one(c,thumbnailPutSql,raw,data.byteLength,aid,post,c.req.param('slug'),v.id);return c.json({ok:!!result},result?201:409);}
 catch(err){if(String(err).includes('thumbnail_denied'))return c.json({ok:false},409);throw err;}
});
app.get('/thumbnail/:post/:aid',async c=>{
 if(c.req.header('Sec-Fetch-Site')==='cross-site')return c.text('Not found',404);
 const row=await one<{data_base64:string;bytes:number}>(c,thumbnailReadSql,idOf(c.req.param('aid')),idOf(c.req.param('post')));
 const data=row?decodeThumbnail(row.data_base64):null;
 if(!row||!data||data.byteLength!==row.bytes)return c.text('Not found',404);
 return new Response(data.buffer,{headers:{'Content-Type':'image/webp','Content-Length':String(data.byteLength),'Content-Disposition':'inline','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox",'X-Frame-Options':'DENY'}});
});
// One primary-key lookup checks current post, attachment and board permissions together.
app.get('/media/:post/:aid',async c=>{
 if(c.req.header('Sec-Fetch-Site')==='cross-site')return c.text('Not found',404);
 const post=idOf(c.req.param('post')),id=idOf(c.req.param('aid')),v=viewer(c);
 let f=await one<Attachment>(c,"WITH actor AS (SELECT ? AS uid,? AS admin) SELECT a.id,a.object_key,a.bytes,a.image_mime FROM attachments a JOIN posts p ON p.id=a.post_id JOIN boards b ON b.id=p.board_id CROSS JOIN actor WHERE a.id=? AND a.post_id=? AND a.state='active' AND a.image_mime IS NOT NULL AND p.deleted=0 AND (?=1 OR (b.enabled=1 AND b.list_level<=? AND b.read_level<=? AND b.download_level<=? AND (p.secret=0 OR p.author_id=?))) AND "+groupGate()+" AND "+accessGate('read')+" AND "+accessGate('download'),v?.id??0,isAdmin(c)?1:0,id,post,isAdmin(c)?1:0,level(c),level(c),level(c),v?.id??0);
 if(!f)f=await one<Attachment>(c,liveArchiveInlineSql,...liveArchiveArgs(c),post,id);
 if(!f)f=await one<Attachment>(c,archivePublicImageSql,archiveLevel(c),post,id);
 if(!f||!rasterMime(f.image_mime)||!c.env.FILES)return c.text('Not found',404);
 if(!await reserveOperation(c.env.DB,'B'))return c.text('Request limit',429);
 const object=await readStoredFile(c.env.FILES,f.object_key,f.bytes,c.req.method==='HEAD',f.image_mime!);
 if(!object)return c.text('Not found',404);
 return new Response(object.body,{headers:{'Content-Type':f.image_mime,'Content-Length':String(f.bytes),'Content-Disposition':'inline','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox",'X-Frame-Options':'DENY'}});
});
app.get('/archive-image/:post/:mid',async c=>{
 if(c.req.header('Sec-Fetch-Site')==='cross-site')return c.text('Not found',404);
 const post=idOf(c.req.param('post')),mid=idOf(c.req.param('mid'));
 const f=await one<{object_key:string;bytes:number;image_mime:string}>(c,liveArchiveBodyImageSql,...liveArchiveArgs(c),post,mid)??await one<{object_key:string;bytes:number;image_mime:string}>(c,isAdmin(c)?archiveAdminBodyImageSql:archivePublicBodyImageSql,isAdmin(c)?viewer(c)!.id:archiveLevel(c),post,mid);
 if(!f||!rasterMime(f.image_mime)||!c.env.FILES)return c.text('Not found',404);
 if(!await reserveOperation(c.env.DB,'B'))return c.text('Request limit',429);
 const object=await readStoredFile(c.env.FILES,f.object_key,f.bytes,c.req.method==='HEAD');
 if(!object)return c.text('Not found',404);
 return new Response(object.body,{headers:{'Content-Type':f.image_mime,'Content-Length':String(f.bytes),'Content-Disposition':'inline','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox",'X-Frame-Options':'DENY'}});
});
app.get('/board/:slug/post/:id/attachments/:aid',async c=>{
 const f=await one<DownloadRow>(c,downloadReadSql,viewer(c)?.id??0,isAdmin(c)?1:0,level(c),c.req.param('slug'),idOf(c.req.param('id')),idOf(c.req.param('aid')));
 if(!f||f.failure==='board')return error(c,'다운로드 권한이 없습니다.',403);
 if(f.failure==='post'){
  const moved=await one<{slug:string;id:number}>(c,liveMovedPostSql,...liveArchiveArgs(c),c.req.param('slug'),idOf(c.req.param('id')));
  if(moved&&moved.slug!==c.req.param('slug'))return c.redirect('/board/'+moved.slug+'/post/'+moved.id+'/attachments/'+idOf(c.req.param('aid')),302);
  return error(c,'게시글이 없습니다.',404);
 }
 if(f.failure==='download')return error(c,'첨부파일 이용 승인이 필요합니다.',403);
 if(f.failure||f.id===null||f.post_id===null||f.object_key===null||f.name===null||f.bytes===null)return error(c,'첨부파일이 없습니다.',404);
 if(!c.env.FILES)return error(c,'파일 저장소가 연결되지 않았습니다.',500);
 if(!await reserveOperation(c.env.DB,'B'))return error(c,'저장소 다운로드 요청 한도에 도달했습니다.',429);
 const object=await readStoredFile(c.env.FILES,f.object_key,f.bytes,c.req.method==='HEAD');
 if(!object)return error(c,'파일을 사용할 수 없습니다.',404);
 if(f.count_download&&c.req.method==='GET'){c.executionCtx.waitUntil(run(c,recordDownloadSql,f.id,f.post_id).catch(()=>console.warn('CloudBoard download aggregation failed')));}
 return new Response(object.body,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':disposition(f.name),'Content-Length':String(f.bytes),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
});
app.get('/board/:slug/post/:id/archive/:mid',async c=>{
 if(c.req.header('Sec-Fetch-Site')==='cross-site')return c.text('Not found',404);
 const f=await one<{name:string;bytes:number;object_key:string}>(c,liveArchiveMediaSql,...liveArchiveArgs(c),c.req.param('slug'),idOf(c.req.param('id')),idOf(c.req.param('mid')))??await one<{name:string;bytes:number;object_key:string}>(c,archivePublicMediaSql,archiveLevel(c),c.req.param('slug'),idOf(c.req.param('id')),idOf(c.req.param('mid')));
 if(!f||!c.env.FILES)return c.text('Not found',404);
 if(!await reserveOperation(c.env.DB,'B'))return c.text('Request limit',429);
 const object=await readStoredFile(c.env.FILES,f.object_key,f.bytes,c.req.method==='HEAD');
 if(!object)return c.text('Not found',404);
 return new Response(object.body,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':disposition(f.name),'Content-Length':String(f.bytes),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox",'X-Frame-Options':'DENY'}});
});
app.post('/board/:slug/post/:id/archive/:mid/:action',async c=>{
 const b=await findBoard(c,c.req.param('slug')),v=viewer(c),action=c.req.param('action'),description=field(c,'description').trim();
 if(!['description','delete','restore'].includes(action)||description.length>200)return error(c,'첨부 파일 정보를 확인하세요.',400);
 if(!b||!v||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'수정 권한이 없습니다.',403);
 const p=await findPost(c,b,idOf(c.req.param('id')));
 if(!p||!p.legacy_live||!canManage(c,p))return error(c,'수정 권한이 없습니다.',403);
 if(!await rate(c,'archive-file-edit:'+v.id,60,3600))return error(c,'요청이 너무 많습니다.',429);
 try{
  const r=await one(c,legacyFileEditSql,v.id,description,action==='delete'?1:0,idOf(c.req.param('mid')),p.id,action==='description'?1:0,action==='description'?0:1);
  if(!r)return error(c,'첨부파일이 없습니다.',404);
 }catch(err){if(String(err).includes('legacy_file_edit_denied'))return error(c,'수정 권한이 없습니다.',403);throw err;}
 return redir(c,'/board/'+b.slug+'/post/'+p.id);
});
app.post('/board/:slug/post/:id/attachments/:aid/description',async c=>{
 const b=await findBoard(c,c.req.param('slug')),v=viewer(c),description=field(c,'description').trim();
 if(!b||!v||description.length>200||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'첨부 설명 수정 조건을 확인하세요.',403);
 const p=await findPost(c,b,idOf(c.req.param('id')));if(!p||!canManage(c,p))return error(c,'수정 권한이 없습니다.',403);
 if(!await rate(c,'attachment-description:'+v.id,60,3600))return error(c,'요청이 너무 많습니다.',429);
 const r=await one(c,"UPDATE attachments SET description=? WHERE id=? AND post_id=? AND state='active' AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l WHERE l.attachment_id=attachments.id) AND EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=? WHERE p.id=attachments.post_id AND p.board_id=? AND p.deleted=0 AND u.active=1 AND (u.role='admin' OR (p.author_id=u.id AND b.enabled=1 AND "+groupGate('b.group_id','u.id',"u.role='admin'")+" AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level))) RETURNING id",description,idOf(c.req.param('aid')),p.id,v.id,b.id);
 if(!r)return error(c,'첨부파일을 수정할 수 없습니다.',409);
 return redir(c,'/board/'+b.slug+'/post/'+p.id);
});
app.post('/board/:slug/post/:id/attachments/:aid/delete',async c=>{
 const b=await findBoard(c,c.req.param('slug'));if(!b||!allow(c,b.list_level)||!allow(c,b.read_level)||!allow(c,b.write_level))return error(c,'삭제 권한이 없습니다.',403);
 const p=await findPost(c,b,idOf(c.req.param('id')));if(!p||!canManage(c,p))return error(c,'삭제 권한이 없습니다.',403);
 const f=await one<Attachment>(c,"UPDATE attachments SET state='deleting',updated_at=unixepoch() WHERE id=? AND post_id=? AND state='active' AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l WHERE l.attachment_id=attachments.id) AND EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.id=attachments.post_id AND "+groupGate('b.group_id','?','?=1')+") RETURNING *",idOf(c.req.param('aid')),p.id,isAdmin(c)?1:0,viewer(c)!.id);
 if(!f)return error(c,'첨부파일이 없습니다.',404);
 try{await deleteAttachment(c.env.DB,c.env.FILES,f.id,f.object_key);}catch{console.warn('CloudBoard attachment deletion queued for retry');}
 return redir(c,'/board/'+b.slug+'/post/'+p.id);
});

// Private communications: all queries are scoped to the authenticated participant.
type MessageRow={id:number;subject:string;body:string;sender_id:number;recipient_id:number;peer:string;read_at:number|null;created_at:number;expires_at:number};
const messageUrl=(box:MailBox,before?:number)=>'/account/messages?box='+box+(before?'&before='+before:'');
function messageNav(box:MailBox){return '<div class="message-navigation"><nav class="board-sort" aria-label="쪽지함">'+['inbox','sent'].map(name=>'<a href="'+e(messageUrl(name as MailBox))+'"'+(box===name?' class="btn active" aria-current="page"':' class="btn secondary"')+'>'+ (name==='inbox'?'받은 쪽지':'보낸 쪽지')+'</a>').join('')+'</nav><div class="inline">'+link('/account/communications','수신 설정·차단','btn secondary')+link('/account/messages/new','쪽지 보내기','btn')+'</div></div>';}
app.get('/account/messages',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const box=mailBox(c.req.query('box')),before=idOf(c.req.query('before'))||Number.MAX_SAFE_INTEGER,unread=c.req.query('unread')==='1'&&box==='inbox';
 const rows=await all<MessageRow>(c,'SELECT m.id,m.subject,m.read_at,m.created_at,u.display_name AS peer FROM messages m JOIN users u ON u.id=m.'+(box==='sent'?'recipient_id':'sender_id')+' WHERE m.'+mailCondition(box).replace(' AND ',' AND m.')+' AND m.id<? AND m.expires_at>unixepoch()'+(unread?' AND m.read_at IS NULL':'')+' ORDER BY m.id DESC LIMIT 31',v.id,before);
 const shown=rows.slice(0,30),url=(n?:number)=>messageUrl(box,n)+(unread?'&unread=1':'');
 return page(c,box==='sent'?'보낸 쪽지':'받은 쪽지',messageNav(box)+'<p class="muted">쪽지는 최대 90일간 보관되며, 받은 쪽지와 보낸 쪽지는 각각 500개까지 저장됩니다.</p>'+(box==='inbox'?link(messageUrl(box)+(unread?'':'&unread=1'),unread?'전체 쪽지':'읽지 않은 쪽지만 보기','btn secondary'):'')+table(['상태','제목',box==='sent'?'받는 사람':'보낸 사람','날짜'],shown.map(m=>[box==='sent'?'발송':m.read_at?'읽음':'새 쪽지',link('/account/messages/'+m.id+'?box='+box,m.subject),e(m.peer),fmtDate(m.created_at)]))+'<div class="pagination">'+(before!==Number.MAX_SAFE_INTEGER?link(url(),'처음'):'')+(rows.length>30?link(url(shown[shown.length-1].id),'다음'):'')+'</div>');
});
app.get('/account/messages/new',async c=>{
 if(!viewer(c))return error(c,'로그인이 필요합니다.',403);
 if((await settings(c)).messages_enabled!=='1')return error(c,'쪽지 발송이 중지되어 있습니다.',403);
 const v=viewer(c)!,member=idOf(c.req.query('member')),reply=idOf(c.req.query('reply'));
 if(member&&reply)return error(c,'받는 회원을 확인하세요.');
 const target=member?await one<{display_name:string}>(c,'SELECT display_name FROM users WHERE id=? AND profile_public=1 AND active=1 AND id<>?',member,v.id):reply?await one<{display_name:string}>(c,'SELECT u.display_name FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.id=? AND m.recipient_id=? AND m.recipient_deleted=0 AND m.expires_at>unixepoch() AND u.active=1',reply,v.id):null;
 if((member||reply)&&!target)return error(c,'받는 회원을 확인할 수 없습니다.',404);
 const recipientField=target?'<p>받는 회원: '+e(target.display_name)+'</p><input type="hidden" name="'+(member?'member_id':'reply_id')+'" value="'+(member||reply)+'">':input('받는 회원 아이디','recipient',cut(c.req.query('to')||'',24),'text','required maxlength="24" autocomplete="off"');
 return page(c,'쪽지 보내기',messageNav('inbox')+form('/account/messages/new',token(c),'<input type="hidden" name="request_id" value="'+randomToken()+'">'+recipientField+input('제목','subject','','text','required maxlength="100"')+area('내용','body','','required maxlength="2000"')+button('보내기')));
});
app.post('/account/messages/new',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const recipient=field(c,'recipient').trim().toLowerCase(),subject=field(c,'subject').trim(),body=field(c,'body').trim(),request=field(c,'request_id');
 const member=idOf(field(c,'member_id')),reply=idOf(field(c,'reply_id'));
 if(Number(!!member)+Number(!!reply)+Number(!!recipient)!==1||(!member&&!reply&&!validUsername(recipient))||!subject||subject.length>100||!body||body.length>2000||!/^[a-f0-9]{64}$/.test(request))return error(c,'받는 회원과 쪽지 내용을 확인하세요.');
 if(!await rate(c,'message-hour:'+v.id,20,3600)||!await rate(c,'message-day:'+v.id,100,86400))return error(c,'쪽지 발송 요청이 너무 많습니다.',429);
 const key='message:'+v.id+':'+request;
 try{
  const condition=member?'u.id=? AND u.profile_public=1':reply?'u.id=(SELECT sender_id FROM messages WHERE id=? AND recipient_id=? AND recipient_deleted=0 AND expires_at>unixepoch())':'u.username=?';
  const lookup=member?[member]:reply?[reply,v.id]:[recipient];
  const row=await one<{id:number}>(c,"INSERT INTO messages(sender_id,recipient_id,request_key,subject,body) SELECT ?,u.id,?,?,? FROM users u WHERE "+condition+" AND u.active=1 AND u.id<>? AND NOT EXISTS(SELECT 1 FROM messages WHERE request_key=?) RETURNING id",v.id,key,subject,body,...lookup,v.id,key);
  if(!row)return error(c,'쪽지를 보낼 수 없거나 이미 처리된 요청입니다.',409);
 }catch(err){const msg=messageFailure(err);if(msg)return error(c,msg,409);throw err;}
 return redir(c,messageUrl('sent'));
});
async function messageTarget(c:C,box:MailBox){
 const v=viewer(c);if(!v)return null;
 return one<MessageRow>(c,'SELECT m.id,m.subject,m.body,m.sender_id,m.recipient_id,m.read_at,m.created_at,m.expires_at,u.display_name AS peer FROM messages m JOIN users u ON u.id=m.'+(box==='sent'?'recipient_id':'sender_id')+' WHERE m.id=? AND m.'+mailCondition(box).replace(' AND ',' AND m.')+' AND m.expires_at>unixepoch()',idOf(c.req.param('id')),v.id);
}
app.get('/account/messages/:id',async c=>{
 if(!viewer(c))return error(c,'로그인이 필요합니다.',403);
 const box=mailBox(c.req.query('box')),m=await messageTarget(c,box);if(!m)return error(c,'쪽지를 찾을 수 없습니다.',404);
 const path='/account/messages/'+m.id,hidden='<input type="hidden" name="box" value="'+box+'">';
 return page(c,m.subject,'<p class="muted">'+(box==='sent'?'받는 사람: ':'보낸 사람: ')+e(m.peer)+' · '+fmtDate(m.created_at)+' · 보관 기한 '+fmtDate(m.expires_at)+'</p><div class="post-body">'+e(m.body)+'</div><div class="inline">'+(box==='inbox'&&!m.read_at?form(path+'/read',token(c),button('읽음 표시')):'')+(box==='inbox'?link('/account/messages/new?reply='+m.id,'답장','btn secondary')+form(path+'/block',token(c),button('이 회원 차단')):'')+form(path+'/delete',token(c),hidden+button('내 보관함에서 삭제'))+link(messageUrl(box),'목록','btn secondary')+'</div>');
});
app.post('/account/messages/:id/read',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const r=await one<{id:number}>(c,'UPDATE messages SET read_at=COALESCE(read_at,unixepoch()) WHERE id=? AND recipient_id=? AND recipient_deleted=0 AND expires_at>unixepoch() RETURNING id',idOf(c.req.param('id')),v.id);
 if(!r)return error(c,'쪽지를 찾을 수 없습니다.',404);
 return redir(c,'/account/messages/'+r.id);
});
app.post('/account/messages/:id/delete',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const box=mailBox(field(c,'box')),column=box==='sent'?'sender_deleted':'recipient_deleted';
 const r=await one<{id:number}>(c,'UPDATE messages SET '+column+'=1 WHERE id=? AND '+mailCondition(box)+' AND expires_at>unixepoch() RETURNING id',idOf(c.req.param('id')),v.id);
 if(!r)return error(c,'쪽지를 찾을 수 없습니다.',404);
 return redir(c,messageUrl(box));
});
app.post('/account/messages/:id/block',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const m=await messageTarget(c,'inbox');if(!m)return error(c,'쪽지를 찾을 수 없습니다.',404);
 if(!await rate(c,'message-block:'+v.id,30,3600))return error(c,'차단 요청이 너무 많습니다.',429);
 try{await run(c,'INSERT INTO message_blocks(user_id,blocked_user_id) VALUES (?,?) ON CONFLICT DO NOTHING',v.id,m.sender_id);}
 catch(err){const msg=messageFailure(err);if(msg)return error(c,msg,409);throw err;}
 return redir(c,'/account/communications');
});
app.get('/account/communications',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const [u,blocks]=await Promise.all([one<{receive_messages:number;receive_notifications:number}>(c,'SELECT receive_messages,receive_notifications FROM users WHERE id=? AND active=1',v.id),all<{id:number;username:string;display_name:string}>(c,'SELECT u.id,u.username,u.display_name FROM message_blocks b JOIN users u ON u.id=b.blocked_user_id WHERE b.user_id=? ORDER BY b.blocked_user_id LIMIT 100',v.id)]);
 if(!u)return error(c,'회원정보가 없습니다.',403);
 return page(c,'쪽지·알림 설정',form('/account/communications',token(c),checkOption('쪽지 수신 허용','receive_messages',u.receive_messages)+checkOption('댓글·답글 알림 수신','receive_notifications',u.receive_notifications)+button('저장'))+'<h2>차단 회원</h2><p class="muted">받은 쪽지와 열람 가능한 게시글·댓글에서 회원을 차단할 수 있습니다. 차단하면 서로 새 쪽지를 보낼 수 없습니다.</p>'+table(['회원','관리'],blocks.map(x=>[e(x.display_name)+' ('+e(x.username)+')',form('/account/communications/unblock',token(c),'<input type="hidden" name="user_id" value="'+x.id+'">'+button('차단 해제'))])));
});
app.post('/account/communications',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 if(!await rate(c,'communication-pref:'+v.id,20,3600))return error(c,'설정 요청이 너무 많습니다.',429);
 const mail=field(c,'receive_messages'),notify=field(c,'receive_notifications');
 if(!['0','1'].includes(mail)||!['0','1'].includes(notify))return error(c,'수신 설정을 확인하세요.');
 await run(c,'UPDATE users SET receive_messages=?,receive_notifications=? WHERE id=? AND active=1',Number(mail),Number(notify),v.id);
 return redir(c,'/account/communications');
});
app.post('/account/communications/unblock',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 await run(c,'DELETE FROM message_blocks WHERE user_id=? AND blocked_user_id=?',v.id,idOf(field(c,'user_id')));
 return redir(c,'/account/communications');
});
type NotificationRow={id:number;kind:string;read_at:number|null;created_at:number;post_id:number|null;comment_id:number|null;slug:string|null;title:string|null};
function notificationRows(c:C,id?:number,before=Number.MAX_SAFE_INTEGER,unread=false){
 const v=viewer(c)!;
 // Do not return a title or post ID when the current viewer has lost access.
 return all<NotificationRow>(c,"SELECT n.id,n.kind,n.read_at,n.created_at,p.id AS post_id,CASE WHEN p.id IS NOT NULL THEN co.id ELSE NULL END AS comment_id,CASE WHEN p.id IS NOT NULL THEN b.slug ELSE NULL END AS slug,p.title FROM notifications n LEFT JOIN comments co ON co.id=n.comment_id AND co.deleted=0 LEFT JOIN boards b ON b.id=(SELECT board_id FROM posts WHERE id=co.post_id) LEFT JOIN posts p ON p.id=co.post_id AND p.deleted=0 AND (?=1 OR (b.enabled=1 AND b.list_level<=? AND b.read_level<=? AND (p.secret=0 OR p.author_id=?))) AND "+groupGate('b.group_id','?','?=1')+" AND "+commentVisible('co','p','n.user_id','0')+" WHERE n.user_id=? AND n.expires_at>unixepoch()"+(id?' AND n.id=?':' AND n.id<?')+(unread?' AND n.read_at IS NULL':'')+' ORDER BY n.id DESC LIMIT '+(id?1:31),isAdmin(c)?1:0,level(c),level(c),v.id,isAdmin(c)?1:0,v.id,v.id,id||before);
}
app.get('/account/notifications',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const before=idOf(c.req.query('before'))||Number.MAX_SAFE_INTEGER,unread=c.req.query('unread')==='1';
 const rows=await notificationRows(c,undefined,before,unread),shown=rows.slice(0,30),url=(n?:number)=>'/account/notifications?'+new URLSearchParams({...(unread?{unread:'1'}:{}),...(n?{before:String(n)}:{})});
 return page(c,'알림','<div class="inline">'+link(unread?'/account/notifications':'/account/notifications?unread=1',unread?'전체 알림':'읽지 않은 알림','btn secondary')+form('/account/notifications/read-all',token(c),button('모두 읽음'))+link('/account/communications','수신 설정','btn secondary')+'</div><p class="muted">최근 30일, 최대 200개까지 보관됩니다. 열람할 수 없는 게시글은 제목을 표시하지 않습니다.</p>'+table(['상태','알림','날짜','관리'],shown.map(n=>[n.read_at?'읽음':'새 알림',n.post_id?e(n.kind==='reply'?'답글':'댓글')+' · '+e(n.title):'더 이상 볼 수 없는 알림',fmtDate(n.created_at),'<div class="inline">'+(n.post_id?form('/account/notifications/'+n.id+'/open',token(c),button('보기')):'')+form('/account/notifications/'+n.id+'/delete',token(c),button('삭제'))+'</div>']))+'<div class="pagination">'+(before!==Number.MAX_SAFE_INTEGER?link(url(),'처음'):'')+(rows.length>30?link(url(shown[shown.length-1].id),'다음'):'')+'</div>');
});
app.post('/account/notifications/read-all',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 await run(c,'UPDATE notifications SET read_at=unixepoch() WHERE user_id=? AND read_at IS NULL AND expires_at>unixepoch()',v.id);
 return redir(c,'/account/notifications');
});
app.post('/account/notifications/:id/open',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const id=idOf(c.req.param('id'));if(!id)return error(c,'알림이 없습니다.',404);
 const [n]=await notificationRows(c,id);
 if(!n)return error(c,'알림이 없습니다.',404);
 await run(c,'UPDATE notifications SET read_at=COALESCE(read_at,unixepoch()) WHERE id=? AND user_id=?',n.id,v.id);
 return redir(c,n.post_id&&n.comment_id&&n.slug?'/board/'+n.slug+'/post/'+n.post_id+'?comments_after='+Math.max(0,n.comment_id-1)+'#comment-'+n.comment_id:'/account/notifications');
});
app.post('/account/notifications/:id/delete',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 const row=await one<{id:number}>(c,'DELETE FROM notifications WHERE id=? AND user_id=? RETURNING id',idOf(c.req.param('id')),v.id);
 if(!row)return error(c,'알림이 없습니다.',404);
 return redir(c,'/account/notifications');
});

app.get('/account/withdraw',c=>{
 const v=viewer(c);if(!v||v.role!=='member')return error(c,'일반 회원만 이용할 수 있습니다.',403);
 return page(c,'회원 탈퇴 요청','<p class="notice">탈퇴 요청 즉시 모든 로그인 세션이 종료되고 계정이 비활성화됩니다. 30일 이내 기존 비밀번호로 복구할 수 있습니다. 글·댓글·포인트 및 계정 정보는 자동 삭제하지 않으며, 영구 삭제는 별도의 운영 정책이 필요합니다.</p>'+form('/account/withdraw',token(c),input('현재 비밀번호','current','','password','required autocomplete="current-password" maxlength="128"')+'<label><input type="checkbox" name="confirm" value="1" required> 위 내용을 확인했고 탈퇴를 요청합니다.</label>'+button('탈퇴 요청')));
});
app.post('/account/withdraw',async c=>{
 const v=viewer(c);if(!v||v.role!=='member')return error(c,'일반 회원만 이용할 수 있습니다.',403);
 const current=field(c,'current');
 if(!current||current.length>128||field(c,'confirm')!=='1')return error(c,'탈퇴 확인 및 비밀번호를 입력하세요.');
 if(!await rate(c,'withdraw:'+v.id,5,900))return error(c,'요청이 너무 많습니다.',429);
 const u=await one<{password_hash:string}>(c,"SELECT password_hash FROM users WHERE id=? AND active=1 AND role='member' AND withdrawn_at IS NULL",v.id);
 if(!u||!await verifyPassword(current,u.password_hash))return error(c,'현재 비밀번호를 확인하세요.',403);
 const session=getCookie(c,'cb_session');
 if(!session)return error(c,'다시 로그인하세요.',403);
 const r=await one<{id:number}>(c,"UPDATE users SET active=0,withdrawn_at=unixepoch(),recovery_blocked=0 WHERE id=? AND role='member' AND active=1 AND withdrawn_at IS NULL AND password_hash=? AND EXISTS(SELECT 1 FROM sessions WHERE user_id=users.id AND token_hash=? AND expires_at>unixepoch()) RETURNING id",v.id,u.password_hash,await digest(session));
 if(!r)return error(c,'계정 상태가 변경되었습니다.',409);
 deleteCookie(c,'cb_session',{path:'/',secure:secure(c),sameSite:'Lax'});cookie(c,'cb_csrf',randomToken(),SESSION_TTL);
 return redir(c,'/account/withdrawn');
});
app.get('/account/withdrawn',c=>page(c,'탈퇴 요청 안내','<p>정상 처리된 탈퇴 요청은 계정이 비활성화됩니다. 계정 정보는 보존되며 30일 이내 복구할 수 있습니다.</p>'+link('/account/recover','계정 복구','btn secondary')));
app.get('/account/recover',c=>{
 if(viewer(c))return error(c,'로그아웃 후 이용하세요.',403);
 return page(c,'탈퇴 계정 복구','<p class="muted">본인이 탈퇴를 요청한 일반 회원만 30일 이내 복구할 수 있습니다. 관리자 차단 계정과 복구 제한 계정은 대상이 아닙니다.</p>'+form('/account/recover',token(c),input('아이디 또는 이메일','account','','text','required autocomplete="username" maxlength="254"')+input('기존 비밀번호','password','','password','required autocomplete="current-password" maxlength="128"')+challengeMarkup(c.env,'recover')+button('복구 요청')));
});
app.post('/account/recover',async c=>{
 if(viewer(c))return error(c,'로그아웃 후 이용하세요.',403);
 const account=cut(field(c,'account'),254).toLowerCase(),password=field(c,'password');
 if(!account||!password||password.length>128)return error(c,'계정 정보를 확인하세요.');
 if(!await rate(c,'login:ip:'+ip(c),30)||!await rate(c,'login:account:'+account,8))return error(c,'요청이 너무 많습니다.',429);
 if(!await challenge(c,'recover'))return error(c,'보안 인증에 실패했습니다.',403);
 const u=await one<User>(c,'SELECT id,password_hash,role,active,withdrawn_at,recovery_blocked FROM users WHERE username=? OR email=?',account,account);
 const good=await verifyPassword(password,u?.password_hash||FAKE_PASSWORD);
 if(!u||!good||u.role!=='member'||u.active||u.withdrawn_at===null||u.recovery_blocked||u.withdrawn_at+RECOVERY_SECONDS<=now())return error(c,'복구할 수 없는 계정이거나 정보가 일치하지 않습니다.',403);
 const r=await one<{id:number}>(c,"UPDATE users SET active=1,withdrawn_at=NULL WHERE id=? AND role='member' AND active=0 AND withdrawn_at=? AND withdrawn_at+2592000>unixepoch() AND recovery_blocked=0 AND password_hash=? RETURNING id",u.id,u.withdrawn_at,u.password_hash);
 if(!r)return error(c,'복구할 수 없는 계정이거나 정보가 일치하지 않습니다.',403);
 return redir(c,'/login');
});
app.get('/account/email',async c=>{
 const v=viewer(c);if(!v||v.role!=='member')return error(c,'일반 회원만 이용할 수 있습니다.',403);
 const u=await one<{email:string;email_verified_at:number|null}>(c,'SELECT email,email_verified_at FROM users WHERE id=? AND active=1',v.id);
 if(!u)return error(c,'회원정보가 없습니다.',403);
 return page(c,'이메일 인증','<p>등록 이메일: '+e(u.email)+'</p>'+(u.email_verified_at?'<p>인증 완료 · '+fmtDate(u.email_verified_at)+'</p>':!mailReady(await effectiveMail(c))?'<p class="notice">현재 이메일 발송 서비스가 연결되지 않았습니다. 인증은 아직 사용할 수 없습니다.</p>':'<p class="muted">인증 코드는 등록된 이메일로만 발송되며 15분 동안 유효합니다.</p>'+form('/account/email/request',token(c),button('인증 코드 발송'))+form('/account/email/confirm',token(c),input('이메일 인증 코드','code','','text','required minlength="64" maxlength="64" autocomplete="off"')+button('인증 확인'))));
});
app.post('/account/email/request',async c=>{
 const v=viewer(c);if(!v||v.role!=='member'||!mailReady(await effectiveMail(c)))return error(c,'이메일 인증을 사용할 수 없습니다.',403);
 if(!await rate(c,'email-send:'+v.id,3,3600)||!await rate(c,'email-send-ip:'+ip(c),20,3600)||!await rate(c,'email-send-global',100,86400))return error(c,'인증 요청이 너무 많습니다.',429);
 const u=await one<{id:number;email:string}>(c,"SELECT id,email FROM users WHERE id=? AND active=1 AND role='member' AND email_verified_at IS NULL",v.id);
 if(!u||!await issueEmailChallenge(await effectiveMail(c),c.env.DB,u))return error(c,'인증 메일을 발송하지 못했습니다.',409);
 return page(c,'인증 코드 발송','<p>인증 메일 발송 요청을 처리했습니다. 이메일을 확인하세요.</p>'+link('/account/email','코드 입력','btn secondary'));
});
app.post('/account/email/confirm',async c=>{
 const v=viewer(c);if(!v||v.role!=='member'||!mailReady(await effectiveMail(c)))return error(c,'이메일 인증을 사용할 수 없습니다.',403);
 if(!await rate(c,'email-confirm:'+v.id,10,900))return error(c,'인증 요청이 너무 많습니다.',429);
 if(!await confirmEmailChallenge(c.env.DB,v.id,field(c,'code').trim()))return error(c,'인증 코드가 올바르지 않거나 만료되었습니다.',409);
 await tryRecoverLegacyMember(c.env,v.id);
 return redir(c,'/account/email');
});

app.get('/account/password',c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 return page(c,v.role==='admin'?'관리자 계정 변경':'비밀번호 변경',form('/account/password',token(c),(v.role==='admin'?input('새 관리자 아이디','username',v.username,'text','required minlength="3" maxlength="24" autocomplete="username"'):'')+input('현재 비밀번호','current','','password','required autocomplete="current-password" maxlength="128"')+input('새 비밀번호 (8자 이상)','password','','password','required minlength="8" maxlength="128" autocomplete="new-password"')+input('새 비밀번호 확인','confirm','','password','required minlength="8" maxlength="128" autocomplete="new-password"')+button('변경 및 모든 세션 로그아웃')));
});
app.post('/account/password',async c=>{
 const v=viewer(c);if(!v)return error(c,'로그인이 필요합니다.',403);
 if(!await rate(c,'password:'+v.id,5,900))return error(c,'요청이 너무 많습니다.',429);
 const current=field(c,'current'),password=field(c,'password');
 if(!current||current.length>128||!validPassword(password)||password!==field(c,'confirm')||current===password)return error(c,'비밀번호를 확인하세요.');
 const u=await one<{password_hash:string;username:string;role:string}>(c,'SELECT password_hash,username,role FROM users WHERE id=? AND active=1',v.id);
 if(!u||!await verifyPassword(current,u.password_hash))return error(c,'현재 비밀번호를 확인하세요.',403);
 const requested=field(c,'username').trim().toLowerCase();
 if(u.role!=='admin'&&requested&&requested!==u.username)return error(c,'아이디 변경 권한이 없습니다.',403);
 const username=u.role==='admin'&&requested?requested:u.username;
 if(!validUsername(username))return error(c,'아이디 형식을 확인하세요.',400);
 const next=await hashPassword(password);
 const result=await c.env.DB.batch([stmt(c,'UPDATE users SET username=?,password_hash=? WHERE id=? AND active=1 AND role=? AND username=? AND password_hash=? AND NOT EXISTS(SELECT 1 FROM users AS other WHERE other.username=? AND other.id<>?) RETURNING id',username,next,v.id,u.role,u.username,u.password_hash,username,v.id),stmt(c,'DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)',v.id,v.id,next)]);
 if(!result[0].results.length)return error(c,'사용 중인 아이디이거나 계정 상태가 변경되었습니다. 다시 시도하세요.',409);
 deleteCookie(c,'cb_session',{path:'/',secure:secure(c),sameSite:'Lax'});cookie(c,'cb_csrf',randomToken(),SESSION_TTL);return redir(c,'/login');
});

app.use('/admin/*',async(c,next)=>{if(!isAdmin(c))return error(c,'관리자만 접근할 수 있습니다.',403);await next();});
app.get('/admin/posts/:post/original-file/:media',async c=>{
 const v=viewer(c),post=idOf(c.req.param('post')),media=idOf(c.req.param('media'));
 if(!v||!isAdmin(c)||!post||!media||c.req.header('Sec-Fetch-Site')==='cross-site')return c.text('Not found',404);
 const f=await one<{name:string;bytes:number;object_key:string}>(c,liveArchiveAdminMediaSql,...liveArchiveArgs(c),post,media)??await one<{name:string;bytes:number;object_key:string}>(c,archiveMediaGetSql,v.id,post,media);
 if(!f||!c.env.FILES)return c.text('Not found',404);
 if(!await reserveOperation(c.env.DB,'B'))return c.text('Request limit',429);
 const object=await c.env.FILES.get(f.object_key);
 if(!object||object.size!==f.bytes){if(object)await object.body.cancel();return c.text('Not found',404);}
 return new Response(object.body,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':disposition(f.name),'Content-Length':String(f.bytes),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox",'X-Frame-Options':'DENY'}});
});
mountServiceRoutes(app,{page,error,rate});
mountMemberExtraRoutes(app,{page,error,rate});
mountGroupAccessRoutes(app,{page,error,rate});
mountStaffItemRoutes(app,{page,error,rate});
mountBoardPresentationRoutes(app,{page,error,rate});
mountMailRoutes(app,{page,error,rate});
mountAnnouncementRoutes(app,{page,error,rate});
mountSocialRoutes(app,{page,error,rate,challenge});
app.get('/admin/password-reset',async c=>{
 const s=await settings(c);
 return page(c,'비밀번호 찾기 설정',form('/admin/password-reset',token(c),checkOption('이메일 비밀번호 재설정 사용','enabled',s.password_reset_enabled||'0')+button('저장'))+'<p class="muted">메일 연결 '+(mailReady(await effectiveMail(c))?'설정됨':'미설정')+' · 실제 발송 가능 주소 및 인증은 운영자가 별도 확인해야 합니다. 인증한 일반 회원만 사용할 수 있으며 15분 일회용 코드로 기존 세션을 모두 해지합니다.</p>',200,true);
});
app.post('/admin/password-reset',async c=>{
 const raw=field(c,'enabled'),uid=viewer(c)!.id;
 if(!['0','1'].includes(raw)||(raw==='1'&&!mailReady(await effectiveMail(c))))return error(c,'메일 연결 및 설정을 확인하세요.');
 await c.env.DB.batch([stmt(c,"UPDATE settings SET value=? WHERE key='password_reset_enabled' AND EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin')",raw,uid),stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT ?,'reset.setting',? WHERE changes()=1",uid,raw)]);
 return redir(c,'/admin/password-reset');
});
app.get('/admin/views',async c=>{
 const [s,q]=await Promise.all([settings(c),one<{day:number;hits:number}>(c,'SELECT day,hits FROM post_view_quota WHERE id=1')]);
 return page(c,'게시글 조회 집계',form('/admin/views',token(c),checkOption('게시글 조회수 집계 사용','enabled',s.post_views_enabled||'0')+checkOption('공개 첨부 전달 횟수 집계','downloads',s.download_counts_enabled||'0')+button('저장'))+'<p class="muted">기본 중지. 공개·무료 열람 글만 5분간 마지막 조회 글 쿠키로 근사 집계합니다. 비밀글·유료 글·회원 전용 게시판은 제외합니다. UTC 하루 성공 집계 최대 '+VIEW_CAP+'건이며 중복 방문·쿠키 초기화·자동화 등에 따라 오차가 있습니다.</p><div class="metric">오늘 집계<strong>'+e(q?.day===Math.floor(now()/86400)?q.hits:0)+' / '+VIEW_CAP+'</strong></div>',200,true);
});
app.post('/admin/views',async c=>{
 const raw=field(c,'enabled'),downloads=field(c,'downloads'),uid=viewer(c)!.id;if(!['0','1'].includes(raw)||!['0','1'].includes(downloads))return error(c,'집계 설정을 확인하세요.');
 await c.env.DB.batch([stmt(c,"UPDATE settings SET value=? WHERE key='post_views_enabled' AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='admin' AND active=1)",raw,uid),stmt(c,"UPDATE settings SET value=? WHERE key='download_counts_enabled' AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='admin' AND active=1)",downloads,uid),stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT ?,'views.setting',? WHERE changes()=1",uid,raw+':'+downloads)]);
 return redir(c,'/admin/views');
});
app.get('/admin/members-export',c=>page(c,'회원 목록 내보내기',form('/admin/members-export',token(c),input('이전 페이지 마지막 ID (처음은 비움)','before','','number','min="1"')+button('CSV 내려받기'))+'<p class="muted">최대 200명씩 회원 ID 역순으로 내보냅니다. 이메일, 비밀번호, 인증 코드, 세션 및 기타 비밀 정보는 제외합니다. 마지막 ID를 다음 요청에 넣으세요.</p>',200,true));
app.post('/admin/members-export',async c=>{
 const uid=viewer(c)!.id,raw=field(c,'before'),before=raw?idOf(raw):Number.MAX_SAFE_INTEGER;
 if(!before)return error(c,'페이지 조건을 확인하세요.');
 if(!await rate(c,'members-export:'+uid,10,3600))return error(c,'내보내기 요청이 너무 많습니다.',429);
 const rows=await all<ExportMember>(c,"SELECT id,username,display_name,role,level,active,created_at FROM users WHERE id<? AND EXISTS(SELECT 1 FROM users a WHERE a.id=? AND a.active=1 AND a.role='admin') ORDER BY id DESC LIMIT 200",before,uid);
 await audit(c,'members.export',String(rows.length));
 return new Response(memberCsv(rows),{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="cloudboard-members.csv"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
});
app.get('/admin/home',async c=>{
 const cfg=homeConfig(await settings(c));
 const toggle=(label:string,key:'home_latest'|'home_popular'|'home_notice')=>checkOption(label+' 표시',key,cfg[key]);
 return page(c,'메인 페이지 구성',form('/admin/home',token(c),'<div class="form-grid">'+radioOptions('배치 순서','home_layout',[['feed-first','게시글 피드 먼저'],['boards-first','게시판별 최근게시물 먼저']],cfg.home_layout)+radioOptions('패널별 표시 수','home_items',[[5,'5개'],[8,'8개'],[10,'10개']],cfg.home_items)+toggle('최신 게시글 및 게시판별 최근게시물','home_latest')+toggle('인기 게시글','home_popular')+toggle('공지사항','home_notice')+'</div>'+button('저장'))+'<p class="muted">기존 공지 배너는 유지합니다. 별도 게시판 바로가기 카드는 게시판별 최근게시물로 대체됩니다. 비밀글·현재 열람 제한 글은 피드에 표시하지 않습니다. 피드를 모두 숨기면 추가 게시글 조회가 없습니다.</p>'+link('/','메인 확인','btn secondary'),200,true);
});
app.post('/admin/home',async c=>{
 const config=validHomeConfig(c.get('fields')??{});
 if(!config)return error(c,'메인 페이지 설정을 확인하세요.');
 await c.env.DB.batch([...HOME_KEYS.map(key=>stmt(c,'INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',key,config[key])),stmt(c,'INSERT INTO audit_log(actor_id,action,target) VALUES (?,?,?)',viewer(c)!.id,'home.update','layout')]);
 return redir(c,'/admin/home');
});
app.get('/admin/points',async c=>{
 const uid=idOf(c.req.query('user_id')),cursor=idOf(c.req.query('before')),kind=c.req.query('kind')||'',direction=c.req.query('direction')||'',filters=pointFilters(kind,direction);
 if(!filters)return error(c,'포인트 필터를 확인하세요.');
 const bounded=!!(kind||direction),top=bounded&&!cursor?await one<{max_id:number}>(c,'SELECT COALESCE(MAX(id),0) AS max_id FROM point_ledger'+(uid?' WHERE user_id=?':''),...(uid?[uid]:[])):null;
 const before=cursor||(bounded?searchStart(top?.max_id??0):Number.MAX_SAFE_INTEGER),low=bounded?Math.max(1,before-SEARCH_SPAN):1;
 const [u,entries,s]=await Promise.all([uid?one<PointBalance & {id:number;username:string;role:string}>(c,balanceSql.replace('SELECT u.point_balance','SELECT u.id,u.username,u.role,u.point_balance'),uid):Promise.resolve(null),all<PointEntry>(c,'SELECT l.id,l.user_id,l.kind,l.event_key,l.delta,l.reason,l.balance_after,l.created_at,u.username,a.username AS actor FROM point_ledger l'+(bounded?' NOT INDEXED':'')+' JOIN users u ON u.id=l.user_id LEFT JOIN users a ON a.id=l.actor_id WHERE l.id<?'+(bounded?' AND l.id>=?':'')+(uid?' AND l.user_id=?':'')+filters.sql+' ORDER BY l.id DESC LIMIT 51',before,...(bounded?[low]:[]),...(uid?[uid]:[]),...filters.args),settings(c)]);
 const rows=entries.slice(0,50),url=(n?:number)=>'/admin/points?'+new URLSearchParams({...(uid?{user_id:String(uid)}:{}),kind,direction,...(n?{before:String(n)}:{})}),totals=pointPageTotals(rows);
 const next=entries.length>50?rows[rows.length-1].id:bounded&&low>1?low:0;
 const filter='<form method="get" action="/admin/points"><div class="form-grid">'+input('회원 번호 (비우면 전체)','user_id',uid||'','number','min="1"')+select('종류','kind',[['','전체'],['signup','가입'],['post','게시글'],['comment','댓글'],['adjustment','조정·열람 승인']],kind)+radioOptions('구분','direction',[['','전체'],['credit','지급'],['debit','차감']],direction)+'</div>'+button('조회')+'</form>';
 const adjust=u?.role==='member'?'<h2>'+e(u.username)+'</h2>'+balanceMarkup(u)+form('/admin/points',token(c),'<input type="hidden" name="user_id" value="'+u.id+'"><input type="hidden" name="request_id" value="'+randomToken()+'">'+input('지급·차감 포인트','delta','','number','required min="-1000000" max="1000000"')+input('조정 사유','reason','','text','required maxlength="160"')+button('포인트 조정')):'<p class="muted">회원 관리에서 대상을 선택하거나 회원 번호를 입력하세요.</p>';
 return page(c,'포인트 관리',filter+'<p class="muted">'+(s.points_enabled==='1'?'자동 포인트 사용 중':'자동 포인트 중지')+' · 조정 내역은 삭제하지 않습니다. '+link('/admin/settings','설정')+'</p>'+adjust+'<div class="metrics"><div class="metric">현재 페이지 지급<strong>'+e(totals.credit.toLocaleString('ko-KR'))+' P</strong></div><div class="metric">현재 페이지 차감<strong>'+e(totals.debit.toLocaleString('ko-KR'))+' P</strong></div><div class="metric">현재 페이지 순변동<strong>'+e(totals.net.toLocaleString('ko-KR'))+' P</strong></div></div>'+(bounded?'<p class="muted">필터 사용 시 한 번에 '+SEARCH_SPAN+'개 기록 번호 범위를 확인합니다. 일치 항목이 없는 구간도 다음 구간으로 이동할 수 있습니다.</p>':'')+pointTable(rows,true)+'<div class="pagination">'+(cursor?link(url(),'처음'):'')+(next?link(url(next),bounded?'다음 검색 구간':'다음'):'')+'</div>',200,true);
});
app.get('/admin/thumbnails',async c=>{
 const q=await one<{thumbnail_count:number}>(c,'SELECT thumbnail_count FROM thumbnail_quota WHERE id=1');
 return page(c,'갤러리 썸네일','<div class="metric">썸네일 보관<strong>'+e(q?.thumbnail_count??0)+' / '+THUMBNAIL_COUNT+'</strong></div><p class="muted">공개·무료 갤러리 미리보기 사용 게시판의 신규 정적 이미지 업로드에서 브라우저가 자동 생성합니다. 최대 384×384 WebP 최대 '+THUMBNAIL_BYTES+' bytes, 원본 비변경, 생성 실패 시 기존 첨부파일은 유지됩니다. 기존 첨부파일에는 소급 생성하지 않습니다. 썸네일은 업로더가 제출하는 별도 이미지이며 서버에서 원본과 픽셀 일치를 검증하지 않습니다. 현재 게시판/게시글 정책을 다시 검사해 공개 불가 시 표시하지 않습니다.</p>',200,true);
});
app.get('/admin/point-expiry',async c=>{
 const s=await settings(c),next=await one<{expires_at:number}>(c,'SELECT expires_at FROM point_expiry_lots ORDER BY expires_at,id LIMIT 1');
 return page(c,'포인트 유효기간',form('/admin/point-expiry',token(c),input('새 자동 적립의 유효기간 (일, 0은 무기한)','days',s.point_expiry_days||'0','number','required min="0" max="365"')+button('저장'))+'<p class="muted">가입·글쓰기·댓글·설문 참여 자동 적립만 적용합니다. 기존 잔액과 수동 지급은 무기한입니다. 적립 당일을 제외한 UTC 기준 1~365일이 지난 뒤 자정에 만료됩니다. 설정 변경은 앞으로의 적립에만 적용하며 이미 정한 만료일은 바꾸지 않습니다. 사용 시 만료가 가장 빠른 유효 포인트부터 차감합니다. 만료 포인트는 즉시 사용할 수 없고 30분 주기의 정리 작업에서 장부에 기록합니다. 자동 포인트 기능을 중지해도 기존 만료일은 유지됩니다.</p><p>가장 오래된 미정산 만료일: '+e(next?fmtDate(next.expires_at):'없음')+'</p>'+link('/admin/points','포인트 관리','btn secondary'),200,true);
});
app.post('/admin/point-expiry',async c=>{
 const days=expiryDays(field(c,'days')),uid=viewer(c)!.id;
 if(days===null)return error(c,'유효기간은 0~365일이어야 합니다.');
 if(!await rate(c,'expiry-setting:'+uid,20,3600))return error(c,'요청이 너무 많습니다.',429);
 await c.env.DB.batch([stmt(c,"UPDATE settings SET value=? WHERE key='point_expiry_days' AND EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin')",String(days),uid),stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT ?,'points.expiry_setting',? WHERE changes()=1",uid,String(days))]);
 return redir(c,'/admin/point-expiry');
});
app.post('/admin/points',async c=>{
 const actor=viewer(c)!,uid=idOf(field(c,'user_id')),delta=signedPoints(field(c,'delta'),-1000000,1000000,0),reason=cut(field(c,'reason'),160),request=field(c,'request_id');
 if(!uid||!delta||!reason||!/^[a-f0-9]{64}$/.test(request))return error(c,'포인트 조정 정보를 확인하세요.');
 if(!await rate(c,'point-adjust:'+actor.id,60,3600))return error(c,'조정 요청이 너무 많습니다.',429);
 const key='adjust:'+actor.id+':'+request;
 try{
  const result=await one<{id:number}>(c,"INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after,actor_id) SELECT u.id,?,'adjustment',?,?,u.point_balance+?,? FROM users u WHERE u.id=? AND u.role='member' AND EXISTS(SELECT 1 FROM users a WHERE a.id=? AND a.role='admin' AND a.active=1) AND NOT EXISTS(SELECT 1 FROM point_ledger WHERE event_key=?) RETURNING id",key,delta,reason,delta,actor.id,uid,actor.id,key);
  if(!result)return error(c,'이미 처리된 요청이거나 회원을 확인할 수 없습니다.',409);
 }catch(err){const msg=writeFailure(err);if(msg)return error(c,msg,409);throw err;}
 return redir(c,'/admin/points?user_id='+uid);
});
type ModeratedPost={id:number;board_id:number;slug:string;board_name:string;title:string;body:string;body_html?:string|null;display_name:string;deleted:number;secret:number;pinned?:number;trashed_at:number|null;created_at:number;copied_from?:number|null};
const moderationSelect='SELECT p.id,p.board_id,b.slug,b.name AS board_name,p.title,p.body,p.body_html,CASE WHEN p.author_id=-1 THEN p.guest_name ELSE u.display_name END AS display_name,p.deleted,p.secret,p.trashed_at,p.created_at,p.copied_from FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=p.author_id';
const trashRestorable=(x:ModeratedPost)=>x.deleted===1&&x.trashed_at!==null&&x.trashed_at+TRASH_SECONDS>now();
app.get('/admin/posts',async c=>{
 const trash=c.req.query('trash')==='1',bid=idOf(c.req.query('board_id')),before=idOf(c.req.query('before'))||Number.MAX_SAFE_INTEGER,q=cut(c.req.query('q')||'',80);
 const [boards,entries]=await Promise.all([all<Board>(c,'SELECT * FROM boards ORDER BY sort_order,id LIMIT 100'),all<Omit<ModeratedPost,'body'>>(c,'SELECT p.id,p.board_id,b.slug,b.name AS board_name,p.title,CASE WHEN p.author_id=-1 THEN p.guest_name ELSE u.display_name END AS display_name,p.deleted,p.secret,p.pinned,p.trashed_at,p.created_at FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=p.author_id WHERE p.deleted=? AND p.id<?'+(bid?' AND p.board_id=?':'')+(q?" AND p.title LIKE ? ESCAPE '\\'":'')+' ORDER BY p.id DESC LIMIT 51',trash?1:0,before,...(bid?[bid]:[]),...(q?['%'+escapeLike(q)+'%']:[]))]);
 const rows=entries.slice(0,50),url=(n?:number)=>'/admin/posts?'+new URLSearchParams({trash:trash?'1':'0',board_id:bid?String(bid):'',q,...(n?{before:String(n)}:{})});
 const filter='<form method="get" action="/admin/posts"><div class="form-grid">'+radioOptions('상태','trash',[[0,'게시 중'],[1,'휴지통']],trash?1:0)+select('게시판','board_id',[['','전체'],...boards.map(b=>[b.id,b.name] as [number,string])],bid||'')+input('제목 검색','q',q,'search','maxlength="80"')+'</div>'+button('검색')+'</form>';
 return page(c,trash?'게시글 휴지통':'게시글 관리',filter+'<p class="muted">삭제 후 7일 동안 복원할 수 있습니다. 이후 첨부파일은 자동 정리되고 글·댓글은 관리자 기록으로 보존됩니다.</p>'+bulkControls(table(['선택','번호','게시판','제목','작성자','상태','날짜','관리'],rows.map(x=>[bulkCheckbox(x.id,!x.deleted||(x.trashed_at!==null&&x.trashed_at+TRASH_SECONDS>now())),String(x.id),e(x.board_name),e(x.title),e(x.display_name),x.deleted?(x.trashed_at!==null&&x.trashed_at+TRASH_SECONDS>now()?'복원 가능':'복원 만료'):(x.secret?'비밀글':x.pinned?'공지':'게시 중'),fmtDate(x.trashed_at??x.created_at),link('/admin/posts/'+x.id,'관리')])),token(c),trash)+'<div class="pagination">'+(before!==Number.MAX_SAFE_INTEGER?link(url(),'처음'):'')+(entries.length>50?link(url(rows[rows.length-1].id),'다음'):'')+'</div>',200,true);
});
async function bulkBack(c:C,ids:number[],returnBoard:boolean,action:string){
 if(returnBoard&&new Set(ids).size===1){
  const b=await one<{slug:string}>(c,'SELECT slug FROM boards WHERE id=?',ids[0]);
  if(b)return '/board/'+encodeURIComponent(b.slug);
 }
 return '/admin/posts'+(action==='restore'?'?trash=1':'');
}
app.post('/admin/posts/bulk/preview',async c=>{
 const action=bulkAction(field(c,'action')),ids=selectedPosts(c.get('fields')??{});
 if(!action||!ids)return error(c,'작업 종류와 선택한 게시글을 확인하세요. 최대 50개입니다.');
 if(!await rate(c,'bulk-preview:'+viewer(c)!.id,60,3600))return error(c,'요청이 너무 많습니다.',429);
 const ts=now(),review=await previewBulk(c.env.DB,ids,action,ts),returnBoard=field(c,'return_board')==='1';
 if(!review)return error(c,'선택한 게시글이 없거나 현재 상태에서 실행할 수 없는 작업입니다.',409);
 const back=await bulkBack(c,review.rows.map(r=>r.board_id),returnBoard,action);
 let destination:{id:number;name:string}|undefined;
 if(action==='move'){
  const destinations=await bulkDestinations(c.env.DB,ids,review.candidateCount),target=idOf(field(c,'target_id'));
  if(!target)return page(c,'선택 게시글 이동',bulkDestinationForm(review.rows,destinations,token(c),back,returnBoard),200,true);
  destination=destinations.find(b=>b.id===target);
  if(!destination)return error(c,'선택한 게시글을 해당 게시판으로 이동할 수 없습니다. 게시판 권한과 첨부파일 조건을 확인하세요.',409);
 }
 const request=randomToken(),mac=await signBulkReview(getCookie(c,'cb_session')||'',viewer(c)!.id,action,review.snapshot,ts,request,destination?.id??0);
 if(!mac)return error(c,'현재 로그인 상태를 확인하세요.',403);
 return page(c,'게시글 일괄 작업 확인',bulkReview(review.rows,review.snapshot,action,token(c),request,ts,mac,destination,back,returnBoard),200,true);
});
app.post('/admin/posts/bulk/apply',async c=>{
 const action=bulkAction(field(c,'action')),snapshot=decodeSnapshot(field(c,'snapshot')),issued=idOf(field(c,'issued_at')),request=field(c,'request_id'),target=idOf(field(c,'target_id'));
 if(!action||!snapshot||!issued||!/^[a-f0-9]{64}$/.test(request)||field(c,'confirm')!=='1')return error(c,'일괄 작업 확인 정보를 확인하세요.');
 if(!await validBulkReview(getCookie(c,'cb_session')||'',viewer(c)!.id,action,snapshot,issued,request,field(c,'review_mac'),now(),target))return error(c,'확인 정보가 변경되었거나 만료되었습니다. 목록에서 다시 선택하세요.',409);
 if(!await rate(c,'bulk-apply:'+viewer(c)!.id,20,3600))return error(c,'일괄 작업 요청이 너무 많습니다.',429);
 try{
  if(!await executeBulk(c.env.DB,viewer(c)!.id,action,snapshot,issued,request,target))return error(c,'일괄 작업을 완료하지 못했습니다.',409);
 }catch(err){if(bulkFailure(err))return error(c,'상태가 변경되었거나 이동 권한이 맞지 않거나 확인 시간이 만료되었습니다. 이번 요청에서 변경된 게시글은 없습니다.',409);throw err;}
 const back=await bulkBack(c,snapshot.map(r=>r[1]),field(c,'return_board')==='1',action);
 const destination=action==='move'?await one<{slug:string}>(c,'SELECT slug FROM boards WHERE id=?',target):null;
 return page(c,'일괄 작업 완료','<p class="notice">'+e(bulkLabels[action])+' · '+e(snapshot.length)+'개 완료</p>'+link(back,'목록 확인','btn secondary')+(destination?' '+link('/board/'+encodeURIComponent(destination.slug),'이동한 게시판','btn secondary'):'')+' '+link('/admin/audit?action=post.bulk_'+action,'운영 기록','btn secondary'),200,true);
});
app.get('/admin/permissions',async c=>{
 const n=permissionLevel(c.req.query('level')),after=idOf(c.req.query('after'));
 const [boards,s]=await Promise.all([all<PermissionBoard>(c,'SELECT id,name,enabled,list_level,read_level,write_level,comment_level,download_level,upload_level,upload_count,comments_enabled,secret_mode,read_cost,download_cost FROM boards WHERE id>? ORDER BY id LIMIT 101',after),settings(c)]);
 return page(c,'게시판 권한 비교',permissionMarkup(boards.slice(0,100),n,s.points_enabled==='1',boards.length>100,after),200,true);
});
app.get('/admin/posts/:id',async c=>{
 const x=await one<ModeratedPost>(c,moderationSelect+' WHERE p.id=?',idOf(c.req.param('id')));if(!x)return error(c,'게시글이 없습니다.',404);
 const destinations=x.deleted?[]:await all<{id:number;name:string}>(c,'SELECT dst.id,dst.name FROM boards src JOIN boards dst ON dst.id<>src.id WHERE src.id=? AND dst.list_level>=src.list_level AND dst.read_level>=src.read_level AND dst.download_level>=src.download_level AND dst.read_cost>=src.read_cost AND dst.download_cost>=src.download_cost AND '+sameGroupPolicy()+' AND (src.enabled=1 OR dst.enabled=0) AND (dst.secret_mode=1 OR (dst.secret_mode=0 AND ?=0) OR (dst.secret_mode=2 AND ?=1)) ORDER BY dst.sort_order,dst.id LIMIT 100',x.board_id,x.secret,x.secret);
 const path='/admin/posts/'+x.id,source='<input type="hidden" name="source_id" value="'+x.board_id+'">';
 const controls=x.deleted?(trashRestorable(x)?form(path+'/restore',token(c),button('복원')):'<p class="muted">복원 기간이 지났거나 이전 버전에서 삭제된 글입니다.</p>'):(link('/board/'+x.slug+'/post/'+x.id,'게시글 보기','btn secondary')+(x.secret?'':link(path+'/copy','게시글 복사','btn secondary'))+form(path+'/trash',token(c),source+button('휴지통으로 이동'))+(destinations.length?'<h2>게시판 이동</h2><p class="muted">글 ID·댓글·첨부파일을 보존합니다. 기존 분류 및 공지 설정은 해제되며 열람 권한이 약해지는 이동은 차단합니다.</p>'+form(path+'/move',token(c),source+select('대상 게시판','target_id',destinations.map(b=>[b.id,b.name]),destinations[0].id)+button('게시글 이동')):'<p class="muted">현재 이동할 수 있는 게시판이 없습니다.</p>'));
 return page(c,'게시글 관리 #'+x.id,'<p>'+e(x.board_name)+' · '+e(x.display_name)+' · '+(x.secret?'비밀글':'일반글')+'</p>'+(x.copied_from?'<p class="muted">복사 원본: '+link('/admin/posts/'+x.copied_from,'#'+x.copied_from)+'</p>':'')+'<h2>'+e(x.title)+'</h2><div class="post-body'+(x.body_html?' rich-body':'')+'">'+renderBody(x)+'</div>'+controls+link('/admin/posts'+(x.deleted?'?trash=1':''),'목록','btn secondary'),200,true);
});
app.post('/admin/posts/:id/trash',async c=>{
 const id=idOf(c.req.param('id')),source=idOf(field(c,'source_id'));
 const r=await one<{id:number}>(c,'UPDATE posts SET deleted=1,updated_at=unixepoch() WHERE id=? AND board_id=? AND deleted=0 RETURNING id',id,source);
 if(!r)return error(c,'게시글 상태가 변경되었습니다.',409);
 await audit(c,'post.trash',String(id));return redir(c,'/admin/posts?trash=1');
});
app.post('/admin/posts/:id/restore',async c=>{
 const id=idOf(c.req.param('id'));
 const r=await one<{id:number}>(c,'UPDATE posts SET deleted=0,updated_at=unixepoch() WHERE id=? AND deleted=1 AND trashed_at>? RETURNING id',id,now()-TRASH_SECONDS);
 if(!r)return error(c,'복원 기간이 지났거나 이미 복원된 게시글입니다.',409);
 await audit(c,'post.restore',String(id));return redir(c,'/admin/posts/'+id);
});
app.get('/admin/posts/:id/copy',async c=>{
 const x=await one<ModeratedPost>(c,moderationSelect+' WHERE p.id=? AND p.deleted=0 AND p.secret=0',idOf(c.req.param('id')));
 if(!x)return error(c,'일반 게시글만 복사할 수 있습니다.',404);
 const boards=await all<{id:number;name:string}>(c,'SELECT dst.id,dst.name FROM boards src JOIN boards dst WHERE src.id=? AND dst.list_level>=src.list_level AND dst.read_level>=src.read_level AND dst.download_level>=src.download_level AND dst.read_cost>=src.read_cost AND dst.download_cost>=src.download_cost AND '+sameGroupPolicy()+' AND (src.enabled=1 OR dst.enabled=0) AND dst.secret_mode<>2 ORDER BY dst.sort_order,dst.id LIMIT 100',x.board_id);
 return page(c,'게시글 복사','<p>'+e(x.title)+'</p><p class="muted">제목과 본문만 관리자 명의의 새 일반글로 복사합니다. 본문 이미지가 있는 글은 평문만 복사합니다. 원본·댓글·첨부·포인트·공지·분류는 변경하거나 복사하지 않습니다. 비밀글 및 권한이 완화되는 복사는 차단합니다.</p>'+(boards.length?form('/admin/posts/'+x.id+'/copy',token(c),'<input type="hidden" name="source_id" value="'+x.board_id+'"><input type="hidden" name="request_id" value="'+randomToken()+'">'+select('대상 게시판','target_id',boards.map(b=>[b.id,b.name]),x.board_id)+button('텍스트 복사')):'<p>복사 가능한 게시판이 없습니다.</p>'),200,true);
});
app.post('/admin/posts/:id/copy',async c=>{
 const v=viewer(c)!,id=idOf(c.req.param('id')),source=idOf(field(c,'source_id')),target=idOf(field(c,'target_id')),request=field(c,'request_id');
 if(!id||!source||!target||!/^[a-f0-9]{64}$/.test(request))return error(c,'복사 정보를 확인하세요.');
 if(!await rate(c,'post-copy:'+v.id,30,3600))return error(c,'복사 요청이 너무 많습니다.',429);
 const key='copy:'+v.id+':'+request;
 try{
  const row=await one<{id:number}>(c,"INSERT INTO posts(board_id,author_id,title,body,body_html,category,pinned,secret,copied_from,copy_request) SELECT ?,?,p.title,p.body,CASE WHEN instr(p.body_html,'<img ')>0 THEN NULL ELSE p.body_html END,'',0,0,p.id,? FROM posts p WHERE p.id=? AND p.board_id=? AND p.deleted=0 AND p.secret=0 AND NOT EXISTS(SELECT 1 FROM posts WHERE copy_request=?) RETURNING id",target,v.id,key,id,source,key);
  if(!row)return error(c,'이미 복사했거나 원본 상태가 변경되었습니다.',409);
  return redir(c,'/admin/posts/'+row.id);
 }catch(err){if(String(err).includes('post_copy_policy')||String(err).includes('post_secret_policy'))return error(c,'대상 게시판의 권한 또는 비밀글 정책을 확인하세요.',409);throw err;}
});
app.post('/admin/posts/:id/move',async c=>{
 const id=idOf(c.req.param('id')),source=idOf(field(c,'source_id')),target=idOf(field(c,'target_id'));
 if(!source||!target||source===target)return error(c,'이동할 게시판을 확인하세요.');
 if(!await rate(c,'post-move:'+viewer(c)!.id,60,3600))return error(c,'이동 요청이 너무 많습니다.',429);
 try{
  const r=await one<{id:number}>(c,'UPDATE posts SET board_id=?,category=?,pinned=0,updated_at=unixepoch() WHERE id=? AND board_id=? AND deleted=0 RETURNING id',target,'',id,source);
  if(!r)return error(c,'게시글 상태가 변경되었습니다.',409);
 }catch(err){const msg=writeFailure(err);if(msg)return error(c,msg,409);throw err;}
 await audit(c,'post.move',id+':'+source+'->'+target);return redir(c,'/admin/posts/'+id);
});
app.get('/admin/reports',async c=>{
 const state=reportState(c.req.query('state')),before=idOf(c.req.query('before'))||Number.MAX_SAFE_INTEGER,reason=c.req.query('reason')||'',query=reportQueue(state,reason,before);
 if(!query)return error(c,'신고 사유를 확인하세요.');
 const [rows,q,summary]=await Promise.all([all<ReportRow>(c,query.sql,...query.args),one<{open_count:number;total_count:number}>(c,'SELECT open_count,total_count FROM report_quota WHERE id=1'),all<{reason:string;n:number}>(c,openReasonSql)]);
 if(!q)return error(c,'신고 상태를 확인할 수 없습니다.',500);
 const visible=rows.slice(0,50),url=(cursor?:number)=>'/admin/reports?'+new URLSearchParams({state,reason,...(cursor?{before:String(cursor)}:{})});
 const filters='<form method="get" action="/admin/reports">'+radioOptions('처리 상태','state',Object.entries(reportLabels),state)+select('신고 사유','reason',[['','전체'],...REPORT_REASONS.map(([k,v])=>[k,v] as [string,string])],reason)+button('조회')+'</form>';
 return page(c,'신고 관리','<div class="metrics"><div class="metric">처리 대기<strong>'+e(q.open_count)+' / 2,000</strong></div><div class="metric">보존된 신고<strong>'+e(q.total_count)+' / 20,000</strong></div></div><p class="muted">신고는 검토 기록입니다. 게시글 숨김, 회원 차단은 각각 기존 관리 화면에서 명시적으로 처리합니다.</p>'+reportSummary(summary)+filters+reportTable(visible,true)+'<div class="pagination">'+(before!==Number.MAX_SAFE_INTEGER?link(url(),'처음'):'')+(rows.length>50?link(url(visible[49].id),'다음'):'')+'</div>',200,true);
});
app.get('/admin/reports/:id',async c=>{
 const r=await one<ReportRow>(c,reportListSql+' WHERE id=?',idOf(c.req.param('id')));if(!r)return error(c,'신고가 없습니다.',404);
 const target=await one<{slug:string;deleted:number;comment_body:string|null;comment_deleted:number|null}>(c,'SELECT b.slug,p.deleted,x.body AS comment_body,x.deleted AS comment_deleted FROM posts p JOIN boards b ON b.id=p.board_id LEFT JOIN comments x ON x.id=? AND x.post_id=p.id WHERE p.id=?',r.comment_id,r.post_id);
 const controls=r.state==='open'?form('/admin/reports/'+r.id,token(c),radioOptions('검토 결과','state',[['resolved','처리 완료'],['dismissed','기각']],'resolved')+button('처리 기록 저장')):'<p class="muted">처리된 신고는 변경하지 않습니다.</p>';
 return page(c,'신고 검토 #'+r.id,reportTable([r],true)+'<h2>현재 대상 확인</h2>'+link('/admin/posts/'+r.post_id,'게시글 관리','btn secondary')+(target&&target.deleted===0?link('/board/'+target.slug+'/post/'+r.post_id+(r.comment_id?'#comment-'+r.comment_id:''),'현재 게시글 보기','btn secondary'):'')+(r.comment_id?'<p class="muted">현재 댓글 '+(target?.comment_deleted===0?'게시 중':'삭제되었거나 없음')+'</p><div class="post-body">'+e(target?.comment_body??'현재 댓글을 찾을 수 없습니다.')+'</div>':'')+'<p class="muted">신고 당시 본문을 별도로 복제하지 않으므로 수정된 경우 현재 내용이 표시됩니다. 처리는 콘텐츠나 계정을 자동 변경하지 않습니다.</p>'+controls+link('/admin/reports','목록','btn secondary'),200,true);
});
app.post('/admin/reports/:id',async c=>{
 const id=idOf(c.req.param('id')),state=field(c,'state');if(!id||(state!=='resolved'&&state!=='dismissed'))return error(c,'처리 상태를 확인하세요.');
 if(!await rate(c,'report-review:'+viewer(c)!.id,120,3600))return error(c,'처리 요청이 너무 많습니다.',429);
 if(!await reviewReport(c.env.DB,id,viewer(c)!.id,state))return error(c,'이미 처리되었거나 존재하지 않는 신고입니다.',409);
 return redir(c,'/admin/reports/'+id);
});
app.get('/admin/moderation',async c=>{
 const [policy,terms]=await Promise.all([one<Policy>(c,'SELECT revision,filter_enabled,spam_enabled FROM moderation_policy WHERE id=1'),all<{term:string;created_at:number}>(c,'SELECT term,created_at FROM forbidden_terms ORDER BY term LIMIT 100')]);
 if(!policy)return error(c,'운영 정책을 확인할 수 없습니다.',500);
 return page(c,'스팸 및 금지어 관리',policyMarkup(policy,terms,token(c)),200,true);
});
app.post('/admin/moderation',async c=>{
 const filter=field(c,'filter_enabled'),spam=field(c,'spam_enabled'),uid=viewer(c)!.id;
 if(!['0','1'].includes(filter)||!['0','1'].includes(spam))return error(c,'정책을 확인하세요.');
 if(!await rate(c,'moderation-policy:'+uid,30,3600))return error(c,'정책 변경 요청이 너무 많습니다.',429);
 await c.env.DB.batch([stmt(c,"UPDATE moderation_policy SET filter_enabled=?,spam_enabled=? WHERE id=1 AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='admin' AND active=1)",Number(filter),Number(spam),uid),stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT id,'moderation.policy',? FROM users WHERE id=? AND role='admin' AND active=1",filter+':'+spam,uid)]);
 return redir(c,'/admin/moderation');
});
app.post('/admin/moderation/terms',async c=>{
 const term=literalTerm(field(c,'term')),uid=viewer(c)!.id;if(!term)return error(c,'정규화 후 2~64자인 금지어를 입력하세요.');
 if(!await rate(c,'moderation-terms:'+uid,120,3600))return error(c,'금지어 변경 요청이 너무 많습니다.',429);
 try{const row=await one<{term:string}>(c,"INSERT INTO forbidden_terms(term,created_by) SELECT ?,id FROM users WHERE id=? AND role='admin' AND active=1 ON CONFLICT DO NOTHING RETURNING term",term,uid);if(!row)return error(c,'이미 등록되었거나 등록할 수 없는 금지어입니다.',409);}
 catch(err){const msg=moderationFailure(err);if(msg)return error(c,msg,409);throw err;}
 return redir(c,'/admin/moderation');
});
app.post('/admin/moderation/terms/remove',async c=>{
 const term=literalTerm(field(c,'term')),uid=viewer(c)!.id;if(!term)return error(c,'금지어를 확인하세요.');
 if(!await rate(c,'moderation-terms:'+uid,120,3600))return error(c,'금지어 변경 요청이 너무 많습니다.',429);
 const result=await c.env.DB.batch([stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT u.id,'moderation.term_remove','literal rule' FROM users u JOIN forbidden_terms t ON t.term=? WHERE u.id=? AND u.role='admin' AND u.active=1",term,uid),stmt(c,"DELETE FROM forbidden_terms WHERE term=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='admin' AND active=1) RETURNING term",term,uid)]);
 if(!result[1].results.length)return error(c,'이미 제거되었거나 존재하지 않는 금지어입니다.',409);
 return redir(c,'/admin/moderation');
});
app.get('/admin/stats',async c=>{
 const ts=now(),days=statsDays(c.req.query('days'));
 const s=await settings(c),data=await loadStats(c.env.DB,ts,days);
 return page(c,'방문 및 활동 통계',statsMarkup(data,s.visit_stats_enabled==='1',token(c),days),200,true);
});
app.post('/admin/stats',async c=>{
 const enabled=field(c,'enabled');if(enabled!=='0'&&enabled!=='1')return error(c,'통계 사용 여부를 확인하세요.');
 await c.env.DB.batch([stmt(c,"UPDATE settings SET value=? WHERE key='visit_stats_enabled'",enabled),stmt(c,'INSERT INTO audit_log(actor_id,action,target) VALUES (?,?,?)',viewer(c)!.id,'stats.toggle',enabled)]);
 return redir(c,'/admin/stats');
});
app.get('/admin/backup',async c=>{
 const s=await one<OperationStatus>(c,'SELECT maintenance_at,backup_verified_at,backup_bytes FROM operation_status WHERE id=1');
 if(!s)return error(c,'운영 상태를 확인할 수 없습니다.',500);
 return page(c,'백업 및 복구 관리',backupMarkup(s,now()),200,true);
});
app.get('/admin/storage',async c=>{
 const [q,ops]=await Promise.all([quota(c.env.DB),all<OperationRow>(c,'SELECT kind,month_key,day_key,month_count,day_count FROM storage_operations')]);
 if(!q)return error(c,'저장소 사용량을 확인할 수 없습니다.',500);
 const budgets=operationBudgets(ops);
 const rows=budgets.map(b=>[b.kind,operationMeter(b.daily,b.dayLimit),e(b.dayLeft.toLocaleString('ko-KR')),operationMeter(b.monthly,b.monthLimit),e(b.monthLeft.toLocaleString('ko-KR'))]);
 const warning=q.used_bytes>=q.max_bytes?'저장 차단':q.used_bytes>=q.warning_bytes?'경고: 저장 한도에 근접했습니다.':'정상';
 return page(c,'저장소 및 비용 보호','<div class="dashboard-grid">'+storageGauge(q)+'<section class="chart-panel"><h2>예약 한도</h2><p>'+e(warning)+'</p><p class="muted">쓰기 한도 '+e((q.max_bytes/1e9).toFixed(3))+' GB · 예약 포함 용량 '+e((q.used_bytes/1e9).toFixed(3))+' GB</p><p class="muted">경고 기준 '+e((q.warning_bytes/1e9).toFixed(3))+' GB</p></section></div><h2>R2 요청 예약 (UTC)</h2>'+table(['종류','오늘','오늘 잔여','이번 달','월 잔여'],rows)+'<p class="muted">CloudBoard를 통과하는 요청의 보수적 예약량입니다. Cloudflare 계정 전체 실제 사용량 또는 과금액이 아닙니다. 실패·미완료 파일도 삭제가 확인되기 전까지 용량에 포함됩니다.</p>',200,true);
});
app.get('/admin',async c=>{
 if(!isAdmin(c))return error(c,'관리자만 접근할 수 있습니다.',403);
 const ts=now(),result=await c.env.DB.batch([stmt(c,countSql),stmt(c,settingsSql),stmt(c,'SELECT used_bytes,max_bytes,warning_bytes FROM storage_quota WHERE id=1'),stmt(c,auditSelect+' ORDER BY a.id DESC LIMIT 8'),stmt(c,'SELECT maintenance_at,backup_verified_at,backup_bytes FROM operation_status WHERE id=1'),stmt(c,'SELECT open_count FROM report_quota WHERE id=1'),...dashboardTrendStatements(c.env.DB,ts)]);
 const counts=(result[0].results[0] as {users:number;boards:number;posts:number;comments:number}|undefined)??null;
 const s=asSettings(result[1].results as Setting[]);c.set('settingsPromise',Promise.resolve(s));
 const q=(result[2].results[0] as Awaited<ReturnType<typeof quota>>|undefined)??null,logs=result[3].results as AuditRow[];
 const ops=(result[4].results[0] as OperationStatus|undefined)??null,reports=(result[5].results[0] as {open_count:number}|undefined)??null;
 const trend=dashboardTrendResult(result.slice(6),ts);
 const metrics:[string,number,string,string,string][]=[['회원 기록',counts?.users??0,'/admin/users','users','보존 회원 기록'],['게시판',counts?.boards??0,'/admin/boards','boards','등록된 게시판'],['게시글 기록',counts?.posts??0,'/admin/posts','post','보존 게시글 기록'],['댓글 기록',counts?.comments??0,'/admin/posts','message','보존 댓글 기록']];
 const shortcuts=[['/admin/boards','게시판 설정','boards'],['/admin/users','회원 관리','users'],['/admin/posts?trash=1','휴지통','trash'],['/admin/points','포인트 내역','points'],['/admin/storage','파일·비용 관리','storage'],['/admin/settings','환경설정','settings'],['/admin/permissions','게시판 권한 비교','matrix'],['/admin/reports','신고 관리','report'],['/admin/moderation','스팸·금지어','shield']];
 const flags=[['회원가입',s.registration==='1'],['포인트',s.points_enabled==='1'],['쪽지',s.messages_enabled==='1'],['알림',s.notifications_enabled==='1']];
 const health=maintenanceHealth(ops?.maintenance_at??0,now());
 const statusPanel='<section class="chart-panel"><div class="panel-heading"><h2>운영 상태</h2><span class="quota-state '+health.state+'">'+e(health.label)+'</span></div><p class="muted">예약 정리: '+(ops?.maintenance_at?fmtDate(ops.maintenance_at):'미확인')+' · 별도 D1 백업 검증: '+(ops?.backup_verified_at?fmtDate(ops.backup_verified_at):'미확인')+'</p>'+link('/admin/backup','백업 및 복구 상태','btn secondary')+' <a class="btn secondary" href="/admin/reports?state=open">미처리 신고 '+e(reports?reports.open_count:'미확인')+'</a></section>';
 const trendNote='최근 7일 · KST · 보존 생성 기록 · 오늘은 진행 중'+(trend.limited.some(Boolean)?' · 상한 도달 항목의 이전 기록 누락 가능':'');
 const chartTable=table(['날짜','가입','게시글','댓글'],trend.rows.map(r=>[e(fmtDate(dayStart(r.day))),e(r.users),e(r.posts),e(r.comments)]));
 return page(c,'운영 현황','<div class="dashboard-intro"><p class="muted">CloudBoard · 전체 운영 기록 요약</p>'+link('/admin/stats','상세 통계','btn secondary')+'</div><div class="metrics admin-metrics dashboard-kpis">'+metrics.map(([n,v,path,icon,detail])=>'<a class="metric metric-link" href="'+e(path)+'"><span class="metric-top">'+e(n)+'<span class="metric-icon">'+uiIcon(icon)+'</span></span><strong>'+e(displayCount(v))+'</strong><span class="metric-foot">'+e(detail)+'</span></a>').join('')+'</div><p class="muted">기록 수에는 차단·탈퇴·휴지통 등 보존된 행이 포함됩니다. 각 항목은 최대 1,000건까지만 집계합니다.</p>'+
 '<div class="dashboard-grid">'+trendChart('최근 활동 추이',trend.rows,activitySeries,trendNote)+storageGauge(q)+'</div><details class="chart-data"><summary>일별 집계 데이터 보기 (종류별 최근 최대 '+DASHBOARD_LIMIT+'건)</summary>'+chartTable+'</details>'+statusPanel+
 '<div class="dashboard-settings"><h2>운영 설정</h2><div class="status-list">'+flags.map(([name,on])=>'<span>'+e(name)+' <strong class="'+(on?'state-on':'state-off')+'">'+(on?'사용':'중지')+'</strong></span>').join('')+'</div><p class="muted">Turnstile: '+(challengeMode(c.env)==='ready'?'키 설정됨':'미연결 또는 불완전')+' · 이메일: '+(mailReady(await effectiveMail(c))?'발송 설정됨':'미연결')+'</p></div><h2>빠른 관리</h2><div class="admin-shortcuts">'+shortcuts.map(([path,name,icon])=>'<a class="card" href="'+e(path)+'">'+uiIcon(icon)+e(name)+'</a>').join('')+'</div><h2>최근 운영 기록</h2>'+table(['작업','대상','처리자','일자'],logs.map(x=>[e(x.action),e(x.target),e(x.display_name),fmtDate(x.created_at)]))+link('/admin/audit','전체 운영 기록','btn secondary'),200,true);
});
// Bounded content management. Disable a record to retain it without public exposure.
const contentRoot='/admin/site-content';
function contentForm(c:C,kind:ContentKind,x?:SiteContent,parents:SiteContent[]=[]){
 const path=contentRoot+'/'+kind+(x?'/'+x.id:'');
 const basic=(x?'<input type="hidden" name="revision" value="'+x.revision+'"><p class="muted">ID: '+e(x.slug)+'</p>':input('고유 ID','slug','','text','required minlength="2" maxlength="40" pattern="[a-z][a-z0-9-]{1,39}"'))+input('제목','title',x?.title??'','text','required maxlength="120"');
 const body=kind==='menu'?'':kind==='page'?editorField(x??{body:''},editorEnabled(c.env,isAdmin(c))):area('내용 (일반 텍스트)','body',x?.body??'','maxlength="'+(kind==='faq'?8000:2000)+'"'+(kind==='faq'?' required':''));
 const href=['menu','banner','popup'].includes(kind)?input('연결 주소 (사이트 내부 경로)','href',x?.href??'','text','maxlength="200"'+(kind==='menu'?' required':''))+'<p class="muted">예: /faq, /content, /content/about, /board/free, /search. 외부 주소와 관리자 주소는 허용하지 않습니다.</p>':'';
 const config='<div class="form-grid">'+checkOption('공개 사용','enabled',x?.enabled??0)+select('최소 열람 등급','min_level',levels,x?.min_level??0)+input('정렬 순서','sort_order',x?.sort_order??0,'number','min="0" max="9999" required')+input('시작 (한국 시간, 비우면 즉시)','starts_at',localDate(x?.starts_at??0),'datetime-local')+input('종료 (한국 시간, 비우면 제한 없음)','ends_at',localDate(x?.ends_at??0),'datetime-local')+'</div>';
 const parent=kind==='menu'?select('상위 메뉴 (최대 2단계)','parent_id',[[0,'최상위'],...parents.filter(p=>p.id!==x?.id&&!p.parent_id).map(p=>[p.id,p.title+' (#'+p.id+')'] as [number,string])],x?.parent_id??0):'';
 return form(path,token(c),basic+body+href+parent+config+button('저장'));
}
app.get('/admin/site-content',async c=>{
 const s=await settings(c),rows=await all<{kind:ContentKind;n:number}>(c,'SELECT kind,COUNT(*) AS n FROM site_content GROUP BY kind'),counts=new Map(rows.map(x=>[x.kind,x.n]));
 return page(c,'사이트 콘텐츠',form(contentRoot+'/switch',token(c),checkOption('사이트 콘텐츠 공개','enabled',s.site_content_enabled)+button('저장'))+'<p class="muted">중지하면 추가 메뉴·홈 배너·팝업·FAQ·안내 페이지가 모두 숨겨집니다. 기존 게시판은 유지됩니다.</p><div class="admin-shortcuts">'+kinds.map(k=>link(contentRoot+'/'+k,kindLabels[k]+' 관리 ('+(counts.get(k)??0)+')','card')).join('')+'</div>',200,true);
});
app.post('/admin/site-content/switch',async c=>{
 const enabled=field(c,'enabled');if(!['0','1'].includes(enabled))return error(c,'설정을 확인하세요.');
 await c.env.DB.batch([stmt(c,"UPDATE settings SET value=? WHERE key='site_content_enabled'",enabled),stmt(c,"INSERT INTO audit_log(actor_id,action,target) VALUES (?,'content.switch',?)",viewer(c)!.id,enabled)]);
 return redir(c,contentRoot);
});
app.get('/admin/site-content/:kind',async c=>{
 const kind=c.req.param('kind');if(!contentKind(kind))return error(c,'관리 항목이 없습니다.',404);
 const rows=await all<SiteContent>(c,'SELECT id,slug,title,enabled,min_level,sort_order,starts_at,ends_at,parent_id FROM site_content WHERE kind=? ORDER BY sort_order,id LIMIT 100',kind);
 return page(c,kindLabels[kind]+' 관리',link(contentRoot,'콘텐츠 관리','btn secondary')+'<p class="muted">최대 100개까지 등록합니다. 숨김 설정으로 기존 기록을 보존할 수 있습니다. 홈에는 배너 최대 4개, 팝업 최대 3개를 한 번에 하나씩 표시합니다. 메뉴는 상위 메뉴가 공개되어야 하위 메뉴도 표시됩니다.</p>'+table(['ID','제목','상태','등급','순서','관리'],rows.map(x=>[e(x.slug),e(x.title)+(x.parent_id?' <span class="muted">하위 · #'+e(x.parent_id)+'</span>':''),x.enabled?'사용':'숨김',String(x.min_level),String(x.sort_order),link(contentRoot+'/'+kind+'/'+x.id,'수정')]))+'<h2>새 항목 등록</h2>'+contentForm(c,kind,undefined,kind==='menu'?rows:[]),200,true);
});
app.get('/admin/site-content/:kind/:id',async c=>{
 const kind=c.req.param('kind');if(!contentKind(kind))return error(c,'관리 항목이 없습니다.',404);
 const x=await one<SiteContent>(c,'SELECT * FROM site_content WHERE id=? AND kind=?',idOf(c.req.param('id')),kind);
 const parents=x&&kind==='menu'?await all<SiteContent>(c,"SELECT id,title,parent_id FROM site_content WHERE kind='menu' AND parent_id IS NULL ORDER BY sort_order,id LIMIT 100"):[];
 return x?page(c,kindLabels[kind]+' 수정',link(contentRoot+'/'+kind,'목록','btn secondary')+contentForm(c,kind,x,parents),200,true):error(c,'관리 항목이 없습니다.',404);
});
async function saveContent(c:C,existing?:SiteContent){
 const kind=c.req.param('kind')||'';if(!contentKind(kind))return error(c,'관리 항목이 없습니다.',404);
 const raw=c.get('fields'),format=raw.body_format||'text',rich=kind==='page'&&format==='html'?sanitizeRich(raw.body||''):null;
 if((format!=='text'&&format!=='html')||(format==='html'&&(!rich||kind!=='page')))return error(c,'서식 내용을 확인하세요.');
 const value=contentInput(rich?{...raw,body:rich.text}:raw,kind,existing?.slug);
 if(!value)return error(c,'제목·내용·주소·등급·공개 기간을 확인하세요.');
 if(!await rate(c,'site-content:'+viewer(c)!.id,120,3600))return error(c,'요청이 너무 많습니다.',429);
 const params=[value.title,value.body,rich?.html??null,value.href,value.enabled,value.min_level,value.sort_order,value.starts_at,value.ends_at,value.parent_id,viewer(c)!.id];
 try{
  if(existing){
   const revision=idOf(field(c,'revision'));
   const r=await one<{id:number}>(c,'UPDATE site_content SET title=?,body=?,body_html=?,href=?,enabled=?,min_level=?,sort_order=?,starts_at=?,ends_at=?,parent_id=?,updated_by=?,revision=revision+1,updated_at=unixepoch() WHERE id=? AND kind=? AND revision=? RETURNING id',...params,existing.id,kind,revision);
   if(!r)return error(c,'다른 변경이 먼저 저장되었습니다. 화면을 다시 열어주세요.',409);
  }else{
   const r=await one<{id:number}>(c,'INSERT INTO site_content(kind,slug,title,body,body_html,href,enabled,min_level,sort_order,starts_at,ends_at,parent_id,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(kind,slug) DO NOTHING RETURNING id',kind,value.slug,...params);
   if(!r)return error(c,'이미 등록된 ID입니다.',409);
  }
 }catch(err){if(String(err).includes('menu_parent_invalid'))return error(c,'상위 메뉴는 최상위 메뉴여야 하며 순환 및 3단계 메뉴는 허용되지 않습니다.',409);if(String(err).includes('site_content_limit'))return error(c,'등록 한도에 도달했습니다.',409);throw err;}
 return redir(c,contentRoot+'/'+kind);
}
app.post('/admin/site-content/:kind',c=>saveContent(c));
app.post('/admin/site-content/:kind/:id',async c=>{
 const x=await one<SiteContent>(c,'SELECT * FROM site_content WHERE id=? AND kind=?',idOf(c.req.param('id')),c.req.param('kind'));
 return x?saveContent(c,x):error(c,'관리 항목이 없습니다.',404);
});
app.get('/admin/settings',async c=>{
 const s=await settings(c),paging=commentPaging(s),sections:[string,string][]=[['site-basic','기본 정보'],['site-member','회원 설정'],['site-comments','댓글 설정'],['site-points','포인트'],['site-messages','쪽지·알림']];
 const grid=(html:string)=>'<div class="form-grid">'+html+'</div>';
 const body=settingsSection('site-basic','기본 정보',grid(input('사이트 이름','site_name',s.site_name,'text','required maxlength="80"'))+area('사이트 소개','site_description',s.site_description,'maxlength="500"'))+
 settingsSection('site-member','회원 설정',grid(checkOption('신규 회원가입 허용','registration',s.registration)+select('신규 회원 기본 등급','default_member_level',levels.slice(1,10),s.default_member_level||'2')+input('닉네임 변경 제한 기간 (일)','nickname_change_days',nicknameDays(s.nickname_change_days),'number','required min="0" max="3650" step="1"'))+'<p class="muted">가입일 또는 마지막 변경일 기준. 0일은 제한 없음이며 관리자는 직접 수정할 수 있습니다.</p>'+link('/admin/registration-policy','가입 안내·동의 정책','btn secondary'))+
 settingsSection('site-comments','댓글 설정',grid(checkOption('댓글 페이징 사용','comment_paging_enabled',paging.enabled?'1':'0')+input('페이지당 댓글 수','comment_page_size',paging.size,'number','required min="1" max="'+COMMENT_PAGE_MAX+'" step="1"'))+'<p class="muted">기본값은 100개입니다. 페이징을 끄면 댓글을 한 번에 표시합니다. 매우 긴 댓글 목록은 서버 보호를 위해 '+e(COMMENT_UNPAGED_LIMIT)+'개씩 나누어 표시합니다.</p>')+
 settingsSection('site-points','포인트',grid(checkOption('포인트 기능 사용','points_enabled',s.points_enabled||'0')+input('가입 포인트 (0~10000)','signup_points',s.signup_points||'0','number','min="0" max="10000"'))+link('/admin/point-expiry','포인트 유효기간 설정','btn secondary'))+
 settingsSection('site-messages','쪽지·알림','<div class="check-grid">'+checkOption('회원 간 쪽지 발송 허용','messages_enabled',s.messages_enabled)+checkOption('댓글·답글 알림 생성','notifications_enabled',s.notifications_enabled)+'</div>');
 return page(c,'기본 환경 설정',settingsNav(sections)+form('/admin/settings',token(c),body+'<div class="settings-actions">'+button('설정 저장')+'</div>')+settingsSection('site-auth','가입·인증 연결 상태','<p>Turnstile: '+e(challengeMode(c.env)==='ready'?'키 설정됨':challengeMode(c.env)==='off'?'미연결':'설정 불완전')+' · 이메일: '+(mailReady(await effectiveMail(c))?'발송 설정됨':'발송 미연결')+'</p>'+grid(input('Turnstile Site Key','turnstile_site_display',c.env.TURNSTILE_SITE_KEY||'','text','readonly autocomplete="off"')+input('Turnstile Secret Key (전체 값)','turnstile_secret_display',c.env.TURNSTILE_SECRET_KEY||'','text','readonly autocomplete="off" spellcheck="false"'))+'<p class="muted">Turnstile 키는 Cloudflare 환경 변수에서 변경합니다. 실제 인증 서비스는 외부 설정과 연결 검증이 필요합니다.</p><div class="inline">'+link('/admin/mail','메일 연동','btn secondary')+link('/admin/social','소셜 로그인','btn secondary')+link('/admin/password-reset','비밀번호 찾기','btn secondary')+'</div>'),200,true);
});
app.post('/admin/settings',async c=>{const name=cut(field(c,'site_name'),80);if(!name)return error(c,'사이트 이름을 입력하세요.');const nicknameRaw=field(c,'nickname_change_days');if(nicknameRaw&&(!/^\d{1,4}$/.test(nicknameRaw)||Number(nicknameRaw)>NICKNAME_MAX_DAYS))return error(c,'닉네임 변경 제한은 0~3650일로 입력하세요.');const pagingEnabled=field(c,'comment_paging_enabled'),pagingSize=field(c,'comment_page_size'),paging=parseCommentPaging(pagingEnabled,pagingSize,await settings(c));if(!paging)return error(c,'댓글 페이징 사용 여부와 페이지당 댓글 수(1~'+COMMENT_PAGE_MAX+'개)를 확인하세요.');await c.env.DB.batch([stmt(c,'UPDATE settings SET value=? WHERE key=?',name,'site_name'),stmt(c,'UPDATE settings SET value=? WHERE key=?',cut(field(c,'site_description'),500),'site_description'),stmt(c,'UPDATE settings SET value=? WHERE key=?',field(c,'registration')==='1'?'1':'0','registration'),stmt(c,'UPDATE settings SET value=? WHERE key=?',String(intRange(field(c,'default_member_level'),1,9,intRange((await settings(c)).default_member_level,1,9,2))),'default_member_level'),stmt(c,'UPDATE settings SET value=? WHERE key=?',field(c,'points_enabled')===''?(await settings(c)).points_enabled:field(c,'points_enabled')==='1'?'1':'0','points_enabled'),stmt(c,'UPDATE settings SET value=? WHERE key=?',String(signedPoints(field(c,'signup_points'),0,10000,signedPoints((await settings(c)).signup_points,0,10000,0))),'signup_points'),stmt(c,'UPDATE settings SET value=? WHERE key=?',field(c,'messages_enabled')===''?(await settings(c)).messages_enabled:field(c,'messages_enabled')==='1'?'1':'0','messages_enabled'),stmt(c,'UPDATE settings SET value=? WHERE key=?',field(c,'notifications_enabled')===''?(await settings(c)).notifications_enabled:field(c,'notifications_enabled')==='1'?'1':'0','notifications_enabled'),stmt(c,'UPDATE settings SET value=? WHERE key=?',String(nicknameDays(nicknameRaw||(await settings(c)).nickname_change_days)),'nickname_change_days'),...(pagingEnabled!==''?[stmt(c,'INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value','comment_paging_enabled',paging.enabled?'1':'0')]:[]),...(pagingSize!==''?[stmt(c,'INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value','comment_page_size',String(paging.size))]:[]),stmt(c,'INSERT INTO audit_log(actor_id,action,target) VALUES (?,?,?)',viewer(c)!.id,'settings.update','site')]);return redir(c,'/admin/settings');});
app.get('/admin/groups',async c=>{const groups=await all<Group>(c,'SELECT * FROM board_groups ORDER BY sort_order,id LIMIT 100');return page(c,'게시판 그룹',table(['번호','그룹명','순서','관리'],groups.map(g=>[String(g.id),e(g.name),String(g.sort_order),link('/admin/groups/'+g.id,'수정')+' · '+link('/admin/group-access/'+g.id,'접근 설정')]))+'<h2>그룹 추가</h2>'+form('/admin/groups',token(c),input('그룹명','name','','text','required maxlength="80"')+input('순서','sort_order','0','number','min="0" max="9999"')+button('추가')),200,true);});
app.post('/admin/groups',async c=>{const name=cut(field(c,'name'),80);if(!name)return error(c,'그룹명을 입력하세요.');const r=await one<{id:number}>(c,'INSERT INTO board_groups(name,sort_order) VALUES (?,?) ON CONFLICT DO NOTHING RETURNING id',name,intRange(field(c,'sort_order'),0,9999,0));if(!r)return error(c,'동일한 그룹명이 있습니다.',409);await audit(c,'group.create',String(r.id));return redir(c,'/admin/groups');});
app.get('/admin/groups/:id',async c=>{const g=await one<Group>(c,'SELECT * FROM board_groups WHERE id=?',idOf(c.req.param('id')));if(!g)return error(c,'그룹이 없습니다.',404);return page(c,'그룹 수정',form('/admin/groups/'+g.id,token(c),input('그룹명','name',g.name,'text','required maxlength="80"')+input('순서','sort_order',g.sort_order,'number','min="0" max="9999"')+button('저장')),200,true);});
app.post('/admin/groups/:id',async c=>{const id=idOf(c.req.param('id')),name=cut(field(c,'name'),80);if(!name)return error(c,'그룹명을 입력하세요.');const existing=await one<Group>(c,'SELECT * FROM board_groups WHERE id=?',id);if(!existing)return error(c,'그룹이 없습니다.',404);if(await one(c,'SELECT id FROM board_groups WHERE name=? AND id<>?',name,id))return error(c,'동일한 그룹명이 있습니다.',409);await run(c,'UPDATE board_groups SET name=?,sort_order=? WHERE id=?',name,intRange(field(c,'sort_order'),0,9999,0),id);await audit(c,'group.update',String(id));return redir(c,'/admin/groups');});
function boardForm(csrf:string,groups:Group[],b?:Board){
 const vals=b||{slug:'',name:'',group_id:groups[0]?.id,description:'',skin:'list',categories:'',page_size:20,list_level:0,read_level:0,write_level:2,comment_level:2,download_level:2,enabled:1,sort_order:0,...defaultBoardOptions};
 const sections:[string,string][]=[['board-basic','기본 정보'],['board-display','목록·분류'],['board-permissions','접근 권한'],['board-features','글쓰기·기능'],['board-files','첨부파일'],['board-points','포인트']];
 const grid=(html:string)=>'<div class="form-grid">'+html+'</div>';
 const basic=grid(input('게시판 ID','slug',vals.slug,'text','required maxlength="40" '+(b?'readonly':''))+input('게시판명','name',vals.name,'text','required maxlength="80"')+select('게시판 그룹','group_id',groups.map(g=>[g.id,g.name]),vals.group_id)+input('정렬 순서','sort_order',vals.sort_order,'number','min="0" max="9999"'))+area('설명','description',vals.description,'maxlength="500"')+checkOption('게시판 사용','enabled',vals.enabled,'해제하면 일반 회원에게 숨김 처리됩니다.');
 const display=radioOptions('목록 형태','skin',skins,vals.skin)+grid(input('목록 수','page_size',vals.page_size,'number','min="10" max="50"')+input('분류 (쉼표로 구분)','categories',vals.categories,'text','maxlength="500"'));
 const permissions=grid(select('목록 권한','list_level',levels,vals.list_level)+select('읽기 권한','read_level',levels,vals.read_level)+select('쓰기 권한','write_level',levels.slice(1),vals.write_level)+select('댓글 권한','comment_level',levels.slice(1),vals.comment_level)+select('다운로드 권한','download_level',levels,vals.download_level)+select('첨부 업로드 권한','upload_level',levels.slice(1),vals.upload_level));
 const features=radioOptions('비밀글 정책','secret_mode',[[0,'사용 안 함'],[1,'선택 사용'],[2,'비밀글 전용']],vals.secret_mode)+'<div class="check-grid">'+checkOption('댓글 작성 허용','comments_enabled',vals.comments_enabled)+checkOption('비회원 글쓰기 허용','guest_write',vals.guest_write,'공개·무료 게시판의 비회원 작성')+checkOption('비회원 댓글 허용','guest_comment',vals.guest_comment,'공개 게시글의 비회원 댓글')+checkOption('추천 사용','good_enabled',vals.good_enabled)+checkOption('비추천 사용','bad_enabled',vals.bad_enabled)+checkOption('스크랩 사용','scrap_enabled',vals.scrap_enabled)+'</div>';
 const files=grid(input('글당 첨부 개수 (0~10)','upload_count',vals.upload_count,'number','min="0" max="10"')+input('파일당 최대 바이트 (20MB 이하)','upload_bytes',vals.upload_bytes,'number','min="1" max="20000000"'));
 const points=grid(input('글쓰기 포인트 (-1000~1000)','write_points',vals.write_points,'number','min="-1000" max="1000"')+input('댓글 포인트 (-1000~1000)','comment_points',vals.comment_points,'number','min="-1000" max="1000"')+input('게시글 열람 차감 (0~1000)','read_cost',vals.read_cost,'number','min="0" max="1000"')+input('첨부파일 이용 차감 (0~1000)','download_cost',vals.download_cost,'number','min="0" max="1000"'));
 return settingsNav(sections)+form('/admin/boards'+(b?'/'+b.id:''),csrf,settingsSection('board-basic','기본 정보',basic)+settingsSection('board-display','목록·분류',display)+settingsSection('board-permissions','접근 권한',permissions,'최소 회원 등급을 지정합니다. 그룹 접근 정책도 함께 적용됩니다.')+settingsSection('board-features','글쓰기·기능',features,'비밀글 정책은 새 글부터 적용됩니다. 기존 글의 공개 범위는 변경되지 않습니다.')+settingsSection('board-files','첨부파일',files,'일반 업로드 한도입니다. 이전된 대용량 원본 파일에는 영향을 주지 않습니다.')+settingsSection('board-points','포인트',points,'열람·첨부 이용은 전역 포인트 활성화 시 게시글당 각 1회 차감합니다. 0은 무료이며 작성자·관리자는 면제됩니다. 작성 포인트는 새 글·댓글에만 적용됩니다.')+'<div class="settings-actions">'+button(b?'게시판 설정 저장':'게시판 생성')+link('/admin/boards','목록','btn secondary')+'</div>');
}
app.get('/admin/boards',async c=>{
 const boards=await all<Board>(c,'SELECT * FROM boards ORDER BY sort_order,id LIMIT 100');
 return page(c,'게시판 관리','<div class="toolbar"><span class="muted">게시판 '+e(boards.length)+'개</span>'+link('/admin/boards/new','게시판 추가','btn')+'</div>'+table(['ID','게시판명','목록 형태','상태','관리'],boards.map(b=>[e(b.slug),e(b.name),e(skins.find(s=>s[0]===b.skin)?.[1]??b.skin),b.enabled?'사용':'숨김',link('/board/'+b.slug,'열람')+' · '+link('/admin/boards/'+b.id,'설정')+' · '+link('/admin/board-policy/'+b.id,'작성 정책')+' · '+link('/admin/boards/'+b.id+'/clone','복제')])),200,true);
});
app.get('/admin/boards/new',async c=>page(c,'게시판 추가',boardForm(token(c),await all<Group>(c,'SELECT * FROM board_groups ORDER BY sort_order,id LIMIT 100')),200,true));
app.get('/admin/boards/:id',async c=>{const b=await one<Board>(c,'SELECT * FROM boards WHERE id=?',idOf(c.req.param('id')));if(!b)return error(c,'게시판이 없습니다.',404);const groups=await all<Group>(c,'SELECT * FROM board_groups ORDER BY sort_order,id LIMIT 100');return page(c,'게시판 설정','<div class="toolbar"><strong>'+e(b.name)+'</strong><div class="inline">'+link('/admin/board-policy/'+b.id,'작성 정책','btn secondary')+link('/board/'+b.slug,'게시판 열람','btn secondary')+'</div></div>'+boardForm(token(c),groups,b),200,true);});
async function saveBoard(c:C,existing?:Board){
 const slug=existing?.slug||field(c,'slug').trim(),name=cut(field(c,'name'),80),group=idOf(field(c,'group_id')),skin=field(c,'skin');
 if(!validSlug(slug)||!name||!skins.some(x=>x[0]===skin)||!await one(c,'SELECT id FROM board_groups WHERE id=?',group))return error(c,'게시판 정보를 확인하세요.');
 const cats=Array.from(new Set(field(c,'categories').split(',').map(x=>cut(x,50)).filter(Boolean))).slice(0,20).join(',');
 const args=[group,name,cut(field(c,'description'),500),skin,cats,intRange(field(c,'page_size'),10,50,20),intRange(field(c,'list_level'),0,10,0),intRange(field(c,'read_level'),0,10,0),intRange(field(c,'write_level'),1,10,2),intRange(field(c,'comment_level'),1,10,2),intRange(field(c,'download_level'),0,10,2),field(c,'enabled')==='1'?1:0,intRange(field(c,'sort_order'),0,9999,0)];
 const options=boardOptions(c.get('fields'),existing??defaultBoardOptions),optionValues=optionKeys.map(k=>options[k]);
 const columns=optionKeys.join(','),assignments=optionKeys.map(k=>k+'=?').join(',');
 if(existing){try{await run(c,'UPDATE boards SET group_id=?,name=?,description=?,skin=?,categories=?,page_size=?,list_level=?,read_level=?,write_level=?,comment_level=?,download_level=?,enabled=?,sort_order=?,'+assignments+' WHERE id=?',...args,...optionValues,existing.id);}catch(err){if(String(err).includes('group_board_move_denied'))return error(c,'제한 그룹을 넘는 게시판 이동은 허용되지 않습니다.',409);throw err;}await audit(c,'board.update',slug);}
 else {const r=await one<{id:number}>(c,'INSERT INTO boards(slug,group_id,name,description,skin,categories,page_size,list_level,read_level,write_level,comment_level,download_level,enabled,sort_order,'+columns+') VALUES ('+Array(14+optionValues.length).fill('?').join(',')+') ON CONFLICT DO NOTHING RETURNING id',slug,...args,...optionValues);if(!r)return error(c,'이미 존재하는 게시판 ID입니다.',409);await audit(c,'board.create',slug);}
 return redir(c,'/admin/boards');
}
app.post('/admin/boards',c=>saveBoard(c));
app.get('/admin/boards/:id/clone',async c=>{
 const b=await one<Board>(c,'SELECT * FROM boards WHERE id=?',idOf(c.req.param('id')));if(!b)return error(c,'게시판이 없습니다.',404);
 const groups=await all<Group>(c,'SELECT * FROM board_groups ORDER BY sort_order,id LIMIT 100');
 return page(c,'게시판 설정 복제','<p>'+e(b.name)+'의 설정만 복제합니다. 글, 댓글, 파일은 복제하지 않습니다. 새 게시판은 숨김 상태로 생성됩니다.</p>'+form('/admin/boards/'+b.id+'/clone',token(c),input('새 게시판 ID','slug','','text','required minlength="2" maxlength="40"')+input('새 게시판 이름','name',b.name+' 복제','text','required maxlength="80"')+select('그룹','group_id',groups.map(g=>[g.id,g.name]),b.group_id)+button('복제')),200,true);
});
app.post('/admin/boards/:id/clone',async c=>{
 const source=idOf(c.req.param('id')),slug=field(c,'slug').trim(),name=cut(field(c,'name'),80),group=idOf(field(c,'group_id'));
 if(!validSlug(slug)||!name||!await one(c,'SELECT id FROM board_groups WHERE id=?',group))return error(c,'복제 정보를 확인하세요.');
 const cols=optionKeys.join(',');
 const row=await one<{id:number}>(c,'INSERT INTO boards(slug,group_id,name,description,skin,categories,page_size,list_level,read_level,write_level,comment_level,download_level,enabled,sort_order,'+cols+') SELECT ?,?,?,description,skin,categories,page_size,list_level,read_level,write_level,comment_level,download_level,0,sort_order,'+cols+' FROM boards WHERE id=? ON CONFLICT DO NOTHING RETURNING id',slug,group,name,source);
 if(!row)return error(c,'원본 게시판이 없거나 이미 사용 중인 ID입니다.',409);
 await audit(c,'board.clone',source+'->'+row.id);
 return redir(c,'/admin/boards/'+row.id);
});
app.post('/admin/boards/:id',async c=>{const b=await one<Board>(c,'SELECT * FROM boards WHERE id=?',idOf(c.req.param('id')));if(!b)return error(c,'게시판이 없습니다.',404);return saveBoard(c,b);});
app.get('/admin/users',async c=>{
 const q=cut(c.req.query('q')||'',80),status=c.req.query('status')||'',grade=c.req.query('level')||'',before=idOf(c.req.query('before')),after=before?0:idOf(c.req.query('after')),role=c.req.query('role')||'',verified=c.req.query('verified')||'';
 const extra=memberExtraFilters(role,verified),bounded=!!(role||verified);
 if(!extra||!['','0','1','withdrawn'].includes(status)||(grade&&!/^[1-9]$|^10$/.test(grade))||(bounded&&after))return error(c,'회원 검색 조건을 확인하세요.');
 const where:string[]=[...extra.where],args:unknown[]=[...extra.args];
 if(q){const like='%'+escapeLike(q)+'%';where.push("(username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')");args.push(like,like,like);}
 if(status==='withdrawn'){where.push('withdrawn_at IS NOT NULL');}
 else if(status==='0'||status==='1'){where.push('active=? AND withdrawn_at IS NULL');args.push(Number(status));}
 if(/^[1-9]$|^10$/.test(grade)){where.push('level=?');args.push(Number(grade));}
 const top=bounded&&!before?await one<{max_id:number}>(c,'SELECT COALESCE(MAX(id),0) AS max_id FROM users'):null;
 const upper=before||searchStart(top?.max_id??0),low=bounded?Math.max(1,upper-SEARCH_SPAN):1;
 if(bounded){where.push('id>=? AND id<?');args.push(low,upper);}
 else if(before||after){where.push(before?'id<?':'id>?');args.push(before||after);}
 const result=await all<User>(c,'SELECT id,username,email,display_name,role,level,active,created_at,point_balance,withdrawn_at,recovery_blocked,email_verified_at FROM users'+(bounded?' NOT INDEXED':'')+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY id '+(after?'ASC':'DESC')+' LIMIT 51',...args);
 const rows=result.slice(0,50);if(after)rows.reverse();
 const url=(key='',id=0)=>'/admin/users?'+new URLSearchParams({q,status,level:grade,role,verified,...(key?{[key]:String(id)}:{})});
 const filters='<form method="get" action="/admin/users"><div class="form-grid">'+input('아이디·닉네임·이메일 검색','q',q,'search','maxlength="80"')+radioOptions('회원 상태','status',[['','전체'],[1,'정상'],[0,'차단'],['withdrawn','탈퇴']],status)+select('회원 등급','level',[['','전체'],...levels.slice(1)],grade)+radioOptions('계정 역할','role',[['','전체'],['member','일반 회원'],['admin','관리자']],role)+radioOptions('이메일 인증','verified',[['','전체'],['yes','인증 완료'],['no','미인증']],verified)+'</div>'+button('검색')+'</form>';
 const prev=!bounded&&rows.length&&(after?result.length>50:!!before),next=bounded?(result.length>50?rows[rows.length-1].id:low>1?low:0):(rows.length&&(after||result.length>50)?rows[rows.length-1].id:0);
 return page(c,'회원 관리',filters+(bounded?'<p class="muted">역할·이메일 인증 필터는 '+SEARCH_SPAN+'개 회원 번호 단위로 검색합니다. 다음 검색 구간을 이용하세요.</p>':'')+table(['ID','아이디','닉네임','이메일','등급','상태','포인트','가입일','관리'],rows.map(u=>[String(u.id),e(u.username),e(u.display_name),e(u.email)+(u.email_verified_at?' · 인증':' · 미인증'),e(u.role==='admin'?'최고관리자':u.level),memberState(u,now()),e(u.point_balance.toLocaleString('ko-KR')),fmtDate(u.created_at),u.role==='admin'?'보호됨':link('/admin/users/'+u.id,'수정')+' · '+link('/admin/points?user_id='+u.id,'포인트')]))+'<div class="pagination">'+(before||after?link(url(),'처음'):'')+(prev?link(url('after',rows[0].id),'이전'):'')+(next?link(url('before',next),bounded?'다음 검색 구간':'다음'):'')+'</div>',200,true);
});
app.get('/admin/users/:id',async c=>{
 const u=await one<User>(c,'SELECT id,username,email,display_name,role,level,active,withdrawn_at,recovery_blocked,email_verified_at,point_balance,created_at FROM users WHERE id=?',idOf(c.req.param('id')));
 if(!u||u.role==='admin')return error(c,'관리자 계정은 보호됩니다.',403);
 const info='<p>이메일: '+e(u.email)+' · '+(u.email_verified_at?'인증 완료':'미인증')+' · 상태: '+e(memberState(u,now()))+'</p><p class="muted">가입일 '+fmtDate(u.created_at)+' · 등급 '+e(u.level)+' · 현재 포인트 '+e(u.point_balance.toLocaleString('ko-KR'))+' P · '+link('/admin/points?user_id='+u.id,'포인트 내역')+'</p>';
 if(u.withdrawn_at!==null)return page(c,'탈퇴 회원 관리',info+'<p>탈퇴 요청일: '+fmtDate(u.withdrawn_at)+' · 복구 기한: '+fmtDate(u.withdrawn_at+RECOVERY_SECONDS)+'</p><p class="muted">일반 회원 활성화로 탈퇴를 우회할 수 없습니다. 본인 복구 허용 여부만 변경할 수 있습니다.</p>'+form('/admin/users/'+u.id+'/recovery',token(c),'<input type="hidden" name="withdrawn_at" value="'+u.withdrawn_at+'">'+radioOptions('본인 복구','blocked',[[0,'허용'],[1,'차단']],u.recovery_blocked)+button('복구 정책 저장')),200,true);
 return page(c,'회원 수정',info+'<p>'+link('/admin/staff/member/'+u.id,'회원별 위임 권한 관리','btn secondary')+'</p>'+form('/admin/users/'+u.id,token(c),input('아이디','username',u.username,'text','readonly')+input('닉네임','display_name',u.display_name,'text','required maxlength="40"')+select('등급','level',levels.slice(1,10),u.level)+radioOptions('상태','active',[[1,'정상'],[0,'차단']],u.active)+button('저장')),200,true);
});
app.post('/admin/users/:id',async c=>{
 const id=idOf(c.req.param('id')),u=await one<User>(c,'SELECT id,role,withdrawn_at FROM users WHERE id=?',id);
 if(!u||u.role==='admin')return error(c,'관리자 계정은 보호됩니다.',403);
 if(u.withdrawn_at!==null)return error(c,'탈퇴 회원은 복구 정책 화면에서 관리하세요.',409);
 const name=cut(field(c,'display_name'),40),lvl=intRange(field(c,'level'),1,9,2),active=field(c,'active')==='1'?1:0;
 if(!name)return error(c,'닉네임을 입력하세요.');
 const result=await c.env.DB.batch([stmt(c,"UPDATE users SET display_name=?,level=?,active=? WHERE id=? AND role='member' AND withdrawn_at IS NULL RETURNING id",name,lvl,active,id),stmt(c,"DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND withdrawn_at IS NULL)",id,id),stmt(c,"INSERT INTO audit_log(actor_id,action,target) SELECT ?,'member.update',CAST(id AS TEXT) FROM users WHERE id=? AND role='member' AND withdrawn_at IS NULL",viewer(c)!.id,id)]);
 if(!result[0].results.length)return error(c,'회원 상태가 변경되었습니다.',409);
 return redir(c,'/admin/users');
});
app.post('/admin/users/:id/recovery',async c=>{
 const id=idOf(c.req.param('id')),when=idOf(field(c,'withdrawn_at')),blocked=field(c,'blocked');
 if(!id||!when||!['0','1'].includes(blocked))return error(c,'복구 정책을 확인하세요.');
 if(!await rate(c,'recovery-policy:'+viewer(c)!.id,60,3600))return error(c,'요청이 너무 많습니다.',429);
 const r=await one<{id:number}>(c,"UPDATE users SET recovery_blocked=? WHERE id=? AND role='member' AND active=0 AND withdrawn_at=? RETURNING id",Number(blocked),id,when);
 if(!r)return error(c,'탈퇴 회원 상태가 변경되었습니다.',409);
 await audit(c,'member.recovery_policy',id+':'+blocked);return redir(c,'/admin/users/'+id);
});
app.get('/admin/audit',async c=>{
 const raw=c.req.query('action')||'',action=auditAction(raw),before=idOf(c.req.query('before')),after=before?0:idOf(c.req.query('after'));
 if(raw&&!action)return error(c,'작업 구분을 확인하세요.');
 const query=auditQuery(action,before,after),entries=await all<AuditRow>(c,query.sql,...query.args);
 const rows=entries.slice(0,100);if(after)rows.reverse();
 const url=(key='',id=0)=>'/admin/audit?'+new URLSearchParams({action,...(key?{[key]:String(id)}:{})});
 const filters='<form method="get" action="/admin/audit">'+input('작업 구분 (예: board.update)','action',action,'search','maxlength="64"')+button('검색')+'</form>';
 const prev=rows.length&&(after?entries.length>100:!!before),next=rows.length&&(after||entries.length>100);
 return page(c,'운영 기록',filters+table(['작업','대상','처리자','일자'],rows.map(x=>[link('/admin/audit?'+new URLSearchParams({action:x.action}),x.action),e(x.target),e(x.display_name),fmtDate(x.created_at)]))+'<div class="pagination">'+(before||after?link(url(),'처음'):'')+(prev?link(url('after',rows[0].id),'이전'):'')+(next?link(url('before',rows[rows.length-1].id),'다음'):'')+'</div>',200,true);
});
app.notFound(c=>error(c,'페이지가 없습니다.',404));
app.onError((err,c)=>{console.error('CloudBoard request failed',err.name);return c.html('<!doctype html><html lang="ko"><meta charset="utf-8"><h1>일시적인 오류입니다.</h1><p>다시 시도해주세요.</p></html>',500);});
export default {fetch:app.fetch,scheduled:async(controller:ScheduledController,env:Bindings,ctx:ExecutionContext)=>{ctx.waitUntil(maintain(env.DB,env.FILES,Math.floor(controller.scheduledTime/1000)).then(result=>console.log('CloudBoard maintenance',result)).catch(()=>console.error('CloudBoard maintenance failed; will retry')));}};
