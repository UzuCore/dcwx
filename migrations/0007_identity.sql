-- Additive account lifecycle and optional verified-email infrastructure.
ALTER TABLE users ADD COLUMN withdrawn_at INTEGER;
ALTER TABLE users ADD COLUMN recovery_blocked INTEGER NOT NULL DEFAULT 0 CHECK(recovery_blocked IN (0,1));
ALTER TABLE users ADD COLUMN email_verified_at INTEGER;
CREATE INDEX users_withdrawn_idx ON users(id DESC) WHERE withdrawn_at IS NOT NULL;
CREATE TRIGGER member_lifecycle_guard BEFORE UPDATE OF active,withdrawn_at,recovery_blocked ON users BEGIN
 SELECT CASE WHEN NEW.withdrawn_at IS NOT NULL AND (NEW.active<>0 OR NEW.role<>'member') THEN RAISE(ABORT,'withdrawn_inactive') END;
 SELECT CASE WHEN NEW.recovery_blocked<>0 AND NEW.withdrawn_at IS NULL THEN RAISE(ABORT,'recovery_block_state') END;
 SELECT CASE WHEN OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS NULL AND (NEW.active<>1 OR OLD.recovery_blocked=1 OR OLD.withdrawn_at+2592000<=unixepoch()) THEN RAISE(ABORT,'recovery_unavailable') END;
 SELECT CASE WHEN OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL AND (OLD.active<>1 OR OLD.role<>'member') THEN RAISE(ABORT,'withdrawal_unavailable') END;
 SELECT CASE WHEN OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS NOT NULL AND OLD.withdrawn_at<>NEW.withdrawn_at THEN RAISE(ABORT,'withdrawal_identity') END;
END;
CREATE TRIGGER member_deactivation AFTER UPDATE OF active ON users WHEN OLD.active=1 AND NEW.active=0 BEGIN
 DELETE FROM sessions WHERE user_id=NEW.id;
END;
CREATE TRIGGER member_withdraw_audit AFTER UPDATE OF withdrawn_at ON users WHEN OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL BEGIN
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.id,'member.withdraw',CAST(NEW.id AS TEXT));
END;
CREATE TRIGGER member_recover_audit AFTER UPDATE OF withdrawn_at ON users WHEN OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS NULL BEGIN
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.id,'member.recover',CAST(NEW.id AS TEXT));
END;
CREATE TABLE challenge_redemptions (
 token_hash TEXT PRIMARY KEY,
 expires_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX challenge_expiry_idx ON challenge_redemptions(expires_at);
CREATE TABLE email_challenges (
 user_id INTEGER PRIMARY KEY REFERENCES users(id),
 email TEXT NOT NULL,
 token_hash TEXT NOT NULL UNIQUE,
 expires_at INTEGER NOT NULL
);
CREATE INDEX email_challenge_expiry_idx ON email_challenges(expires_at,user_id);
CREATE TRIGGER email_challenge_guard BEFORE INSERT ON email_challenges BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND role='member' AND email=NEW.email AND email_verified_at IS NULL) THEN RAISE(ABORT,'email_challenge_unavailable') END;
END;
CREATE TRIGGER email_challenge_update_guard BEFORE UPDATE ON email_challenges BEGIN
 SELECT CASE WHEN OLD.user_id<>NEW.user_id OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND role='member' AND email=NEW.email AND email_verified_at IS NULL) THEN RAISE(ABORT,'email_challenge_unavailable') END;
END;
CREATE TRIGGER email_changed AFTER UPDATE OF email ON users WHEN OLD.email<>NEW.email BEGIN
 UPDATE users SET email_verified_at=NULL WHERE id=NEW.id;
 DELETE FROM email_challenges WHERE user_id=NEW.id;
END;
CREATE TRIGGER email_challenge_revoke AFTER UPDATE OF active ON users WHEN NEW.active=0 BEGIN
 DELETE FROM email_challenges WHERE user_id=NEW.id;
END;
CREATE TRIGGER email_verified_cleanup AFTER UPDATE OF email_verified_at ON users WHEN NEW.email_verified_at IS NOT NULL BEGIN
 DELETE FROM email_challenges WHERE user_id=NEW.id;
END;
