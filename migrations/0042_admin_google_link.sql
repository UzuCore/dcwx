-- Explicit Google binding for an already authenticated administrator.
-- NULL means ordinary member binding; old member rows are unchanged.
-- An admin binding is intentionally distinct from any archived identity.
ALTER TABLE social_accounts ADD COLUMN admin_email_hash TEXT CHECK(admin_email_hash IS NULL OR (length(admin_email_hash)=64 AND admin_email_hash NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE social_pending ADD COLUMN admin_email_hash TEXT CHECK(admin_email_hash IS NULL OR (length(admin_email_hash)=64 AND admin_email_hash NOT GLOB '*[^0-9a-f]*'));
DROP TRIGGER social_account_guard;
CREATE TRIGGER social_account_guard BEFORE INSERT ON social_accounts BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM users u WHERE u.id=NEW.user_id AND u.active=1 AND u.withdrawn_at IS NULL
   AND ((NEW.admin_email_hash IS NULL AND u.role='member' AND u.email_verified_at IS NOT NULL)
     OR (NEW.admin_email_hash IS NOT NULL AND u.role='admin'))
 ) OR (SELECT COUNT(*) FROM social_accounts)>=5000 THEN RAISE(ABORT,'social_link_unavailable') END;
END;
DROP TRIGGER social_pending_guard;
CREATE TRIGGER social_pending_guard BEFORE INSERT ON social_pending BEGIN
 SELECT CASE WHEN NEW.expires_at<=unixepoch() OR NEW.expires_at>unixepoch()+300 OR (SELECT COUNT(*) FROM social_pending)>=1000
 OR (NEW.mode='login' AND NEW.admin_email_hash IS NOT NULL)
 OR (NEW.mode='link' AND NOT EXISTS(
  SELECT 1 FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=NEW.user_id AND u.active=1 AND u.withdrawn_at IS NULL
    AND ((NEW.admin_email_hash IS NULL AND u.role='member' AND u.email_verified_at IS NOT NULL)
      OR (NEW.admin_email_hash IS NOT NULL AND u.role='admin'))
    AND s.token_hash=NEW.session_hash AND s.expires_at>unixepoch()
 )) THEN RAISE(ABORT,'social_pending_unavailable') END;
END;
DROP TRIGGER social_identity_change;
CREATE TRIGGER social_identity_change AFTER UPDATE OF active,role,withdrawn_at,email,email_verified_at,password_hash ON users
 WHEN NEW.active<>1 OR NEW.role<>OLD.role OR NEW.withdrawn_at IS NOT NULL OR NEW.email<>OLD.email OR NEW.email_verified_at IS NOT OLD.email_verified_at OR NEW.password_hash<>OLD.password_hash
 BEGIN
 DELETE FROM social_accounts WHERE user_id=NEW.id;
 DELETE FROM social_pending WHERE user_id=NEW.id;
END;
