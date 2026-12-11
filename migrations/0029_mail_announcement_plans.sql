-- Reviewed service-announcement plans only. No delivery queue or address snapshots.
CREATE TABLE mail_announcement_plans (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 subject TEXT NOT NULL CHECK(length(subject) BETWEEN 1 AND 120 AND length(trim(subject))>0 AND instr(subject,char(10))=0 AND instr(subject,char(13))=0 AND instr(subject,char(0))=0),
 body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 4000 AND length(trim(body))>0 AND instr(body,char(0))=0),
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN('draft','reviewed','cancelled')),
 revision INTEGER NOT NULL DEFAULT 0 CHECK(revision BETWEEN 0 AND 1000000),
 created_by INTEGER NOT NULL REFERENCES users(id),
 last_actor_id INTEGER NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
 reviewed_by INTEGER REFERENCES users(id),
 reviewed_at INTEGER,
 reviewed_count INTEGER CHECK(reviewed_count BETWEEN 0 AND 5000),
 CHECK((reviewed_by IS NULL AND reviewed_at IS NULL AND reviewed_count IS NULL AND status<>'reviewed') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND reviewed_count IS NOT NULL AND status<>'draft' AND reviewed_at>=created_at AND reviewed_at<=updated_at))
);
CREATE TRIGGER mail_plan_insert_guard BEFORE INSERT ON mail_announcement_plans BEGIN
 SELECT CASE WHEN NEW.status<>'draft' OR NEW.revision<>0 OR NEW.created_by<>NEW.last_actor_id OR NEW.created_at<>unixepoch() OR NEW.updated_at<>NEW.created_at
 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.last_actor_id AND active=1 AND role='admin')
 OR (SELECT COUNT(*) FROM mail_announcement_plans)>=100 THEN RAISE(ABORT,'mail_plan_unavailable') END;
END;
CREATE TRIGGER mail_plan_update_guard BEFORE UPDATE ON mail_announcement_plans BEGIN
 SELECT CASE WHEN OLD.status='cancelled' OR NEW.id<>OLD.id OR NEW.created_by<>OLD.created_by OR NEW.created_at<>OLD.created_at OR NEW.revision<>OLD.revision+1 OR NEW.updated_at<>unixepoch() OR NEW.updated_at<OLD.updated_at OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.last_actor_id AND active=1 AND role='admin')
 THEN RAISE(ABORT,'mail_plan_transition') END;
 SELECT CASE WHEN (OLD.status<>'draft' OR NEW.status<>'draft') AND (NEW.subject<>OLD.subject OR NEW.body<>OLD.body) THEN RAISE(ABORT,'mail_plan_immutable_content') END;
 SELECT CASE WHEN NEW.status='reviewed' AND (OLD.status<>'draft' OR NEW.reviewed_by IS NOT NEW.last_actor_id OR NEW.reviewed_at IS NOT unixepoch() OR NEW.reviewed_count IS NOT (SELECT COUNT(*) FROM mail_subscriptions s CROSS JOIN users u ON u.id=s.user_id WHERE u.active=1 AND u.role='member' AND u.withdrawn_at IS NULL AND u.email_verified_at IS NOT NULL))
 THEN RAISE(ABORT,'mail_plan_review') END;
 SELECT CASE WHEN NEW.status='cancelled' AND (NEW.reviewed_by IS NOT OLD.reviewed_by OR NEW.reviewed_at IS NOT OLD.reviewed_at OR NEW.reviewed_count IS NOT OLD.reviewed_count) THEN RAISE(ABORT,'mail_plan_review_history') END;
END;
CREATE TRIGGER mail_plan_no_delete BEFORE DELETE ON mail_announcement_plans BEGIN SELECT RAISE(ABORT,'mail_plan_preserved'); END;
CREATE TRIGGER mail_plan_audit_insert AFTER INSERT ON mail_announcement_plans BEGIN
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.last_actor_id,'mail.plan.create',CAST(NEW.id AS TEXT)||':0');
END;
CREATE TRIGGER mail_plan_audit_update AFTER UPDATE ON mail_announcement_plans BEGIN
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.last_actor_id,CASE NEW.status WHEN 'reviewed' THEN 'mail.plan.review' WHEN 'cancelled' THEN 'mail.plan.cancel' ELSE CASE OLD.status WHEN 'reviewed' THEN 'mail.plan.reopen' ELSE 'mail.plan.edit' END END,CAST(NEW.id AS TEXT)||':'||CAST(NEW.revision AS TEXT));
END;
