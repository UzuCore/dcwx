// Only the author, post owner, immediate parent author and administrator
// can read a private comment. Aliases/expressions are supplied by source code,
// never request data. Deleted parent ownership still identifies a recipient.
export const commentVisible=(comment='c',post='p',uid='actor.uid',admin='actor.admin=1')=>
 "("+comment+".secret=0 OR "+admin+" OR "+comment+".author_id="+uid+" OR "+post+".author_id="+uid+" OR EXISTS(SELECT 1 FROM comments cp WHERE cp.id="+comment+".parent_id AND cp.post_id="+comment+".post_id AND cp.author_id="+uid+"))";
export const replyDepth=10;
// Count the active target and its ancestors. Deleted ancestors retain their
// immutable relationships, and cannot be used as new immediate targets.
export const postReplyDepth=(id:string,board:string)=>"EXISTS(WITH RECURSIVE chain(id,parent_id,depth) AS (SELECT z.id,z.parent_post_id,1 FROM posts z WHERE z.id="+id+" AND z.board_id="+board+" AND z.secret=0 UNION ALL SELECT z.id,z.parent_post_id,ch.depth+1 FROM chain ch JOIN posts z ON z.id=ch.parent_id AND z.board_id="+board+" AND z.secret=0 WHERE ch.depth<"+replyDepth+") SELECT 1 FROM chain WHERE parent_id IS NULL AND depth<"+replyDepth+")";
export function commentSecret(raw:string){return raw===''||raw==='0'?0:raw==='1'?1:null;}
