-- Transactional delivery budgets; no address, provider ID, message or token is retained here.
CREATE TABLE mail_usage (
 id INTEGER PRIMARY KEY CHECK(id=1),
 day_start INTEGER NOT NULL DEFAULT 0 CHECK(day_start>=0 AND day_start%86400=0),
 month_start INTEGER NOT NULL DEFAULT 0 CHECK(month_start>=0 AND month_start%86400=0),
 day_attempts INTEGER NOT NULL DEFAULT 0 CHECK(day_attempts BETWEEN 0 AND 100),
 month_attempts INTEGER NOT NULL DEFAULT 0 CHECK(month_attempts BETWEEN 0 AND 1000),
 CHECK(day_attempts<=month_attempts)
);
INSERT INTO mail_usage(id) VALUES(1);
-- Future announcement delivery must use explicit current opt-in, not existing membership.
CREATE TABLE mail_subscriptions (
 user_id INTEGER PRIMARY KEY REFERENCES users(id),
 consent_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TRIGGER mail_subscription_guard BEFORE INSERT ON mail_subscriptions BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND role='member' AND active=1 AND withdrawn_at IS NULL AND email_verified_at IS NOT NULL)
 OR (SELECT COUNT(*) FROM mail_subscriptions)>=5000 THEN RAISE(ABORT,'mail_subscription_unavailable') END;
END;
CREATE TRIGGER mail_subscription_immutable BEFORE UPDATE ON mail_subscriptions BEGIN SELECT RAISE(ABORT,'mail_subscription_immutable'); END;
CREATE TRIGGER mail_subscription_revoke AFTER UPDATE OF email,email_verified_at,active,role,withdrawn_at ON users
 WHEN NEW.email<>OLD.email OR NEW.email_verified_at IS NOT OLD.email_verified_at OR NEW.active<>1 OR NEW.role<>'member' OR NEW.withdrawn_at IS NOT NULL
 BEGIN DELETE FROM mail_subscriptions WHERE user_id=NEW.id; END;
