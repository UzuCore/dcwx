import {groupGate} from './group-access.ts';
import {boardSql} from './page-data.ts';
import {authorPhotoKindSql} from './profile-photo.ts';
import {galleryPageQuery} from './thumbnails.ts';

export const boardListFields='p.id,p.title,p.category,p.pinned,p.created_at,p.author_id,CASE WHEN p.author_id=-1 THEN p.guest_name ELSE u.display_name END AS display_name,u.profile_public*u.active AS profile_public,'+authorPhotoKindSql+',p.comment_count,p.secret,p.good_count,p.bad_count,p.view_count';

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
