-- Optional Google sign-in. No existing account is linked automatically.
CREATE TABLE social_accounts (
 user_id INTEGER PRIMARY KEY REFERENCES users(id),
 subject_hash TEXT NOT NULL UNIQUE CHECK(length(subject_hash)=64 AND subject_hash NOT GLOB '*[^0-9a-f]*'),
 client_hash TEXT NOT NULL CHECK(length(client_hash)=64 AND client_hash NOT GLOB '*[^0-9a-f]*'),
 created_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE social_pending (
 state_hash TEXT PRIMARY KEY CHECK(length(state_hash)=64 AND state_hash NOT GLOB '*[^0-9a-f]*'),
 browser_hash TEXT NOT NULL UNIQUE CHECK(length(browser_hash)=64 AND browser_hash NOT GLOB '*[^0-9a-f]*'),
 client_hash TEXT NOT NULL CHECK(length(client_hash)=64 AND client_hash NOT GLOB '*[^0-9a-f]*'),
 mode TEXT NOT NULL CHECK(mode IN('link','login')),
 user_id INTEGER REFERENCES users(id),
 session_hash TEXT CHECK(session_hash IS NULL OR (length(session_hash)=64 AND session_hash NOT GLOB '*[^0-9a-f]*')),
 identity_hash TEXT CHECK(identity_hash IS NULL OR (length(identity_hash)=64 AND identity_hash NOT GLOB '*[^0-9a-f]*')),
 expires_at INTEGER NOT NULL,
 CHECK((mode='login' AND user_id IS NULL AND session_hash IS NULL AND identity_hash IS NULL) OR (mode='link' AND user_id IS NOT NULL AND session_hash IS NOT NULL AND identity_hash IS NOT NULL))
) WITHOUT ROWID;
CREATE INDEX social_pending_expiry_idx ON social_pending(expires_at,state_hash);
CREATE INDEX social_pending_user_idx ON social_pending(user_id) WHERE user_id IS NOT NULL;
CREATE TRIGGER social_account_guard BEFORE INSERT ON social_accounts BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND role='member' AND active=1 AND withdrawn_at IS NULL AND email_verified_at IS NOT NULL)
 OR (SELECT COUNT(*) FROM social_accounts)>=5000 THEN RAISE(ABORT,'social_link_unavailable') END;
END;
CREATE TRIGGER social_account_immutable BEFORE UPDATE ON social_accounts BEGIN SELECT RAISE(ABORT,'social_link_immutable'); END;
CREATE TRIGGER social_pending_guard BEFORE INSERT ON social_pending BEGIN
 SELECT CASE WHEN NEW.expires_at<=unixepoch() OR NEW.expires_at>unixepoch()+300 OR (SELECT COUNT(*) FROM social_pending)>=1000
 OR (NEW.mode='link' AND NOT EXISTS(SELECT 1 FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=NEW.user_id AND u.active=1 AND u.role='member' AND u.withdrawn_at IS NULL AND u.email_verified_at IS NOT NULL AND s.token_hash=NEW.session_hash AND s.expires_at>unixepoch()))
 THEN RAISE(ABORT,'social_pending_unavailable') END;
END;
CREATE TRIGGER social_pending_immutable BEFORE UPDATE ON social_pending BEGIN SELECT RAISE(ABORT,'social_pending_immutable'); END;
CREATE TRIGGER social_disconnect AFTER DELETE ON social_accounts BEGIN
 DELETE FROM sessions WHERE user_id=OLD.user_id;
 DELETE FROM social_pending WHERE user_id=OLD.user_id;
END;
CREATE TRIGGER social_identity_change AFTER UPDATE OF active,role,withdrawn_at,email,email_verified_at,password_hash ON users
 WHEN NEW.active<>1 OR NEW.role<>'member' OR NEW.withdrawn_at IS NOT NULL OR NEW.email<>OLD.email OR NEW.email_verified_at IS NOT OLD.email_verified_at OR NEW.password_hash<>OLD.password_hash
 BEGIN
 DELETE FROM social_accounts WHERE user_id=NEW.id;
 DELETE FROM social_pending WHERE user_id=NEW.id;
END;
