-- Bounded moderation queue, optional literal text policy, and atomic anti-flood checks.
CREATE TABLE moderation_policy (
 id INTEGER PRIMARY KEY CHECK(id=1),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 filter_enabled INTEGER NOT NULL DEFAULT 0 CHECK(filter_enabled IN (0,1)),
 spam_enabled INTEGER NOT NULL DEFAULT 0 CHECK(spam_enabled IN (0,1))
);
INSERT INTO moderation_policy(id) VALUES(1);
CREATE TABLE forbidden_terms (
 term TEXT PRIMARY KEY CHECK(length(term) BETWEEN 2 AND 64),
 created_by INTEGER NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;
CREATE TRIGGER forbidden_terms_cap BEFORE INSERT ON forbidden_terms
WHEN NOT EXISTS(SELECT 1 FROM forbidden_terms WHERE term=NEW.term) BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM forbidden_terms LIMIT 1 OFFSET 99) THEN RAISE(ABORT,'forbidden_terms_cap') END;
END;
CREATE TRIGGER forbidden_terms_added AFTER INSERT ON forbidden_terms BEGIN
 UPDATE moderation_policy SET revision=revision+1 WHERE id=1;
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.created_by,'moderation.term_add','literal rule');
END;
CREATE TRIGGER forbidden_terms_removed AFTER DELETE ON forbidden_terms BEGIN
 UPDATE moderation_policy SET revision=revision+1 WHERE id=1;
END;
CREATE TRIGGER forbidden_terms_immutable BEFORE UPDATE ON forbidden_terms BEGIN SELECT RAISE(ABORT,'forbidden_term_immutable'); END;
CREATE TRIGGER moderation_policy_changed AFTER UPDATE OF filter_enabled,spam_enabled ON moderation_policy
WHEN OLD.filter_enabled<>NEW.filter_enabled OR OLD.spam_enabled<>NEW.spam_enabled BEGIN
 UPDATE moderation_policy SET revision=revision+1 WHERE id=1;
END;
CREATE INDEX comments_author_cursor_idx ON comments(author_id,id DESC);
CREATE TRIGGER post_antiflood BEFORE INSERT ON posts
WHEN NEW.deleted=0 AND (SELECT spam_enabled FROM moderation_policy WHERE id=1)=1 AND EXISTS(SELECT 1 FROM users WHERE id=NEW.author_id AND role='member') BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM (SELECT created_at,body FROM posts WHERE author_id=NEW.author_id ORDER BY id DESC LIMIT 1) last
 WHERE last.created_at>unixepoch()-10 OR (last.created_at>unixepoch()-120 AND last.body=NEW.body))
 THEN RAISE(ABORT,'moderation_flood') END;
END;
CREATE TRIGGER comment_antiflood BEFORE INSERT ON comments
WHEN NEW.deleted=0 AND (SELECT spam_enabled FROM moderation_policy WHERE id=1)=1 AND EXISTS(SELECT 1 FROM users WHERE id=NEW.author_id AND role='member') BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM (SELECT created_at,body FROM comments WHERE author_id=NEW.author_id ORDER BY id DESC LIMIT 1) last
 WHERE last.created_at>unixepoch()-5 OR (last.created_at>unixepoch()-120 AND last.body=NEW.body))
 THEN RAISE(ABORT,'moderation_flood') END;
END;
CREATE TABLE report_quota (
 id INTEGER PRIMARY KEY CHECK(id=1),
 open_count INTEGER NOT NULL DEFAULT 0 CHECK(open_count BETWEEN 0 AND 2000),
 total_count INTEGER NOT NULL DEFAULT 0 CHECK(total_count BETWEEN 0 AND 20000),
 CHECK(open_count<=total_count)
);
INSERT INTO report_quota(id) VALUES(1);
CREATE TABLE content_reports (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 post_id INTEGER NOT NULL REFERENCES posts(id),
 comment_id INTEGER NOT NULL DEFAULT 0 CHECK(comment_id>=0),
 reporter_id INTEGER NOT NULL REFERENCES users(id),
 target_user_id INTEGER NOT NULL REFERENCES users(id),
 reason TEXT NOT NULL CHECK(reason IN ('spam','abuse','privacy','illegal','other')),
 detail TEXT NOT NULL DEFAULT '' CHECK(length(detail)<=300),
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','resolved','dismissed')),
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 reviewed_at INTEGER,
 reviewed_by INTEGER REFERENCES users(id),
 CHECK(reporter_id<>target_user_id),
 CHECK((state='open' AND reviewed_at IS NULL AND reviewed_by IS NULL) OR (state<>'open' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)),
 UNIQUE(reporter_id,post_id,comment_id)
);
CREATE INDEX content_reports_state_idx ON content_reports(state,id DESC);
CREATE INDEX content_reports_reporter_idx ON content_reports(reporter_id,id DESC);
CREATE INDEX content_reports_reporter_open_idx ON content_reports(reporter_id,id) WHERE state='open';
CREATE INDEX content_reports_expiry_idx ON content_reports(reviewed_at,id) WHERE reviewed_at IS NOT NULL;
CREATE TRIGGER content_report_guard BEFORE INSERT ON content_reports BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM report_quota WHERE id=1 AND open_count<2000 AND total_count<20000)
 OR EXISTS(SELECT 1 FROM content_reports WHERE reporter_id=NEW.reporter_id AND state='open' LIMIT 1 OFFSET 19)
 THEN RAISE(ABORT,'report_capacity') END;
 SELECT CASE WHEN NEW.state<>'open' OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.reporter_id AND role='member' AND active=1)
 OR NOT EXISTS(SELECT 1 FROM posts p WHERE p.id=NEW.post_id AND p.deleted=0 AND ((NEW.comment_id=0 AND p.author_id=NEW.target_user_id) OR (NEW.comment_id>0 AND EXISTS(SELECT 1 FROM comments c WHERE c.id=NEW.comment_id AND c.post_id=p.id AND c.deleted=0 AND c.author_id=NEW.target_user_id))))
 THEN RAISE(ABORT,'report_target') END;
END;
CREATE TRIGGER content_report_count AFTER INSERT ON content_reports BEGIN
 UPDATE report_quota SET open_count=open_count+1,total_count=total_count+1 WHERE id=1;
END;
CREATE TRIGGER content_report_identity BEFORE UPDATE OF post_id,comment_id,reporter_id,target_user_id,reason,detail,created_at ON content_reports BEGIN
 SELECT RAISE(ABORT,'report_identity');
END;
CREATE TRIGGER content_report_review BEFORE UPDATE OF state,reviewed_at,reviewed_by ON content_reports BEGIN
 SELECT CASE WHEN OLD.state<>'open' OR NEW.state='open' OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.reviewed_by AND role='admin' AND active=1) THEN RAISE(ABORT,'report_review') END;
END;
CREATE TRIGGER content_report_reviewed AFTER UPDATE OF state ON content_reports BEGIN
 UPDATE report_quota SET open_count=open_count-1 WHERE id=1;
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.reviewed_by,'report.'||NEW.state,CAST(NEW.id AS TEXT));
END;
CREATE TRIGGER content_report_delete AFTER DELETE ON content_reports BEGIN
 UPDATE report_quota SET total_count=total_count-1,open_count=open_count-(OLD.state='open') WHERE id=1;
END;
