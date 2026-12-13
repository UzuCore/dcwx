-- Private compose uploads reserve the same R2 quota as published attachments.
-- Publication moves metadata, not object bytes, in the post INSERT transaction.
CREATE TABLE compose_uploads (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 compose_id TEXT NOT NULL CHECK(length(compose_id)=32 AND compose_id NOT GLOB '*[^0-9a-f]*'),
 user_id INTEGER NOT NULL REFERENCES users(id), board_id INTEGER NOT NULL REFERENCES boards(id),
 object_key TEXT NOT NULL UNIQUE CHECK(substr(object_key,1,6)='files/'),
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 160),
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 20000000),
 image_mime TEXT CHECK(image_mime IN ('image/png','image/jpeg','image/webp') AND bytes<=5000000),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','ready','deleting','moving')),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()), updated_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE INDEX compose_uploads_owner_idx ON compose_uploads(user_id,board_id,compose_id,state,id);
CREATE INDEX compose_uploads_expiry_idx ON compose_uploads(state,updated_at,id);
ALTER TABLE posts ADD COLUMN compose_nonce TEXT CHECK(compose_nonce IS NULL OR (length(compose_nonce)=32 AND compose_nonce NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE posts ADD COLUMN compose_files TEXT CHECK(compose_files IS NULL OR (json_valid(compose_files) AND json_type(compose_files)='array' AND json_array_length(compose_files) BETWEEN 1 AND 10));
CREATE UNIQUE INDEX posts_compose_nonce_idx ON posts(compose_nonce) WHERE compose_nonce IS NOT NULL;
CREATE TRIGGER compose_upload_reserve BEFORE INSERT ON compose_uploads BEGIN
 SELECT CASE WHEN NEW.state<>'pending' OR NOT EXISTS(
  SELECT 1 FROM boards b JOIN users u ON u.id=NEW.user_id
  WHERE b.id=NEW.board_id AND u.active=1 AND NEW.bytes<=b.upload_bytes AND b.upload_count>0
  AND (u.role='admin' OR (b.enabled=1 AND u.level>=max(b.list_level,b.read_level,b.write_level,b.upload_level) AND
    (NEW.image_mime IS NULL OR u.level>=b.download_level) AND
    (EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=0) OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id))))
  AND (SELECT count(*) FROM compose_uploads s WHERE s.user_id=u.id AND s.board_id=b.id AND s.compose_id=NEW.compose_id)<b.upload_count
  AND (SELECT count(*) FROM compose_uploads s WHERE s.user_id=u.id)<30
 ) OR EXISTS(SELECT 1 FROM posts WHERE compose_nonce=NEW.compose_id)
 THEN RAISE(ABORT,'attachment_board_limit') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM storage_quota WHERE id=1 AND used_bytes+NEW.bytes<=max_bytes) THEN RAISE(ABORT,'attachment_storage_limit') END;
END;
CREATE TRIGGER compose_upload_charge AFTER INSERT ON compose_uploads BEGIN
 UPDATE storage_quota SET used_bytes=used_bytes+NEW.bytes WHERE id=1;
END;
CREATE TRIGGER compose_upload_identity BEFORE UPDATE ON compose_uploads BEGIN
 SELECT CASE WHEN NEW.id<>OLD.id OR NEW.compose_id<>OLD.compose_id OR NEW.user_id<>OLD.user_id OR NEW.board_id<>OLD.board_id OR NEW.object_key<>OLD.object_key OR NEW.bytes<>OLD.bytes OR NEW.name<>OLD.name OR NEW.image_mime IS NOT OLD.image_mime OR NEW.created_at<>OLD.created_at
 OR NOT ((OLD.state='pending' AND NEW.state IN ('ready','deleting')) OR (OLD.state='ready' AND NEW.state IN ('deleting','moving'))) THEN RAISE(ABORT,'compose_upload_identity') END;
END;
CREATE TRIGGER compose_upload_move AFTER UPDATE OF state ON compose_uploads WHEN NEW.state='moving' BEGIN
 UPDATE storage_quota SET used_bytes=used_bytes-NEW.bytes WHERE id=1;
END;
CREATE TRIGGER compose_upload_release AFTER DELETE ON compose_uploads WHEN OLD.state<>'moving' BEGIN
 UPDATE storage_quota SET used_bytes=used_bytes-OLD.bytes WHERE id=1;
END;
CREATE TRIGGER post_compose_transfer AFTER INSERT ON posts WHEN NEW.compose_files IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.compose_nonce IS NULL OR NEW.deleted<>0 OR
  (SELECT count(*) FROM compose_uploads s JOIN boards b ON b.id=s.board_id JOIN users u ON u.id=s.user_id
   WHERE s.id IN (SELECT value FROM json_each(NEW.compose_files) WHERE type='integer') AND s.compose_id=NEW.compose_nonce AND s.board_id=NEW.board_id AND s.user_id=NEW.author_id
   AND s.state='ready' AND s.updated_at>unixepoch()-2592000 AND u.active=1 AND s.bytes<=b.upload_bytes
   AND (s.image_mime IS NULL OR u.role='admin' OR u.level>=b.download_level))<>json_array_length(NEW.compose_files)
  THEN RAISE(ABORT,'compose_upload_invalid') END;
 UPDATE compose_uploads SET state='moving',updated_at=unixepoch() WHERE compose_id=NEW.compose_nonce AND user_id=NEW.author_id AND board_id=NEW.board_id AND state='ready' AND id IN (SELECT value FROM json_each(NEW.compose_files));
 INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,state,image_mime)
 SELECT NEW.id,user_id,object_key,name,bytes,'active',image_mime FROM compose_uploads
 WHERE compose_id=NEW.compose_nonce AND user_id=NEW.author_id AND board_id=NEW.board_id AND state='moving' ORDER BY id;
 UPDATE posts SET body_html=(
  WITH RECURSIVE rewrite(i,html) AS (
   SELECT 0,NEW.body_html
   UNION ALL
   SELECT i+1,replace(html,'src="/compose-media/'||s.id||'"','src="/media/'||NEW.id||'/'||a.id||'"')
   FROM rewrite JOIN json_each(NEW.compose_files) j ON j.key=i
   JOIN compose_uploads s ON s.id=j.value JOIN attachments a ON a.object_key=s.object_key AND a.post_id=NEW.id
  )
  SELECT html FROM rewrite ORDER BY i DESC LIMIT 1
 ) WHERE id=NEW.id AND NEW.body_html IS NOT NULL;
 DELETE FROM compose_uploads WHERE compose_id=NEW.compose_nonce AND user_id=NEW.author_id AND board_id=NEW.board_id AND state='moving';
 UPDATE posts SET compose_files=NULL WHERE id=NEW.id;
END;
