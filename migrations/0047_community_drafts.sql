-- Member-owned drafts are distinct from published posts and never searchable.
CREATE TABLE post_drafts (
 id TEXT PRIMARY KEY CHECK(length(id)=32 AND id NOT GLOB '*[^0-9a-f]*'),
 user_id INTEGER NOT NULL REFERENCES users(id),
 board_id INTEGER NOT NULL REFERENCES boards(id),
 reply_to INTEGER NOT NULL DEFAULT 0 CHECK(reply_to>=0),
 title TEXT NOT NULL CHECK(length(title)<=150),
 payload TEXT NOT NULL CHECK(json_valid(payload) AND json_type(payload)='object' AND length(CAST(payload AS BLOB))<=200000),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 updated_at INTEGER NOT NULL DEFAULT(unixepoch())
) WITHOUT ROWID;
CREATE INDEX post_drafts_owner_idx ON post_drafts(user_id,board_id,reply_to,updated_at DESC,id);
CREATE INDEX post_drafts_expiry_idx ON post_drafts(updated_at,id);
CREATE TABLE draft_storage(id INTEGER PRIMARY KEY CHECK(id=1),used_bytes INTEGER NOT NULL CHECK(used_bytes>=0 AND used_bytes<=33554432));
INSERT INTO draft_storage VALUES(1,0);
CREATE TRIGGER post_draft_reserve BEFORE INSERT ON post_drafts BEGIN
 SELECT CASE WHEN (SELECT used_bytes FROM draft_storage WHERE id=1)+length(CAST(NEW.payload AS BLOB))+512>33554432 THEN RAISE(ABORT,'draft_storage_full') END;
END;
CREATE TRIGGER post_draft_charge AFTER INSERT ON post_drafts BEGIN
 UPDATE draft_storage SET used_bytes=used_bytes+length(CAST(NEW.payload AS BLOB))+512 WHERE id=1;
END;
CREATE TRIGGER post_draft_update_guard BEFORE UPDATE ON post_drafts BEGIN
 SELECT CASE WHEN NEW.id<>OLD.id OR NEW.user_id<>OLD.user_id OR NEW.board_id<>OLD.board_id OR NEW.reply_to<>OLD.reply_to OR NEW.revision<>OLD.revision+1 THEN RAISE(ABORT,'draft_conflict') END;
 SELECT CASE WHEN (SELECT used_bytes FROM draft_storage WHERE id=1)+length(CAST(NEW.payload AS BLOB))-length(CAST(OLD.payload AS BLOB))>33554432 THEN RAISE(ABORT,'draft_storage_full') END;
END;
CREATE TRIGGER post_draft_resize AFTER UPDATE ON post_drafts BEGIN
 UPDATE draft_storage SET used_bytes=used_bytes+length(CAST(NEW.payload AS BLOB))-length(CAST(OLD.payload AS BLOB)) WHERE id=1;
END;
CREATE TRIGGER post_draft_release AFTER DELETE ON post_drafts BEGIN
 UPDATE draft_storage SET used_bytes=used_bytes-length(CAST(OLD.payload AS BLOB))-512 WHERE id=1;
END;
