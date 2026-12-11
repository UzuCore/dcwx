-- Inline raster images use the existing attachment reservation and lifecycle.
ALTER TABLE attachments ADD COLUMN image_mime TEXT CHECK(image_mime IS NULL OR image_mime IN ('image/png','image/jpeg','image/webp'));
CREATE TRIGGER attachment_image_immutable BEFORE UPDATE OF image_mime ON attachments BEGIN
 SELECT RAISE(ABORT,'attachment_image_immutable');
END;
-- Copying a post with inline images keeps the plain text, never cross-links protected files.
DROP TRIGGER post_copy_guard;
CREATE TRIGGER post_copy_guard BEFORE INSERT ON posts WHEN NEW.copied_from IS NOT NULL OR NEW.copy_request IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.copied_from IS NULL OR NEW.copy_request IS NULL OR NEW.deleted<>0 OR NEW.secret<>0 OR NEW.pinned<>0 OR NEW.category<>''
 OR NOT EXISTS(
 SELECT 1 FROM posts p JOIN boards src ON src.id=p.board_id JOIN boards dst ON dst.id=NEW.board_id
 JOIN users actor ON actor.id=NEW.author_id
 WHERE p.id=NEW.copied_from AND p.deleted=0 AND p.secret=0 AND p.title=NEW.title AND p.body=NEW.body
 AND (CASE WHEN instr(p.body_html,'<img ')>0 THEN NULL ELSE p.body_html END) IS NEW.body_html
 AND actor.role='admin' AND actor.active=1 AND dst.list_level>=src.list_level AND dst.read_level>=src.read_level
 AND dst.download_level>=src.download_level AND (src.enabled=1 OR dst.enabled=0) AND dst.secret_mode<>2
 ) THEN RAISE(ABORT,'post_copy_policy') END;
END;
