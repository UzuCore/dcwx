-- Preserve exact original parent IDs only while creating a reviewed archive
-- in an isolated import transaction. Ordinary comments still support one reply.
ALTER TABLE legacy_import_batches ADD COLUMN reviewed_deep_comments INTEGER NOT NULL DEFAULT 0 CHECK(reviewed_deep_comments IN(0,1));
CREATE TRIGGER legacy_import_deep_immutable BEFORE UPDATE OF reviewed_deep_comments ON legacy_import_batches
 WHEN OLD.reviewed_deep_comments<>NEW.reviewed_deep_comments
 BEGIN SELECT RAISE(ABORT,'legacy_import_immutable'); END;
DROP TRIGGER comment_parent_guard;
CREATE TRIGGER comment_parent_guard BEFORE INSERT ON comments WHEN NEW.parent_id IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM comments WHERE id=NEW.parent_id AND post_id=NEW.post_id AND deleted=0 AND parent_id IS NULL)
 AND NOT EXISTS(
  SELECT 1 FROM legacy_import_batches x
  JOIN legacy_import_items i ON i.source=x.source AND i.kind='post' AND i.target_id=NEW.post_id
  JOIN legacy_import_items ci ON ci.source=x.source AND ci.kind='comment' AND ci.target_id=NEW.parent_id
  JOIN comments p ON p.id=ci.target_id AND p.post_id=NEW.post_id AND p.deleted=0 AND p.created_at<=NEW.created_at
  JOIN posts a ON a.id=i.target_id JOIN boards b ON b.id=a.board_id AND b.group_id=x.group_id
  JOIN users u ON u.id=x.actor_id AND u.role='admin' AND u.active=1 AND u.withdrawn_at IS NULL
  WHERE x.reviewed_deep_comments=1 AND b.enabled=1 AND b.upload_count=0 AND b.write_points=0 AND b.comment_points=0
  AND NOT EXISTS(SELECT 1 FROM legacy_review_service_stages WHERE source=x.source)
  AND EXISTS(
   WITH RECURSIVE chain(id,parent_id,depth) AS (
    SELECT p.id,p.parent_id,1
    UNION ALL SELECT c.id,c.parent_id,ch.depth+1 FROM chain ch JOIN comments c ON c.id=ch.parent_id AND c.post_id=NEW.post_id AND c.deleted=0 WHERE ch.depth<10
   ) SELECT 1 FROM chain WHERE parent_id IS NULL
  )
 ) THEN RAISE(ABORT,'comment_parent') END;
END;
-- Keep group authorization precedence from the existing schema.
DROP TRIGGER group_comment_insert;
CREATE TRIGGER group_comment_insert BEFORE INSERT ON comments WHEN EXISTS(SELECT 1 FROM boards b WHERE b.id=(SELECT board_id FROM posts WHERE id=NEW.post_id) AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=1) AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.author_id AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))) BEGIN SELECT RAISE(ABORT,'comment_forbidden'); END;
