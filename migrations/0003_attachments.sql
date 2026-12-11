CREATE TABLE storage_quota (
 id INTEGER PRIMARY KEY CHECK(id=1),
 used_bytes INTEGER NOT NULL DEFAULT 0 CHECK(used_bytes>=0),
 max_bytes INTEGER NOT NULL DEFAULT 9000000000 CHECK(max_bytes BETWEEN 1 AND 9000000000),
 warning_bytes INTEGER NOT NULL DEFAULT 8000000000 CHECK(warning_bytes BETWEEN 1 AND 9000000000)
);
INSERT INTO storage_quota(id) VALUES (1);
CREATE TABLE storage_operations (
 kind TEXT PRIMARY KEY CHECK(kind IN ('A','B')),
 month_key TEXT NOT NULL,
 day_key TEXT NOT NULL,
 month_count INTEGER NOT NULL DEFAULT 0 CHECK(month_count>=0),
 day_count INTEGER NOT NULL DEFAULT 0 CHECK(day_count>=0)
);
CREATE TABLE attachments (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 post_id INTEGER NOT NULL REFERENCES posts(id),
 uploader_id INTEGER NOT NULL REFERENCES users(id),
 object_key TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL,
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 20000000),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','active','deleting')),
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX attachments_post_idx ON attachments(post_id,state,id);
CREATE INDEX attachments_gc_idx ON attachments(state,updated_at,id);
CREATE TRIGGER attachment_reserve BEFORE INSERT ON attachments BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM storage_quota WHERE id=1 AND used_bytes+NEW.bytes<=max_bytes) THEN RAISE(ABORT,'attachment_storage_limit') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM posts WHERE id=NEW.post_id AND deleted=0) THEN RAISE(ABORT,'attachment_post_unavailable') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM attachments WHERE post_id=NEW.post_id)>=10 THEN RAISE(ABORT,'attachment_count_limit') END;
END;
CREATE TRIGGER attachment_charge AFTER INSERT ON attachments BEGIN
 UPDATE storage_quota SET used_bytes=used_bytes+NEW.bytes WHERE id=1;
END;
CREATE TRIGGER attachment_release AFTER DELETE ON attachments BEGIN
 UPDATE storage_quota SET used_bytes=used_bytes-OLD.bytes WHERE id=1;
END;
CREATE TRIGGER attachment_immutable BEFORE UPDATE OF bytes,object_key,post_id ON attachments BEGIN
 SELECT RAISE(ABORT,'attachment_immutable');
END;
CREATE TRIGGER post_attachment_delete AFTER UPDATE OF deleted ON posts WHEN OLD.deleted=0 AND NEW.deleted=1 BEGIN
 UPDATE attachments SET state='deleting',updated_at=unixepoch() WHERE post_id=NEW.id AND state='active';
END;
