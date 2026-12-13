-- Editing privacy is a service operation, not a modification of historical
-- evidence. Preserve every previously private discussion when opening a post.
CREATE TABLE legacy_service_post_privacy(
 post_id INTEGER PRIMARY KEY REFERENCES posts(id),
 secret INTEGER NOT NULL CHECK(secret IN(0,1)),
 changed_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TRIGGER legacy_service_post_privacy_insert_guard BEFORE INSERT ON legacy_service_post_privacy
 WHEN NOT EXISTS(SELECT 1 FROM posts p JOIN legacy_complete_records r ON r.kind='post' AND r.target_id=p.id AND r.post_id=p.id JOIN legacy_live_releases lr ON lr.source=r.source WHERE p.id=NEW.post_id AND p.secret=NEW.secret)
 BEGIN SELECT RAISE(ABORT,'legacy_privacy_receipt_invalid'); END;
CREATE TRIGGER legacy_service_post_privacy_update_guard BEFORE UPDATE ON legacy_service_post_privacy
 WHEN NEW.post_id<>OLD.post_id OR NOT EXISTS(SELECT 1 FROM posts p JOIN legacy_complete_records r ON r.kind='post' AND r.target_id=p.id AND r.post_id=p.id JOIN legacy_live_releases lr ON lr.source=r.source WHERE p.id=NEW.post_id AND p.secret=NEW.secret)
 BEGIN SELECT RAISE(ABORT,'legacy_privacy_receipt_invalid'); END;
CREATE TRIGGER legacy_service_post_privacy_hold BEFORE DELETE ON legacy_service_post_privacy
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_live_post_identity;
CREATE TRIGGER legacy_live_post_identity BEFORE UPDATE OF author_id,created_at ON posts
 WHEN EXISTS(SELECT 1 FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.kind='post' AND r.target_id=OLD.id)
 AND (NEW.created_at IS NOT OLD.created_at OR (NEW.author_id IS NOT OLD.author_id AND NOT EXISTS(
 SELECT 1 FROM legacy_complete_records r JOIN legacy_archived_members m ON m.source=r.source AND m.source_id=r.source_author
 JOIN legacy_content_claims c ON c.source=m.source AND c.source_id=m.source_id
 WHERE r.kind='post' AND r.target_id=OLD.id AND m.user_id=OLD.author_id AND c.user_id=NEW.author_id)))
 BEGIN SELECT RAISE(ABORT,'legacy_content_identity'); END;
DROP TRIGGER post_secret_immutable;
CREATE TRIGGER post_secret_immutable BEFORE UPDATE OF secret ON posts
 WHEN OLD.secret<>NEW.secret AND (
 NEW.deleted<>0 OR NEW.parent_post_id IS NOT NULL OR NEW.author_id=-1
 OR EXISTS(SELECT 1 FROM posts ch WHERE ch.parent_post_id=OLD.id)
 OR EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.kind='post' AND i.target_id=OLD.id AND NOT EXISTS(SELECT 1 FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.source=i.source AND r.kind='post' AND r.target_id=OLD.id AND r.post_id=OLD.id))
 OR NOT EXISTS(SELECT 1 FROM boards b WHERE b.id=NEW.board_id AND (b.secret_mode=1 OR (b.secret_mode=0 AND NEW.secret=0) OR (b.secret_mode=2 AND NEW.secret=1)))
 ) BEGIN SELECT RAISE(ABORT,'post_secret_immutable'); END;
-- Restrictive changes only: a comment from a private thread may be marked
-- explicitly private while its parent is still private. Never allow 1 -> 0.
DROP TRIGGER comment_secret_immutable;
CREATE TRIGGER comment_secret_immutable BEFORE UPDATE OF secret ON comments
 WHEN OLD.secret<>NEW.secret AND NOT(OLD.secret=0 AND NEW.secret=1 AND NEW.post_id=OLD.post_id AND NEW.author_id=OLD.author_id
 AND EXISTS(SELECT 1 FROM posts p WHERE p.id=OLD.post_id AND p.secret=1))
 BEGIN SELECT RAISE(ABORT,'comment_secret_immutable'); END;
CREATE TRIGGER post_privacy_preserve_comments BEFORE UPDATE OF secret ON posts
 WHEN OLD.secret=1 AND NEW.secret=0
 BEGIN UPDATE comments SET secret=1 WHERE post_id=OLD.id AND secret=0; END;
CREATE TRIGGER legacy_service_post_privacy_record AFTER UPDATE OF secret ON posts
 WHEN OLD.secret<>NEW.secret AND EXISTS(SELECT 1 FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.kind='post' AND r.target_id=OLD.id AND r.post_id=OLD.id)
 BEGIN INSERT INTO legacy_service_post_privacy(post_id,secret) VALUES(NEW.id,NEW.secret)
 ON CONFLICT(post_id) DO UPDATE SET secret=excluded.secret,changed_at=unixepoch(); END;
