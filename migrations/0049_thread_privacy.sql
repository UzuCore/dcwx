-- Add private comments without changing any existing comment visibility.
ALTER TABLE comments ADD COLUMN secret INTEGER NOT NULL DEFAULT 0 CHECK(secret IN(0,1));
-- Recover the source flag for released historical comments only.
UPDATE comments SET secret=1 WHERE id IN (
 SELECT r.target_id FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.kind='comment' AND r.original_secret=1
);
CREATE TRIGGER comment_secret_immutable BEFORE UPDATE OF secret ON comments
 WHEN OLD.secret<>NEW.secret BEGIN SELECT RAISE(ABORT,'comment_secret_immutable'); END;
-- Private replies must remain private. A guessed parent ID must not give
-- an unrelated user access or a way to create a public descendant.
DROP TRIGGER comment_parent_guard;
CREATE TRIGGER comment_parent_guard BEFORE INSERT ON comments WHEN NEW.parent_id IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.parent_id=NEW.id OR NOT EXISTS(
  SELECT 1 FROM comments p JOIN posts a ON a.id=p.post_id
  WHERE p.id=NEW.parent_id AND p.post_id=NEW.post_id AND p.deleted=0
  AND (p.secret=0 OR (NEW.secret=1 AND (p.author_id=NEW.author_id OR a.author_id=NEW.author_id
   OR EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.author_id AND u.active=1 AND u.role='admin')
   OR EXISTS(SELECT 1 FROM comments cp WHERE cp.id=p.parent_id AND cp.post_id=p.post_id AND cp.author_id=NEW.author_id))))
  AND EXISTS(
   WITH RECURSIVE chain(id,parent_id,depth) AS (
    SELECT p.id,p.parent_id,1
    UNION ALL SELECT c.id,c.parent_id,ch.depth+1 FROM chain ch JOIN comments c ON c.id=ch.parent_id AND c.post_id=NEW.post_id WHERE ch.depth<10
   ) SELECT 1 FROM chain WHERE parent_id IS NULL AND depth<10
  )
 ) THEN RAISE(ABORT,'comment_parent') END;
END;
DROP TRIGGER group_comment_insert;
CREATE TRIGGER group_comment_insert BEFORE INSERT ON comments WHEN EXISTS(SELECT 1 FROM boards b WHERE b.id=(SELECT board_id FROM posts WHERE id=NEW.post_id) AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=1) AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.author_id AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))) BEGIN SELECT RAISE(ABORT,'comment_forbidden'); END;
DROP INDEX comments_public_recent_idx;
CREATE INDEX comments_public_recent_idx ON comments(id DESC) WHERE deleted=0 AND secret=0;
-- Preserve the existing opt-in board rule and public/free reply semantics.
DROP TRIGGER post_reply_guard;
CREATE TRIGGER post_reply_guard BEFORE INSERT ON posts WHEN NEW.parent_post_id IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.parent_post_id=NEW.id OR NEW.secret<>0 OR NEW.pinned<>0 OR NEW.deleted<>0 OR NEW.copied_from IS NOT NULL OR NOT EXISTS(
 SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=NEW.author_id
 WHERE p.id=NEW.parent_post_id AND p.board_id=NEW.board_id AND p.deleted=0 AND p.secret=0
 AND b.enabled=1 AND b.reply_enabled=1 AND b.secret_mode<>2 AND (b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')='0')
 AND u.active=1 AND (u.role='admin' OR (u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level))
 AND EXISTS(WITH RECURSIVE chain(id,parent_id,depth) AS (
  SELECT p.id,p.parent_post_id,1
  UNION ALL SELECT z.id,z.parent_post_id,ch.depth+1 FROM chain ch JOIN posts z ON z.id=ch.parent_id AND z.board_id=NEW.board_id AND z.secret=0 WHERE ch.depth<10
 ) SELECT 1 FROM chain WHERE parent_id IS NULL AND depth<10)
 ) THEN RAISE(ABORT,'post_reply_denied') END;
END;
-- Fast reverse lookup also covers deleted children and moved replies.
CREATE INDEX posts_parent_all_idx ON posts(parent_post_id) WHERE parent_post_id IS NOT NULL;
-- An independent ordinary post can change privacy under the current board
-- policy. Never expose previously private third-party contributions or
-- modify the immutable historical receipts.
DROP TRIGGER post_secret_immutable;
CREATE TRIGGER post_secret_immutable BEFORE UPDATE OF secret ON posts
 WHEN OLD.secret<>NEW.secret AND (
 NEW.deleted<>0 OR NEW.parent_post_id IS NOT NULL
 OR EXISTS(SELECT 1 FROM posts ch WHERE ch.parent_post_id=OLD.id)
 OR EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.kind='post' AND i.target_id=OLD.id)
 OR NOT EXISTS(SELECT 1 FROM boards b WHERE b.id=NEW.board_id AND (b.secret_mode=1 OR (b.secret_mode=0 AND NEW.secret=0) OR (b.secret_mode=2 AND NEW.secret=1)))
 OR (OLD.secret=1 AND NEW.secret=0 AND EXISTS(SELECT 1 FROM comments c WHERE c.post_id=OLD.id AND c.author_id<>OLD.author_id))
 ) BEGIN SELECT RAISE(ABORT,'post_secret_immutable'); END;
