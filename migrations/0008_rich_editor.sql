-- Keep plain-text bodies for search, old posts, and rollback compatibility.
ALTER TABLE posts ADD COLUMN body_html TEXT CHECK(body_html IS NULL OR length(body_html)<=50000);
-- v0.6 rollback text edits must not leave a stale rich body.
CREATE TRIGGER post_rich_legacy_edit AFTER UPDATE OF body ON posts
WHEN OLD.body<>NEW.body AND NEW.body_html IS OLD.body_html AND NEW.body_html IS NOT NULL
BEGIN UPDATE posts SET body_html=NULL WHERE id=NEW.id; END;
DROP TRIGGER post_copy_guard;
CREATE TRIGGER post_copy_guard BEFORE INSERT ON posts WHEN NEW.copied_from IS NOT NULL OR NEW.copy_request IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.copied_from IS NULL OR NEW.copy_request IS NULL OR NEW.deleted<>0 OR NEW.secret<>0 OR NEW.pinned<>0 OR NEW.category<>''
 OR NOT EXISTS(
 SELECT 1 FROM posts p JOIN boards src ON src.id=p.board_id JOIN boards dst ON dst.id=NEW.board_id
 JOIN users actor ON actor.id=NEW.author_id
 WHERE p.id=NEW.copied_from AND p.deleted=0 AND p.secret=0 AND p.title=NEW.title AND p.body=NEW.body AND p.body_html IS NEW.body_html
 AND actor.role='admin' AND actor.active=1 AND dst.list_level>=src.list_level AND dst.read_level>=src.read_level
 AND dst.download_level>=src.download_level AND (src.enabled=1 OR dst.enabled=0) AND dst.secret_mode<>2
 ) THEN RAISE(ABORT,'post_copy_policy') END;
END;
