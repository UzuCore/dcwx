-- Explicit low-resolution public gallery previews do not grant original downloads.
DROP TRIGGER thumbnail_guard;
CREATE TRIGGER gallery_thumbnail_guard BEFORE INSERT ON attachment_thumbnails BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM attachments a JOIN posts p ON p.id=a.post_id JOIN boards b ON b.id=p.board_id WHERE a.id=NEW.attachment_id AND a.state='active' AND a.image_mime IN('image/png','image/jpeg','image/webp') AND p.deleted=0 AND p.secret=0 AND b.enabled=1 AND b.skin='gallery' AND b.gallery_preview=1 AND b.list_level=0 AND b.read_level=0 AND ((b.read_cost=0 AND b.download_cost=0) OR (SELECT value FROM settings WHERE key='points_enabled')='0'))
 OR (SELECT thumbnail_count FROM thumbnail_quota WHERE id=1)>=512 THEN RAISE(ABORT,'thumbnail_denied') END;
END;
