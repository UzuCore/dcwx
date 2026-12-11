-- New account and presentation features preserve existing content, files and users.
CREATE TABLE password_resets (
 user_id INTEGER PRIMARY KEY REFERENCES users(id),email TEXT NOT NULL,
 token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
 expires_at INTEGER NOT NULL
);
CREATE INDEX password_reset_expiry_idx ON password_resets(expires_at,user_id);
CREATE TRIGGER password_reset_guard BEFORE INSERT ON password_resets BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND email=NEW.email AND active=1 AND role='member' AND email_verified_at IS NOT NULL AND withdrawn_at IS NULL) THEN RAISE(ABORT,'reset_unavailable') END;
END;
CREATE TRIGGER password_reset_update_guard BEFORE UPDATE ON password_resets BEGIN
 SELECT CASE WHEN NEW.user_id<>OLD.user_id OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND email=NEW.email AND active=1 AND role='member' AND email_verified_at IS NOT NULL AND withdrawn_at IS NULL) THEN RAISE(ABORT,'reset_unavailable') END;
END;
CREATE TRIGGER password_reset_revoke AFTER UPDATE OF password_hash,email,active,role,email_verified_at,withdrawn_at ON users
WHEN NEW.password_hash<>OLD.password_hash OR NEW.email<>OLD.email OR NEW.active<>OLD.active OR NEW.role<>OLD.role OR NEW.email_verified_at IS NOT OLD.email_verified_at OR NEW.withdrawn_at IS NOT OLD.withdrawn_at BEGIN
 DELETE FROM password_resets WHERE user_id=NEW.id;
END;
CREATE TRIGGER password_change_revoke_sessions AFTER UPDATE OF password_hash ON users WHEN OLD.password_hash<>NEW.password_hash BEGIN
 DELETE FROM sessions WHERE user_id=NEW.id;
END;
INSERT INTO settings(key,value) VALUES('password_reset_enabled','0');
ALTER TABLE boards ADD COLUMN gallery_preview INTEGER NOT NULL DEFAULT 0 CHECK(gallery_preview IN (0,1));
ALTER TABLE attachments ADD COLUMN description TEXT NOT NULL DEFAULT '' CHECK(length(description)<=200);
ALTER TABLE attachments ADD COLUMN download_count INTEGER NOT NULL DEFAULT 0 CHECK(download_count BETWEEN 0 AND 2147483647);
INSERT INTO settings(key,value) VALUES('download_counts_enabled','0');
CREATE TABLE download_count_quota(id INTEGER PRIMARY KEY CHECK(id=1),day INTEGER NOT NULL,hits INTEGER NOT NULL CHECK(hits BETWEEN 0 AND 1000));
INSERT INTO download_count_quota(id,day,hits) VALUES(1,0,0);
CREATE TRIGGER download_count_record AFTER UPDATE OF download_count ON attachments WHEN NEW.download_count=OLD.download_count+1 BEGIN
 UPDATE download_count_quota SET hits=CASE WHEN day=unixepoch()/86400 THEN hits+1 ELSE 1 END,day=unixepoch()/86400 WHERE id=1;
END;
-- Optional safe HTML in existing information pages only.
ALTER TABLE site_content ADD COLUMN body_html TEXT CHECK(body_html IS NULL OR (kind='page' AND length(body_html)<=50000));
