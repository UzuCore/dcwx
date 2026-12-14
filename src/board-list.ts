import {groupGate} from './group-access.ts';
import {boardSql} from './page-data.ts';
import {authorPhotoKindSql} from './profile-photo.ts';
import {galleryPageQuery} from './thumbnails.ts';
import {escapeLike,intRange} from './security.ts';
import {DISCOVERY_WINDOW,rankedOrderSql,type BoardOrder} from './discovery.ts';

export const boardListFields='p.id,p.title,p.category,p.pinned,p.created_at,p.author_id,CASE WHEN p.author_id=-1 THEN p.guest_name ELSE u.display_name END AS display_name,u.profile_public*u.active AS profile_public,'+authorPhotoKindSql+',p.comment_count,p.secret,p.good_count,p.bad_count,p.view_count';
export function boardTotalQuery(slug:string,level:number,admin:boolean,uid:number){
 const scope=admin?-2:0;
 return {sql:"WITH target AS MATERIALIZED (SELECT id FROM ("+boardSql+") WHERE list_level<=?) SELECT COALESCE((SELECT total FROM board_post_totals WHERE board_id=target.id AND scope_id=?),0)"+(!admin&&uid>0?"+COALESCE((SELECT total FROM board_post_totals WHERE board_id=target.id AND scope_id=?),0)":"")+" AS total FROM target",args:[slug,admin?1:0,admin?1:0,uid,level,scope,...(!admin&&uid>0?[uid]:[])]};
}

// First unfiltered page only. Resolve the same accessible board by slug
// and use its current size/order in SQL, so the page frame can batch it.
// Separate bounded branches keep the existing indexes usable (no CASE sort
// over the full board), with the original inner author join in each branch.
export function initialBoardListQuery(slug:string,level:number,admin:boolean,uid:number){
 const select=(live:number,order:string)=>"SELECT "+boardListFields+","+(live?"p.created_at":"0")+" AS sort_created FROM posts p JOIN users u ON u.id=p.author_id WHERE p.board_id=(SELECT id FROM target WHERE legacy_live="+live+") AND p.deleted=0"+(admin?"":" AND (p.secret=0 OR p.author_id=?)")+" ORDER BY "+order+" LIMIT COALESCE((SELECT page_size+1 FROM target WHERE legacy_live="+live+"),0)";
 const inner="WITH target AS MATERIALIZED (SELECT * FROM ("+boardSql+") WHERE list_level<=?), normal AS MATERIALIZED ("+select(0,'p.pinned DESC,p.id DESC')+"), chronological AS MATERIALIZED ("+select(1,'p.pinned DESC,p.created_at DESC,p.id DESC')+") SELECT page.*, (SELECT enabled=1 AND skin='gallery' AND gallery_preview=1 AND list_level=0 AND read_level=0 AND (COALESCE((SELECT value FROM settings WHERE key='points_enabled'),'0')<>'1' OR (read_cost=0 AND download_cost=0)) FROM target) AS gallery_enabled FROM (SELECT * FROM normal UNION ALL SELECT * FROM chronological) page";
 return {sql:galleryPageQuery(inner,'p.pinned DESC,p.sort_created DESC,p.id DESC',true),args:[slug,admin?1:0,admin?1:0,uid,level,...(admin?[]:[uid,uid])]};
}

// The board ID has already been resolved by the route. Recheck group access
// at the time the list is read, but do so once per statement rather than
// correlating the same group membership lookup with every matching post.
export function boardListScope(board:number,admin:boolean,uid:number){
 const where=['p.board_id=?','p.deleted=0','EXISTS(SELECT 1 FROM boards b WHERE b.id=? AND '+groupGate('b.group_id','?','?=1')+')'];
 const args:(number|string)[]=[board,board,admin?1:0,uid];
 if(!admin){where.push('(p.secret=0 OR p.author_id=?)');args.push(uid)}
 return {where,args};
}

export type BoardCursor={previous:boolean;pinned:number;id:number;createdAt:number};
export function parseBoardCursor(raw:string,live:boolean):BoardCursor|null{
 const m=(live?/^([np])\.([01])\.(\d{1,16})\.([1-9]\d{0,15})$/:/^([np])\.([01])\.([1-9]\d{0,15})$/).exec(raw);
 return m&&Number.isSafeInteger(Number(m[live?4:3]))&&(!live||Number.isSafeInteger(Number(m[3])))?{previous:m[1]==='p',pinned:Number(m[2]),id:Number(m[live?4:3]),createdAt:live?Number(m[3]):0}:null;
}
export type BoardPageOptions={order:BoardOrder;mode:'all'|'title'|'body';q:string;category:string;page:unknown;cursor:string};
// Non-default lists keep their existing candidate windows, filters, offset
// caps and exact cursor ordering. Resolve policy and limit ranked IDs
// before author/photo projection and public gallery preview. A pinned
// boundary is crossed in the same statement with a bounded second seek.
export function boardPageSnapshotQuery(slug:string,level:number,admin:boolean,uid:number,o:BoardPageOptions){
 const cursor=o.cursor?(parseBoardCursor(o.cursor,true)??parseBoardCursor(o.cursor,false)):null;
 if(o.cursor&&(!cursor||o.order!=='latest'))return null;
 const cursorLive=!!o.cursor&&!!parseBoardCursor(o.cursor,true);
 const points="COALESCE((SELECT value FROM settings WHERE key='points_enabled'),'0')";
 // A denied body-only search cannot match any row. Reject the target before
 // either index seek (including both cursor segments), instead of evaluating
 // a constant-false CASE over every visible post on a large board.
 const boardTarget="SELECT b.*,b.read_level<=? AND (?=1 OR b.read_cost=0 OR "+points+"<>'1') AS body_allowed FROM ("+boardSql+") b WHERE b.list_level<=?";
 const target="target AS MATERIALIZED ("+(o.q&&o.mode==='body'?"SELECT * FROM ("+boardTarget+") WHERE body_allowed=1":boardTarget)+")";
 const args:(number|string)[]=[level,admin?1:0,slug,admin?1:0,admin?1:0,uid,level],ctes=[target];
 const filters:string[]=[],values:(number|string)[]=[];
 if(!admin){filters.push('(p.secret=0 OR p.author_id=?)');values.push(uid)}
 if(o.category){filters.push('p.category=?');values.push(o.category)}
 if(o.q){
  const pattern='%'+escapeLike(o.q)+'%',title="p.title LIKE ? ESCAPE '\\'",body="CASE WHEN (SELECT body_allowed FROM target)=1 THEN p.body LIKE ? ESCAPE '\\' ELSE 0 END";
  filters.push(o.mode==='title'?title:o.mode==='body'?body:'('+title+' OR '+body+')');values.push(pattern,...(o.mode==='all'?[pattern]:[]));
 }
 const predicate=filters.length?' AND '+filters.join(' AND '):'';
 const take="COALESCE((SELECT page_size+1 FROM target),0)";
 const n=intRange(o.page,1,500,1);
 const pageOffset=o.order==='latest'?"COALESCE((SELECT page_size*"+(n-1)+" FROM target),0)":"COALESCE((SELECT page_size*CASE WHEN "+n+"<=("+DISCOVERY_WINDOW+"+page_size-1)/page_size THEN "+(n-1)+" ELSE 0 END FROM target),0)";
 const base=(condition:string,order:string,limit:string,offset?:string,extra='',extraArgs:(number|string)[]=[],ranked=false)=>{
  // The chronological index cannot constrain category. A bounded covering
  // category-index probe rejects missing categories and provably empty deep
  // numbered pages, without forcing a sort of large matching categories.
  // Count only an upper bound on possible matches: permissions, search and
  // the author join can remove rows but cannot add any. The probe skips at
  // most 2,048 entries or one tenth of the requested offset, plus one read.
  const probe=!ranked&&condition==='legacy_live=1'&&o.category?" AND EXISTS(SELECT 1 FROM posts INDEXED BY posts_board_category_idx WHERE board_id=target.id AND deleted=0 AND category=? LIMIT 1 OFFSET "+(cursor?'0':"MIN(2048,COALESCE((SELECT page_size*"+(n-1)+"/10 FROM target),0))")+")":"";
  args.push(...(probe?[o.category]:[]),...values,...extraArgs);
  // Deep chronological pages without LIKE can skip from the covering
  // chronological index, including secrecy/category and author existence.
  // Fetch full post/author fields only after LIMIT/OFFSET; the inner author
  // join still excludes orphaned rows before counting the offset.
  const deferred=!ranked&&!cursor&&condition==='legacy_live=1'&&n>=20&&!o.q;
  const fields=ranked||deferred?'p.id':boardListFields+','+(condition==='legacy_live=1'?'p.created_at':'0')+' AS sort_created';
  const query="SELECT "+fields+" FROM "+(ranked?'candidates k CROSS JOIN posts p ON p.id=k.id':deferred?'posts p INDEXED BY posts_board_chrono_idx':'posts p')+" CROSS JOIN users u ON u.id=p.author_id WHERE p.board_id=(SELECT id FROM target WHERE "+condition+probe+") AND p.deleted=0"+predicate+extra+" ORDER BY "+order+" LIMIT "+limit+(offset?" OFFSET "+offset:"");
  return deferred?"SELECT "+boardListFields+",p.created_at AS sort_created FROM ("+query+") ids CROSS JOIN posts p ON p.id=ids.id CROSS JOIN users u ON u.id=p.author_id":query;
 };
 let picked:string,order:string;
 if(o.order!=='latest'){
  const allowed='body_allowed=1'+(o.order==='views'?" AND enabled=1 AND group_public=1 AND list_level=0 AND read_level=0 AND (read_cost=0 OR "+points+"<>'1') AND (SELECT value FROM settings WHERE key='post_views_enabled')='1'":"");
  ctes.push("candidates AS MATERIALIZED (SELECT id FROM posts INDEXED BY posts_board_recent_idx WHERE board_id=(SELECT id FROM target WHERE "+allowed+") AND deleted=0 ORDER BY id DESC LIMIT "+DISCOVERY_WINDOW+")");
  order='p.pinned DESC,'+rankedOrderSql(o.order);
  ctes.push("picked AS MATERIALIZED ("+base(allowed,order,take,pageOffset,'',[],true)+")");picked='SELECT id FROM picked';
 }else if(cursor){
  const direction=cursor.previous?'ASC':'DESC',comparison=cursor.previous?'>':'<',condition='legacy_live='+(cursorLive?1:0),within=(cursorLive?'p.created_at '+direction+',':'')+'p.id '+direction;
  ctes.push("first_segment AS MATERIALIZED ("+base(condition,within,take,undefined,' AND p.pinned=? AND '+(cursorLive?'(p.created_at,p.id)':'p.id')+comparison+(cursorLive?'(?,?)':'?'),[cursor.pinned,...(cursorLive?[cursor.createdAt,cursor.id]:[cursor.id])])+")");
  const other=cursor.previous?(cursor.pinned===0?1:null):(cursor.pinned===1?0:null);
  if(other!==null){
   ctes.push("second_segment AS MATERIALIZED ("+base(condition,within,"MAX(0,"+take+"-(SELECT COUNT(*) FROM first_segment))",undefined,' AND p.pinned=?',[other])+")");
  }
  picked='SELECT * FROM first_segment'+(other!==null?' UNION ALL SELECT * FROM second_segment':'');
  order='p.pinned '+direction+','+within;
 }else{
  ctes.push("normal AS MATERIALIZED ("+base('legacy_live=0','p.pinned DESC,p.id DESC',"COALESCE((SELECT page_size+1 FROM target WHERE legacy_live=0),0)",pageOffset)+")");
  ctes.push("chronological AS MATERIALIZED ("+base('legacy_live=1','p.pinned DESC,p.created_at DESC,p.id DESC',"COALESCE((SELECT page_size+1 FROM target WHERE legacy_live=1),0)",pageOffset)+")");
  picked='SELECT * FROM normal UNION ALL SELECT * FROM chronological';order='p.pinned DESC,p.sort_created DESC,p.id DESC';
 }
 const gallery="(SELECT enabled=1 AND skin='gallery' AND gallery_preview=1 AND list_level=0 AND read_level=0 AND ("+points+"<>'1' OR (read_cost=0 AND download_cost=0)) FROM target) AS gallery_enabled";
 const inner="WITH "+ctes.join(', ')+" SELECT "+(o.order==='latest'?"page.*,"+gallery+" FROM ("+picked+") page":boardListFields+",CASE WHEN (SELECT legacy_live FROM target)=1 THEN p.created_at ELSE 0 END AS sort_created,"+gallery+" FROM ("+picked+") ids CROSS JOIN posts p ON p.id=ids.id CROSS JOIN users u ON u.id=p.author_id");
 // ORDER BY sort_created is an output alias, not a posts column.
 return {sql:galleryPageQuery(inner,order,true),args};
}
