-- Explicit item-level capabilities. Existing administrator grants and content are unchanged.
CREATE TABLE staff_item_grants (
 user_id INTEGER NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL CHECK(kind IN('faq','poll')),
 item_id INTEGER NOT NULL CHECK(item_id>0),
 permission TEXT NOT NULL CHECK(permission IN('read','write','hide')),
 PRIMARY KEY(user_id,kind,item_id,permission)
) WITHOUT ROWID;
CREATE INDEX staff_item_target_idx ON staff_item_grants(kind,item_id,user_id,permission);
CREATE TRIGGER staff_item_guard BEFORE INSERT ON staff_item_grants BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND role='member')
 OR (SELECT COUNT(*) FROM staff_item_grants)>=500
 OR (NEW.kind='faq' AND NOT EXISTS(SELECT 1 FROM site_content f WHERE f.id=NEW.item_id AND f.kind='faq' AND f.enabled=1 AND f.min_level=0 AND f.href='' AND f.parent_id IS NULL AND f.starts_at=0 AND f.ends_at=0 AND f.body_html IS NULL))
 OR (NEW.kind='poll' AND NOT EXISTS(SELECT 1 FROM polls p WHERE p.id=NEW.item_id AND p.min_level=1 AND p.reward_points=0 AND p.closes_at>unixepoch() AND (p.enabled=1 OR NEW.permission='write')))
 THEN RAISE(ABORT,'staff_item_invalid') END;
END;
CREATE TRIGGER staff_item_immutable BEFORE UPDATE ON staff_item_grants BEGIN SELECT RAISE(ABORT,'staff_item_immutable'); END;
CREATE TRIGGER staff_item_revoke AFTER UPDATE OF active,role ON users WHEN NEW.active<>1 OR NEW.role<>'member' BEGIN
 DELETE FROM staff_item_grants WHERE user_id=NEW.id;
END;
CREATE TRIGGER staff_item_faq_delete AFTER DELETE ON site_content WHEN OLD.kind='faq' BEGIN
 DELETE FROM staff_item_grants WHERE kind='faq' AND item_id=OLD.id;
END;
CREATE TRIGGER staff_item_poll_delete AFTER DELETE ON polls BEGIN
 DELETE FROM staff_item_grants WHERE kind='poll' AND item_id=OLD.id;
END;
-- FAQ delegates may change ONLY text of an already-public unscheduled FAQ, or hide it.
-- The pre-existing administrator path is unchanged. Existing revision/audit triggers remain.
DROP TRIGGER site_content_update_guard;
CREATE TRIGGER site_content_update_guard BEFORE UPDATE ON site_content BEGIN
 SELECT CASE WHEN NEW.revision<>OLD.revision+1 OR NOT EXISTS(
 SELECT 1 FROM users u WHERE u.id=NEW.updated_by AND u.active=1 AND (
 u.role='admin' OR (u.role='member' AND OLD.kind='faq' AND OLD.enabled=1 AND OLD.min_level=0 AND OLD.href='' AND OLD.parent_id IS NULL AND OLD.starts_at=0 AND OLD.ends_at=0 AND OLD.body_html IS NULL
 AND NEW.id=OLD.id AND NEW.kind=OLD.kind AND NEW.slug=OLD.slug AND NEW.min_level=OLD.min_level AND NEW.href=OLD.href AND NEW.parent_id IS OLD.parent_id AND NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at AND NEW.body_html IS OLD.body_html AND NEW.sort_order=OLD.sort_order
 AND (SELECT value FROM settings WHERE key='site_content_enabled')='1'
 AND (
 (NEW.enabled=1 AND length(trim(NEW.title)) BETWEEN 1 AND 120 AND length(trim(NEW.body)) BETWEEN 1 AND 8000 AND EXISTS(SELECT 1 FROM staff_item_grants g WHERE g.user_id=u.id AND g.kind='faq' AND g.item_id=OLD.id AND g.permission='write'))
 OR (NEW.enabled=0 AND NEW.title=OLD.title AND NEW.body=OLD.body AND EXISTS(SELECT 1 FROM staff_item_grants g WHERE g.user_id=u.id AND g.kind='faq' AND g.item_id=OLD.id AND g.permission='hide'))
 )))) THEN RAISE(ABORT,'site_content_permission') END;
END;
-- Every visibility change, including the existing admin route, invalidates stale delegate forms.
ALTER TABLE polls ADD COLUMN visibility_revision INTEGER NOT NULL DEFAULT 0 CHECK(visibility_revision>=0);
CREATE TRIGGER poll_visibility_revision AFTER UPDATE OF enabled ON polls WHEN NEW.enabled<>OLD.enabled BEGIN
 UPDATE polls SET visibility_revision=OLD.visibility_revision+1 WHERE id=OLD.id;
END;
