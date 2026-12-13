import {escapeHtml as e} from './security.ts';
import {feedTitle} from './post-list-markup.ts';
import {publicGroup} from './group-access.ts';
import {publishedArchiveNav,publishedArchivePostGate} from './legacy-archive.ts';
export const DISCOVERY_WINDOW=500,NOTICE_WINDOW=100;
export const HOME_KEYS=['home_layout','home_latest','home_popular','home_notice','home_items'] as const;
export type HomeConfig={home_layout:'feed-first'|'boards-first';home_latest:'0'|'1';home_popular:'0'|'1';home_notice:'0'|'1';home_items:'5'|'8'|'10'};
const defaults:HomeConfig={home_layout:'feed-first',home_latest:'1',home_popular:'1',home_notice:'1',home_items:'5'};
export function validHomeConfig(raw:Record<string,string|undefined>):HomeConfig|null{
 if(!['feed-first','boards-first'].includes(raw.home_layout??'')||!['5','8','10'].includes(raw.home_items??'')||!(['home_latest','home_popular','home_notice'] as const).every(k=>raw[k]==='0'||raw[k]==='1'))return null;
 return Object.fromEntries(HOME_KEYS.map(k=>[k,raw[k]])) as HomeConfig;
}
export function homeConfig(settings:Record<string,string>):HomeConfig{
 return validHomeConfig(Object.fromEntries(HOME_KEYS.map(k=>[k,settings[k]??defaults[k]])))??{...defaults};
}
export type HomeRow={id:number;slug:string;board_name:string;title:string;created_at:number;good_count:number;comment_count:number;section:'latest'|'popular'|'notice'};
const homeBoardGate="(b.enabled=1 AND b.list_level<=actor.lvl AND b.read_level<=actor.lvl AND (b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')<>'1') AND "+publicGroup()+")";
const homePostGate="p.deleted=0 AND p.secret=0 AND ("+homeBoardGate+" OR "+publishedArchivePostGate('p','b','max(1,actor.lvl)')+")";
export const BOARD_RECENT_WINDOW=100;
export type BoardRecentRow={board_id:number;slug:string;board_name:string;entries_json:string};
type RecentEntry=Pick<HomeRow,'id'|'title'|'created_at'|'comment_count'>;
// Resolve the exact same defaults/validation inside D1 for the home snapshot.
// This avoids a transport just to determine feed switches and limits.
const homeConfigCtes="home_raw AS MATERIALIZED (SELECT "+HOME_KEYS.map(k=>"COALESCE((SELECT value FROM settings WHERE key='"+k+"'),'"+defaults[k]+"') AS "+k).join(',')+"), home_valid AS MATERIALIZED (SELECT *,home_layout IN ('feed-first','boards-first') AND home_items IN ('5','8','10') AND home_latest IN ('0','1') AND home_popular IN ('0','1') AND home_notice IN ('0','1') AS valid FROM home_raw), home_cfg AS MATERIALIZED (SELECT "+HOME_KEYS.map(k=>"CASE WHEN valid THEN "+k+" ELSE '"+defaults[k]+"' END AS "+k).join(',')+" FROM home_valid)";
const homeSwitch=(key:'latest'|'popular'|'notice')=>"(SELECT home_"+key+" FROM home_cfg)='1'";
const homeTake="CAST((SELECT home_items FROM home_cfg) AS INTEGER)";
const recentSql=(ctes:string,take:string,ids:string,enabled:string)=>"WITH actor AS (SELECT CAST(? AS INTEGER) AS lvl)"+ctes+" SELECT b.id AS board_id,b.slug,b.name AS board_name,(SELECT json_group_array(json_object('id',id,'title',title,'created_at',created_at,'comment_count',comment_count)) FROM (SELECT p.id,p.title,p.created_at,p.comment_count FROM (SELECT id FROM posts INDEXED BY posts_board_recent_idx WHERE board_id=b.id AND deleted=0 ORDER BY id DESC LIMIT "+BOARD_RECENT_WINDOW+") c CROSS JOIN posts p ON p.id=c.id WHERE "+homePostGate+" ORDER BY p.id DESC LIMIT "+take+")) AS entries_json FROM boards b CROSS JOIN actor WHERE "+enabled+" AND b.id IN ("+ids+") AND ("+homeBoardGate+" OR "+publishedArchiveNav('b','max(1,actor.lvl)')+") ORDER BY b.sort_order,b.id";
// Per-board indexed windows keep quieter boards visible even when a busy
// board fills the global feed. Return empty eligible boards in the same query.
export function boardRecentQuery(config:HomeConfig,level:number,boardIds:readonly number[]){
 const ids=[...new Set(boardIds.filter(id=>Number.isSafeInteger(id)&&id>0))].slice(0,100);
 if(config.home_latest!=='1'||!ids.length)return null;
 return {sql:recentSql('','?','SELECT value FROM json_each(?)','1'),args:[level,Number(config.home_items),JSON.stringify(ids)]};
}
// navigationSql is the same fixed, bounded query used by the page frame.
export function boardRecentSnapshotQuery(level:number,navigationSql:string,admin:boolean,uid:number){
 return {sql:recentSql(', '+homeConfigCtes,homeTake,'SELECT id FROM ('+navigationSql+') WHERE id BETWEEN 1 AND '+Number.MAX_SAFE_INTEGER,homeSwitch('latest')),args:[level,level,admin?1:0,uid]};
}
export function homeQueries(config:HomeConfig|null,level:number){
 const dynamic=config===null,take=config?Number(config.home_items):0,queries:{sql:string;args:(string|number)[]}[]=[];
 const prefix="WITH actor AS (SELECT CAST(? AS INTEGER) AS lvl), "+(dynamic?homeConfigCtes+", ":"");
 const limit=dynamic?homeTake:'?';
 // A bounded candidate set is selected before filtering. Restriction is checked again
 // in the same SQL statement; no title, score or text from inaccessible posts is returned.
 const projection="p.id,b.slug,b.name AS board_name,p.title,p.created_at,p.good_count,p.comment_count";
 const eligible="SELECT "+projection+" FROM candidates c CROSS JOIN posts p ON p.id=c.id CROSS JOIN boards b ON b.id=p.board_id CROSS JOIN actor WHERE "+homePostGate;
 const picks:string[]=[];
 if(dynamic||config.home_latest==='1')picks.push("SELECT 'latest' AS section,* FROM (SELECT * FROM eligible"+(dynamic?" WHERE "+homeSwitch('latest'):"")+" ORDER BY id DESC LIMIT "+limit+")");
 if(dynamic||config.home_popular==='1')picks.push("SELECT 'popular' AS section,* FROM (SELECT * FROM eligible WHERE (good_count>0 OR comment_count>0)"+(dynamic?" AND "+homeSwitch('popular'):"")+" ORDER BY good_count DESC,comment_count DESC,id DESC LIMIT "+limit+")");
 if(picks.length)queries.push({sql:prefix+"candidates AS MATERIALIZED (SELECT id FROM posts INDEXED BY posts_moderation_idx WHERE deleted=0 ORDER BY id DESC LIMIT "+(dynamic?"CASE WHEN "+homeSwitch('latest')+" OR "+homeSwitch('popular')+" THEN "+DISCOVERY_WINDOW+" ELSE 0 END":DISCOVERY_WINDOW)+"), eligible AS MATERIALIZED ("+eligible+") "+picks.join(' UNION ALL '),args:[level,...(dynamic?[]:picks.map(()=>take))]});
 if(dynamic||config.home_notice==='1')queries.push({sql:prefix+"candidates AS MATERIALIZED (SELECT id FROM posts INDEXED BY posts_public_notice_idx WHERE deleted=0 AND secret=0 AND pinned=1 ORDER BY id DESC LIMIT "+(dynamic?"CASE WHEN "+homeSwitch('notice')+" THEN "+NOTICE_WINDOW+" ELSE 0 END":NOTICE_WINDOW)+") SELECT 'notice' AS section,* FROM ("+eligible+" AND p.pinned=1 ORDER BY p.id DESC LIMIT "+limit+")",args:[level,...(dynamic?[]:[take])]});
 return queries;
}
export async function loadHomeRows(db:D1Database,config:HomeConfig,level:number){
 const queries=homeQueries(config,level);
 if(!queries.length)return [];
 const result=await db.batch(queries.map(q=>db.prepare(q.sql).bind(...q.args)));
 return result.flatMap(r=>r.results as HomeRow[]);
}
const date=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit'});
export function boardRecentFeed(rows:readonly BoardRecentRow[]){
 if(!rows.length)return '';
 return '<section class="board-recent-feed" aria-label="게시판별 최근게시물"><h2 class="board-recent-title">게시판별 최근게시물</h2><div class="home-feed board-recent-grid">'+rows.map(b=>{
  const url='/board/'+e(encodeURIComponent(b.slug)),name=e(b.board_name),entries=JSON.parse(b.entries_json) as RecentEntry[];
  return '<section class="home-feed-panel" data-board-recent="'+e(b.slug)+'"><div class="feed-heading"><h2><a href="'+url+'">'+name+'</a></h2><a class="board-recent-more" href="'+url+'" aria-label="'+name+' 더보기">더보기 <span aria-hidden="true">›</span></a></div>'+
   (entries.length?'<ul class="feed-rows">'+entries.map(r=>'<li>'+feedTitle(url+'/post/'+r.id,r.title,r.comment_count)+'<span class="feed-meta">'+e(date.format(new Date(r.created_at*1000)))+'</span></li>').join('')+'</ul>':'<p class="empty">표시할 게시글이 없습니다.</p>')+'</section>';
 }).join('')+'</div></section>';
}
export function homeFeed(config:HomeConfig,rows:readonly HomeRow[]){
 const labels={notice:'공지사항',latest:'최신 게시글',popular:'인기 게시글'} as const;
 const sections=(['notice','latest','popular'] as const).filter(k=>config['home_'+k as 'home_notice'|'home_latest'|'home_popular']==='1');
 if(!sections.length)return '';
 return '<div class="home-feed">'+sections.map(k=>{
  const entries=rows.filter(r=>r.section===k);
  return '<section class="home-feed-panel" data-feed-section="'+k+'"><div class="feed-heading"><h2>'+labels[k]+'</h2><span class="muted">'+(k==='popular'?'추천 · 댓글 순':k==='notice'?'최근 공지':'최근 등록')+'</span></div>'+
  (entries.length?'<ul class="feed-rows">'+entries.map(r=>'<li><span class="feed-board">'+e(r.board_name)+'</span>'+feedTitle('/board/'+encodeURIComponent(r.slug)+'/post/'+r.id,r.title,r.comment_count)+'<span class="feed-meta">'+(k==='popular'?'추천 '+r.good_count:e(date.format(new Date(r.created_at*1000))))+'</span></li>').join('')+'</ul>':'<p class="empty">표시할 게시글이 없습니다.</p>')+'</section>';
 }).join('')+'</div><p class="muted feed-note">최신·인기: 최근 '+DISCOVERY_WINDOW+'개 게시 기록 기준 · 공지: 최근 '+NOTICE_WINDOW+'개 공지 후보 · 비밀글과 현재 열람 제한 글은 제외합니다.</p>';
}
export type BoardOrder='latest'|'popular'|'comments'|'views';
export const boardOrder=(s:string):BoardOrder|null=>s==='latest'||s==='popular'||s==='comments'||s==='views'?s:null;
export const rankedOrderSql=(order:Exclude<BoardOrder,'latest'>)=>order==='views'?'p.view_count DESC,p.id DESC':order==='popular'?'p.good_count DESC,p.comment_count DESC,p.id DESC':'p.comment_count DESC,p.good_count DESC,p.id DESC';
export const boardCandidatesSql="WITH candidates AS MATERIALIZED (SELECT id FROM posts INDEXED BY posts_board_recent_idx WHERE board_id=? AND deleted=0 ORDER BY id DESC LIMIT "+DISCOVERY_WINDOW+") ";
export function boardSearchClause(mode:'all'|'title'|'body',bodyAllowed:boolean){
 if(mode==='body')return {sql:bodyAllowed?"p.body LIKE ? ESCAPE '\\'":"0",patterns:bodyAllowed?1:0};
 if(mode==='all'&&bodyAllowed)return {sql:"(p.title LIKE ? ESCAPE '\\' OR p.body LIKE ? ESCAPE '\\')",patterns:2};
 return {sql:"p.title LIKE ? ESCAPE '\\'",patterns:1};
}
