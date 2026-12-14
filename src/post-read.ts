import {accessGate} from './access-points.ts';
import {groupGate} from './group-access.ts';
import {authorPhotoKindSql} from './profile-photo.ts';
import {commentVisible} from './comment-privacy.ts';
import {commentPageLimitSql} from './comment-paging.ts';
import {attachmentListSql} from './storage.ts';
import {archiveMediaListSql,archiveAdminSourceSql,liveArchivePresentationSql,liveArchiveSourceSql} from './legacy-archive.ts';
import {neighborIdSql} from './post-neighbors.ts';

const original="EXISTS(SELECT 1 FROM legacy_complete_records lr WHERE lr.kind='post' AND lr.post_id=p.id AND lr.target_id=p.id)";
const actor="WITH actor AS (SELECT ? AS uid,? AS admin) ";
const selection=(selector:'id'|'slug',allowLocked:boolean)=>" FROM posts p JOIN users u ON u.id=p.author_id JOIN boards b ON b.id=p.board_id CROSS JOIN actor WHERE p.id=? AND "+(selector==='slug'?'b.slug=?':'p.board_id=?')+" AND p.deleted=0 AND (actor.admin=1 OR (b.enabled=1 AND b.list_level<=? AND b.read_level<=? AND (p.secret=0 OR p.author_id=actor.uid))) AND "+groupGate()+(allowLocked?'':' AND '+accessGate('read'));

// A fixed selector lets the read-only detail route resolve the post and board
// in one D1 batch. Mutation routes retain the existing board-ID predicate.
export function postReadSql(selector:'id'|'slug',allowLocked=false,neighbors=false){
 const eligibility="(actor.admin=1 OR n.secret=0 OR n.author_id=actor.uid) AND "+accessGate('read','actor.uid','actor.admin=1','n');
 const live="EXISTS(SELECT 1 FROM legacy_service_board_policies bp JOIN legacy_live_releases lr ON lr.source=bp.source WHERE bp.board_id=b.id)";
 const neighbor=(previous:boolean)=>"CASE WHEN "+accessGate('read')+" THEN CASE WHEN "+live+" THEN "+neighborIdSql(previous,true,eligibility)+" ELSE "+neighborIdSql(previous,false,eligibility)+" END END";
 const adjacent=neighbors?", "+neighbor(true)+" AS previous_id, "+neighbor(false)+" AS next_id":"";
 return actor+"SELECT p.*,"+original+" AS legacy_original,EXISTS(SELECT 1 FROM legacy_complete_records lr JOIN legacy_live_releases live ON live.source=lr.source WHERE lr.kind='post' AND lr.post_id=p.id AND lr.target_id=p.id) AS legacy_live,CASE WHEN p.author_id=-1 THEN p.guest_name ELSE u.display_name END AS display_name,u.profile_public*u.active AS profile_public,"+authorPhotoKindSql+",b.read_cost,b.download_cost,CASE WHEN "+accessGate('read')+" THEN 1 ELSE 0 END AS read_unlocked,CASE WHEN "+accessGate('download')+" THEN 1 ELSE 0 END AS download_unlocked"+adjacent+selection(selector,allowLocked);
}

export function detailCommentSql(after:number,before:number){
 return actor+"SELECT c.id,EXISTS(SELECT 1 FROM legacy_complete_records lr WHERE lr.kind='comment' AND lr.post_id=c.post_id AND lr.target_id=c.id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases live WHERE live.source=lr.source)) AS legacy_original,c.author_id,c.body,c.secret,c.created_at,c.parent_id,c.edited_at,CASE WHEN c.author_id=-1 THEN c.guest_name ELSE u.display_name END AS display_name,u.profile_public*u.active AS profile_public,"+authorPhotoKindSql+" FROM comments c JOIN users u ON u.id=c.author_id JOIN posts p ON p.id=c.post_id CROSS JOIN actor WHERE c.post_id=? AND c.deleted=0 AND "+commentVisible()+(after?' AND c.id>?':before?' AND c.id<?':'')+" ORDER BY c.id "+(before?'DESC':'ASC')+" LIMIT "+commentPageLimitSql;
}
export const detailInteractionSql='SELECT (SELECT kind FROM post_reactions WHERE post_id=? AND user_id=?) AS reaction,EXISTS(SELECT 1 FROM scraps WHERE post_id=? AND user_id=?) AS saved';
export type DetailQuery={sql:string;args:(number|string)[]};
// The same live read gate is applied before any dependent data can leave D1.
// Only the route's requested slug is accepted; old moved URLs still use their
// separate redirect path. Original media retain their own independent gates.
export function detailQueries(slug:string,id:number,uid:number,admin:boolean,level:number,after=0,before=0){
 const args=[uid,admin?1:0,id,slug,level,level];
 const target=actor+"SELECT p.id,b.enabled,"+original+" AS legacy_original"+selection('slug',false)+" AND b.list_level<=? AND b.read_level<=?";
 const guard=(sql:string,params:(number|string)[],condition='1',order=''):DetailQuery=>({sql:"WITH detail_target AS MATERIALIZED ("+target+") SELECT child.* FROM detail_target t CROSS JOIN ("+sql+") child WHERE "+condition+(order?' ORDER BY '+order:''),args:[...args,level,level,...params]});
 const post={sql:postReadSql('slug',true,true),args};
 const comments=guard(detailCommentSql(after,before),[uid,admin?1:0,id,...(after||before?[after||before]:[])],'1','child.id '+(before?'DESC':'ASC'));
 const files=guard(attachmentListSql,[id],'1','child.id');
 const interactions=uid?guard(detailInteractionSql,[id,uid,id,uid]):null;
 const live=[uid,admin?1:0,level,slug,id];
 const media=guard(liveArchivePresentationSql,live,'t.legacy_original=1'+(admin?' AND t.enabled<>0':''),'child.kind,child.ordinal,child.id');
 const source=guard(liveArchiveSourceSql,live,'t.legacy_original=1'+(admin?' AND t.enabled<>0':''));
 const heldMedia=admin?guard(archiveMediaListSql,[uid,id],'t.legacy_original=1 AND t.enabled=0','child.kind,child.ordinal,child.id'):null;
 const heldSource=admin?guard(archiveAdminSourceSql,[uid,id],'t.legacy_original=1 AND t.enabled=0'):null;
 return {post,comments,files,interactions,media,source,heldMedia,heldSource};
}
