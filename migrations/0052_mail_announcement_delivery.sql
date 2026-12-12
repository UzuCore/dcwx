-- A distinct consent generation prevents a previous mail from revoking a new opt-in.
CREATE TABLE mail_consent_generations (
 user_id INTEGER PRIMARY KEY REFERENCES mail_subscriptions(user_id) ON DELETE CASCADE,
 generation TEXT NOT NULL UNIQUE DEFAULT(lower(hex(randomblob(32)))) CHECK(length(generation)=64 AND generation NOT GLOB '*[^0-9a-f]*')
);
INSERT INTO mail_consent_generations(user_id) SELECT user_id FROM mail_subscriptions;
CREATE TRIGGER mail_consent_generation_insert AFTER INSERT ON mail_subscriptions BEGIN
 INSERT INTO mail_consent_generations(user_id) VALUES(NEW.user_id);
END;
CREATE TRIGGER mail_consent_generation_delete AFTER DELETE ON mail_subscriptions BEGIN
 DELETE FROM mail_consent_generations WHERE user_id=OLD.user_id;
END;
CREATE TRIGGER mail_consent_generation_immutable BEFORE UPDATE ON mail_consent_generations BEGIN SELECT RAISE(ABORT,'mail_consent_immutable'); END;
-- No recipient address, raw unsubscribe token, or provider response is stored.
CREATE TABLE mail_announcement_deliveries (
 plan_id INTEGER NOT NULL REFERENCES mail_announcement_plans(id),
 user_id INTEGER NOT NULL REFERENCES users(id),
 plan_revision INTEGER NOT NULL CHECK(plan_revision BETWEEN 1 AND 1000000),
 consent_generation TEXT NOT NULL CHECK(length(consent_generation)=64 AND consent_generation NOT GLOB '*[^0-9a-f]*'),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 token_hash TEXT UNIQUE CHECK(token_hash IS NULL OR (length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*')),
 state TEXT NOT NULL CHECK(state IN('reserved','accepted','uncertain','invalid')),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 finished_at INTEGER,
 daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 100),
 monthly_limit INTEGER NOT NULL CHECK(monthly_limit BETWEEN daily_limit AND 1000),
 PRIMARY KEY(plan_id,user_id),
 CHECK((state='invalid' AND token_hash IS NULL AND finished_at IS NOT NULL) OR (state='reserved' AND token_hash IS NOT NULL AND finished_at IS NULL) OR (state IN('accepted','uncertain') AND token_hash IS NOT NULL AND finished_at>=created_at))
) WITHOUT ROWID;
CREATE TRIGGER mail_delivery_insert_guard BEFORE INSERT ON mail_announcement_deliveries BEGIN
 SELECT CASE WHEN NEW.state NOT IN('reserved','invalid') OR NEW.created_at<>unixepoch()
 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor_id AND role='admin' AND active=1 AND withdrawn_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM mail_announcement_plans p JOIN mail_subscriptions s ON s.user_id=NEW.user_id JOIN mail_consent_generations g ON g.user_id=s.user_id JOIN users u ON u.id=s.user_id WHERE p.id=NEW.plan_id AND p.status='reviewed' AND p.revision=NEW.plan_revision AND s.consent_at<=p.reviewed_at AND g.generation=NEW.consent_generation AND u.role='member' AND u.active=1 AND u.withdrawn_at IS NULL AND u.email_verified_at IS NOT NULL)
 OR (SELECT COUNT(*) FROM mail_announcement_deliveries WHERE plan_id=NEW.plan_id)>=5000
 THEN RAISE(ABORT,'mail_delivery_unavailable') END;
 SELECT CASE WHEN NEW.state='reserved' AND NOT EXISTS(SELECT 1 FROM mail_usage WHERE id=1 AND day_start<=unixepoch('now','start of day') AND month_start<=unixepoch('now','start of month') AND (day_start<>unixepoch('now','start of day') OR day_attempts<NEW.daily_limit) AND (month_start<>unixepoch('now','start of month') OR month_attempts<NEW.monthly_limit))
 THEN RAISE(ABORT,'mail_delivery_budget') END;
END;
CREATE TRIGGER mail_delivery_charge AFTER INSERT ON mail_announcement_deliveries WHEN NEW.state='reserved' BEGIN
 UPDATE mail_usage SET day_attempts=CASE WHEN day_start=unixepoch('now','start of day') THEN day_attempts+1 ELSE 1 END,month_attempts=CASE WHEN month_start=unixepoch('now','start of month') THEN month_attempts+1 ELSE 1 END,day_start=unixepoch('now','start of day'),month_start=unixepoch('now','start of month') WHERE id=1;
END;
CREATE TRIGGER mail_delivery_finalize_guard BEFORE UPDATE ON mail_announcement_deliveries BEGIN
 SELECT CASE WHEN OLD.state<>'reserved' OR NEW.state NOT IN('accepted','uncertain') OR NEW.finished_at IS NOT unixepoch()
 OR NEW.plan_id<>OLD.plan_id OR NEW.user_id<>OLD.user_id OR NEW.plan_revision<>OLD.plan_revision OR NEW.consent_generation<>OLD.consent_generation OR NEW.actor_id<>OLD.actor_id OR NEW.token_hash IS NOT OLD.token_hash OR NEW.created_at<>OLD.created_at OR NEW.daily_limit<>OLD.daily_limit OR NEW.monthly_limit<>OLD.monthly_limit
 THEN RAISE(ABORT,'mail_delivery_immutable') END;
END;
CREATE TRIGGER mail_delivery_no_delete BEFORE DELETE ON mail_announcement_deliveries BEGIN SELECT RAISE(ABORT,'mail_delivery_preserved'); END;
CREATE TRIGGER mail_plan_delivery_lock BEFORE UPDATE ON mail_announcement_plans WHEN NEW.status='draft' AND EXISTS(SELECT 1 FROM mail_announcement_deliveries WHERE plan_id=OLD.id) BEGIN SELECT RAISE(ABORT,'mail_plan_already_dispatched'); END;
