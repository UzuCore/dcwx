// Historical reply-policy queries used solely to verify preserved legacy relationships.
import {groupGate} from '../../src/group-access.ts';
import {postReplyDepth} from '../../src/comment-privacy.ts';
const boardGate="EXISTS(SELECT 1 FROM boards b WHERE b.id=p.board_id AND b.enabled=1 AND b.reply_enabled=1 AND b.secret_mode<>2 AND b.list_level<=? AND b.read_level<=? AND "+groupGate('b.group_id','?','?=1')+" AND (b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')='0'))";
export const replyParentSql="SELECT p.id,p.title FROM posts p WHERE p.id=? AND p.board_id=? AND p.deleted=0 AND p.secret=0 AND "+boardGate;
export const replyRootSql=replyParentSql+" AND "+postReplyDepth('p.id','p.board_id');
export const replyChildrenSql="SELECT p.id,p.title FROM posts p INDEXED BY posts_reply_idx WHERE p.board_id=? AND p.parent_post_id=? AND p.parent_post_id IS NOT NULL AND p.deleted=0 AND p.secret=0 AND "+boardGate+" AND EXISTS(SELECT 1 FROM posts parent WHERE parent.id=p.parent_post_id AND parent.board_id=p.board_id AND parent.deleted=0 AND parent.secret=0) ORDER BY p.id DESC LIMIT 21";
