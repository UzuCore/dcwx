-- Additive services. No existing role, board, account or post is changed.
CREATE TABLE staff_grants (
 user_id INTEGER NOT NULL REFERENCES users(id),
 capability TEXT NOT NULL CHECK(capability IN ('inquiry','board','group')),
 scope_id INTEGER NOT NULL CHECK(scope_id>=0),
 CHECK((capability='inquiry' AND scope_id=0) OR (capability IN ('board','group') AND scope_id>0)),
 PRIMARY KEY(user_id,capability,scope_id)
) WITHOUT ROWID;
CREATE TRIGGER staff_grant_guard BEFORE INSERT ON staff_grants BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND role='member')
 OR (NEW.capability='board' AND NOT EXISTS(SELECT 1 FROM boards WHERE id=NEW.scope_id))
 OR (NEW.capability='group' AND NOT EXISTS(SELECT 1 FROM board_groups WHERE id=NEW.scope_id))
 OR (SELECT COUNT(*) FROM staff_grants)>=500 THEN RAISE(ABORT,'staff_grant_invalid') END;
END;
CREATE TRIGGER staff_grant_revoke AFTER UPDATE OF active,role ON users WHEN NEW.active<>1 OR NEW.role<>'member' BEGIN
 DELETE FROM staff_grants WHERE user_id=NEW.id;
END;
CREATE TABLE inquiry_quota(id INTEGER PRIMARY KEY CHECK(id=1),total_count INTEGER NOT NULL CHECK(total_count BETWEEN 0 AND 10000));
INSERT INTO inquiry_quota VALUES(1,0);
CREATE TABLE inquiries (
 id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL REFERENCES users(id),
 parent_id INTEGER REFERENCES inquiries(id),
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
 question TEXT NOT NULL CHECK(length(question) BETWEEN 1 AND 4000),
 answer TEXT NOT NULL DEFAULT '' CHECK(length(answer)<=4000),
 answered_by INTEGER REFERENCES users(id), created_at INTEGER NOT NULL DEFAULT(unixepoch()), answered_at INTEGER,
 CHECK((answered_by IS NULL AND answered_at IS NULL AND answer='') OR (answered_by IS NOT NULL AND answered_at IS NOT NULL AND length(answer)>0))
);
CREATE INDEX inquiries_owner_idx ON inquiries(owner_id,id DESC);
CREATE INDEX inquiries_pending_idx ON inquiries(id DESC) WHERE answered_at IS NULL;
CREATE UNIQUE INDEX inquiry_followup_idx ON inquiries(parent_id) WHERE parent_id IS NOT NULL;
CREATE TRIGGER inquiry_create_guard BEFORE INSERT ON inquiries BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.owner_id AND active=1 AND role='member')
 OR (SELECT COUNT(*) FROM (SELECT id FROM inquiries WHERE owner_id=NEW.owner_id LIMIT 100))>=100
 OR NOT EXISTS(SELECT 1 FROM inquiry_quota WHERE id=1 AND total_count<10000)
 OR (NEW.parent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM inquiries i WHERE i.id=NEW.parent_id AND i.owner_id=NEW.owner_id AND i.answered_at IS NOT NULL))
 THEN RAISE(ABORT,'inquiry_limit') END;
END;
CREATE TRIGGER inquiry_insert_count AFTER INSERT ON inquiries BEGIN UPDATE inquiry_quota SET total_count=total_count+1 WHERE id=1; END;
CREATE TRIGGER inquiry_delete_count AFTER DELETE ON inquiries BEGIN UPDATE inquiry_quota SET total_count=total_count-1 WHERE id=1; END;
CREATE TRIGGER inquiry_answer_guard BEFORE UPDATE ON inquiries BEGIN
 SELECT CASE WHEN OLD.answered_at IS NOT NULL OR NEW.owner_id<>OLD.owner_id OR NEW.parent_id IS NOT OLD.parent_id OR NEW.title<>OLD.title OR NEW.question<>OLD.question
 OR NEW.created_at<>OLD.created_at OR NEW.id<>OLD.id OR NEW.answered_by IS NULL OR NEW.answered_at IS NULL
 OR NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.answered_by AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM staff_grants g WHERE g.user_id=u.id AND g.capability='inquiry' AND g.scope_id=0)))
 THEN RAISE(ABORT,'inquiry_answer_denied') END;
END;
CREATE TRIGGER inquiry_answer_audit AFTER UPDATE ON inquiries BEGIN
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.answered_by,'inquiry.answer',CAST(NEW.id AS TEXT));
END;
CREATE TABLE polls (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
 options TEXT NOT NULL CHECK(json_valid(options) AND json_type(options)='array' AND json_array_length(options) BETWEEN 2 AND 6),
 min_level INTEGER NOT NULL CHECK(min_level BETWEEN 1 AND 9),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 closes_at INTEGER NOT NULL CHECK(closes_at>0), created_by INTEGER NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()), vote_count INTEGER NOT NULL DEFAULT 0 CHECK(vote_count BETWEEN 0 AND 5000),
 choice_counts TEXT NOT NULL DEFAULT '[0,0,0,0,0,0]' CHECK(json_valid(choice_counts) AND json_array_length(choice_counts)=6)
);
CREATE INDEX polls_visible_idx ON polls(enabled,id DESC);
CREATE TABLE poll_votes (
 poll_id INTEGER NOT NULL REFERENCES polls(id), user_id INTEGER NOT NULL REFERENCES users(id),
 choice INTEGER NOT NULL CHECK(choice BETWEEN 0 AND 5), PRIMARY KEY(poll_id,user_id)
) WITHOUT ROWID;
CREATE TRIGGER poll_create_guard BEFORE INSERT ON polls BEGIN
 SELECT CASE WHEN (SELECT COUNT(*) FROM (SELECT id FROM polls LIMIT 100))>=100
 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.created_by AND role='admin' AND active=1)
 OR NEW.closes_at<=unixepoch() OR NEW.closes_at>unixepoch()+31536000
 OR EXISTS(SELECT 1 FROM json_each(NEW.options) WHERE type<>'text' OR length(value) NOT BETWEEN 1 AND 100)
 THEN RAISE(ABORT,'poll_invalid') END;
END;
CREATE TRIGGER poll_vote_guard BEFORE INSERT ON poll_votes BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM polls p JOIN users u ON u.id=NEW.user_id WHERE p.id=NEW.poll_id AND p.enabled=1 AND p.closes_at>unixepoch() AND p.vote_count<5000 AND u.active=1 AND u.level>=p.min_level AND NEW.choice<json_array_length(p.options))
 THEN RAISE(ABORT,'poll_vote_denied') END;
END;
CREATE TRIGGER poll_vote_count AFTER INSERT ON poll_votes BEGIN
 UPDATE polls SET vote_count=vote_count+1,choice_counts=json_set(choice_counts,'$['||NEW.choice||']',json_extract(choice_counts,'$['||NEW.choice||']')+1) WHERE id=NEW.poll_id;
END;
CREATE TRIGGER poll_vote_immutable BEFORE UPDATE ON poll_votes BEGIN
 SELECT RAISE(ABORT,'poll_vote_immutable');
END;
CREATE TRIGGER poll_vote_delete BEFORE DELETE ON poll_votes BEGIN
 SELECT RAISE(ABORT,'poll_vote_immutable');
END;
CREATE TRIGGER poll_options_immutable BEFORE UPDATE OF options,min_level,closes_at,title,created_by ON polls BEGIN
 SELECT RAISE(ABORT,'poll_options_immutable');
END;
-- Optional authoring policy. Defaults preserve all existing posts and forms.
ALTER TABLE boards ADD COLUMN body_min INTEGER NOT NULL DEFAULT 1 CHECK(body_min BETWEEN 1 AND 20000);
ALTER TABLE boards ADD COLUMN body_max INTEGER NOT NULL DEFAULT 20000 CHECK(body_max BETWEEN 1 AND 20000 AND body_max>=body_min);
ALTER TABLE boards ADD COLUMN write_template TEXT NOT NULL DEFAULT '' CHECK(length(write_template)<=4000);
ALTER TABLE boards ADD COLUMN edit_comment_limit INTEGER NOT NULL DEFAULT 0 CHECK(edit_comment_limit BETWEEN 0 AND 1000);
ALTER TABLE boards ADD COLUMN delete_comment_limit INTEGER NOT NULL DEFAULT 0 CHECK(delete_comment_limit BETWEEN 0 AND 1000);
ALTER TABLE boards ADD COLUMN search_enabled INTEGER NOT NULL DEFAULT 1 CHECK(search_enabled IN (0,1));
-- Insert guard also covers concurrent changes of policy; existing posts/copies are preserved.
CREATE TRIGGER post_body_policy_insert BEFORE INSERT ON posts WHEN NEW.author_id IN(SELECT id FROM users WHERE role='member' AND id=NEW.author_id) BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM boards b WHERE b.id=NEW.board_id AND length(NEW.body) BETWEEN b.body_min AND b.body_max) THEN RAISE(ABORT,'board_body_policy') END;
END;
-- Default-off, bounded, approximate views of public/free posts only.
ALTER TABLE posts ADD COLUMN view_count INTEGER NOT NULL DEFAULT 0 CHECK(view_count BETWEEN 0 AND 2147483647);
INSERT INTO settings(key,value) VALUES('post_views_enabled','0');
CREATE TABLE post_view_quota(id INTEGER PRIMARY KEY CHECK(id=1), day INTEGER NOT NULL, hits INTEGER NOT NULL CHECK(hits BETWEEN 0 AND 1000));
INSERT INTO post_view_quota(id,day,hits) VALUES(1,0,0);
CREATE TRIGGER post_view_record AFTER UPDATE OF view_count ON posts WHEN NEW.view_count=OLD.view_count+1 BEGIN
 UPDATE post_view_quota SET hits=CASE WHEN day=unixepoch()/86400 THEN hits+1 ELSE 1 END,day=unixepoch()/86400 WHERE id=1;
END;
CREATE INDEX reports_reason_cursor_idx ON content_reports(state,reason,id DESC);
CREATE INDEX comments_public_recent_idx ON comments(id DESC) WHERE deleted=0;
