import type {Board} from './views';
import {groupGate,publicGroup} from './group-access.ts';
import {publishedArchiveNav} from './legacy-archive.ts';
export type NavBoard=Pick<Board,'id'|'slug'|'group_id'|'name'|'description'>;
export type FrameGroup={id:number;name:string;sort_order:number};
export type Setting={key:string;value:string};
export const settingsSql="SELECT key,value FROM settings WHERE key NOT IN('oauth_config_google','oauth_config_naver','oauth_config_kakao','mail_config_resend','mail_config_gmail','mail_config_gmail_pending','mail_config_provider','mail_config_gmail_sender')";
export const navSql='WITH actor AS (SELECT ? AS lvl,? AS admin,? AS uid) SELECT navb.id,navb.slug,navb.group_id,navb.name,navb.description FROM boards navb CROSS JOIN actor WHERE (navb.enabled=1 AND navb.list_level<=actor.lvl AND '+groupGate('navb.group_id','actor.uid','actor.admin=1')+') OR '+publishedArchiveNav('navb','max(1,actor.lvl)')+' ORDER BY navb.sort_order,navb.id LIMIT 100';
export const groupsSql='WITH actor AS (SELECT ? AS admin,? AS uid,? AS lvl) SELECT g.id,g.name,g.sort_order FROM board_groups g CROSS JOIN actor WHERE '+groupGate('g.id','actor.uid','actor.admin=1')+' OR EXISTS(SELECT 1 FROM boards navb WHERE navb.group_id=g.id AND '+publishedArchiveNav('navb','max(1,actor.lvl)')+') ORDER BY g.sort_order,g.id LIMIT 100';
export const boardSql='SELECT b.*,EXISTS(SELECT 1 FROM legacy_service_board_policies bp JOIN legacy_live_releases lr ON lr.source=bp.source WHERE bp.board_id=b.id) AS legacy_live,'+publicGroup()+' AS group_public FROM boards b WHERE slug=? AND (enabled=1 OR ?=1) AND '+groupGate('b.group_id','?','?=1');
export const asSettings=(rows:Setting[])=>Object.fromEntries(rows.map(x=>[x.key,x.value]));
export function sessionLookupSql(includeAvatar:boolean){
 return 'SELECT u.id,u.username,u.display_name,u.role,u.level,u.active'+(includeAvatar?',f.user_id IS NOT NULL AS has_photo,f.data_base64 AS avatar_data,f.mime AS avatar_mime':'')+' FROM sessions s JOIN users u ON u.id=s.user_id'+(includeAvatar?' LEFT JOIN profile_photos f ON f.user_id=u.id':'')+' WHERE s.token_hash=? AND s.expires_at>? AND u.active=1';
}
// Reuse the public frame and resolve the first search window in one batch.
// The admin filter still includes disabled boards, unlike public navigation.
export async function loadSearchFrame(db:D1Database,level:number,admin:boolean,uid:number,first:boolean,extra:readonly D1PreparedStatement[]=[]){
 const statements=[db.prepare(settingsSql),db.prepare(navSql).bind(level,admin?1:0,uid)];
 if(admin)statements.push(db.prepare('SELECT id,slug,group_id,name,description FROM boards ORDER BY sort_order,id LIMIT 100'));
 if(first)statements.push(db.prepare('SELECT COALESCE(MAX(id),0) AS max_id FROM posts'));
 const result=await db.batch([...statements,...extra]),boards=result[1].results as NavBoard[];
 const maxId=first?(result[admin?3:2].results[0] as {max_id:number}|undefined)?.max_id??0:0;
 return {settings:asSettings(result[0].results as Setting[]),boards,searchBoards:admin?result[2].results as NavBoard[]:boards,maxId,extra:result.slice(statements.length)};
}
// One D1 transport round trip; all reads remain on the primary.
export async function loadPageFrame(db:D1Database,level:number,admin:boolean,home=false,slug?:string,uid=0,extra:readonly D1PreparedStatement[]=[]){
 const statements=[db.prepare(settingsSql),db.prepare(navSql).bind(level,admin?1:0,uid)];
 if(home)statements.push(db.prepare(groupsSql).bind(admin?1:0,uid,level));
 if(slug!==undefined)statements.push(db.prepare(boardSql).bind(slug,admin?1:0,admin?1:0,uid));
 const result=await db.batch([...statements,...extra]);
 return {settings:asSettings(result[0].results as Setting[]),boards:result[1].results as NavBoard[],groups:home?result[2].results as FrameGroup[]:[],board:slug===undefined?null:(result[home?3:2].results[0] as Board|undefined)??null,extra:result.slice(statements.length)};
}
