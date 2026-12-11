-- Optional client-generated gallery derivatives. Never modify the original attachment.
CREATE TABLE attachment_thumbnails (
 attachment_id INTEGER PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
 data_base64 TEXT NOT NULL CHECK(length(data_base64) BETWEEN 32 AND 21848 AND length(data_base64)%4=0 AND data_base64 NOT GLOB '*[^A-Za-z0-9+/=]*'),
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 24 AND 16384 AND bytes=length(data_base64)/4*3-(CASE WHEN substr(data_base64,-2)='==' THEN 2 WHEN substr(data_base64,-1)='=' THEN 1 ELSE 0 END)),
 created_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE thumbnail_quota(id INTEGER PRIMARY KEY CHECK(id=1),thumbnail_count INTEGER NOT NULL CHECK(thumbnail_count BETWEEN 0 AND 512));
INSERT INTO thumbnail_quota VALUES(1,0);
CREATE TRIGGER thumbnail_guard BEFORE INSERT ON attachment_thumbnails BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM attachments a JOIN posts p ON p.id=a.post_id JOIN boards b ON b.id=p.board_id WHERE a.id=NEW.attachment_id AND a.state='active' AND a.image_mime IS NOT NULL AND p.deleted=0 AND p.secret=0 AND b.enabled=1 AND b.skin='gallery' AND b.gallery_preview=1 AND b.list_level=0 AND b.read_level=0 AND b.download_level=0 AND ((b.read_cost=0 AND b.download_cost=0) OR (SELECT value FROM settings WHERE key='points_enabled')='0'))
 OR (SELECT thumbnail_count FROM thumbnail_quota WHERE id=1)>=512 THEN RAISE(ABORT,'thumbnail_denied') END;
END;
CREATE TRIGGER thumbnail_immutable BEFORE UPDATE ON attachment_thumbnails BEGIN SELECT RAISE(ABORT,'thumbnail_immutable'); END;
CREATE TRIGGER thumbnail_added AFTER INSERT ON attachment_thumbnails BEGIN UPDATE thumbnail_quota SET thumbnail_count=thumbnail_count+1 WHERE id=1; END;
CREATE TRIGGER thumbnail_removed AFTER DELETE ON attachment_thumbnails BEGIN UPDATE thumbnail_quota SET thumbnail_count=thumbnail_count-1 WHERE id=1; END;
-- Explicit cleanup also works when a restore verifier temporarily disables foreign keys.
CREATE TRIGGER thumbnail_attachment_deleted BEFORE DELETE ON attachments BEGIN DELETE FROM attachment_thumbnails WHERE attachment_id=OLD.id; END;
