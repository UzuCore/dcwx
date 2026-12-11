-- Small, bounded site-managed content. Existing installations remain unchanged.
INSERT INTO settings(key,value) VALUES('site_content_enabled','0');
CREATE TABLE site_content (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 kind TEXT NOT NULL CHECK(kind IN ('menu','banner','popup','faq','page')),
 slug TEXT NOT NULL CHECK(length(slug) BETWEEN 2 AND 40),
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
 body TEXT NOT NULL DEFAULT '' CHECK(length(body)<=20000),
 href TEXT NOT NULL DEFAULT '' CHECK(length(href)<=200),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 min_level INTEGER NOT NULL DEFAULT 0 CHECK(min_level BETWEEN 0 AND 10),
 sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order BETWEEN 0 AND 9999),
 starts_at INTEGER NOT NULL DEFAULT 0 CHECK(starts_at>=0),
 ends_at INTEGER NOT NULL DEFAULT 0 CHECK(ends_at=0 OR ends_at>starts_at),
 updated_by INTEGER NOT NULL REFERENCES users(id),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
 UNIQUE(kind,slug)
);
CREATE INDEX site_content_display_idx ON site_content(kind,enabled,sort_order,id);
CREATE TRIGGER site_content_limit BEFORE INSERT ON site_content BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM site_content WHERE kind=NEW.kind LIMIT 1 OFFSET 99) THEN RAISE(ABORT,'site_content_limit') END;
END;
CREATE TRIGGER site_content_identity BEFORE UPDATE OF kind,slug ON site_content BEGIN SELECT RAISE(ABORT,'site_content_identity'); END;
CREATE TRIGGER site_content_insert_guard BEFORE INSERT ON site_content BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role='admin' AND active=1) THEN RAISE(ABORT,'site_content_permission') END;
END;
CREATE TRIGGER site_content_update_guard BEFORE UPDATE ON site_content BEGIN
 SELECT CASE WHEN NEW.revision<>OLD.revision+1 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.updated_by AND role='admin' AND active=1) THEN RAISE(ABORT,'site_content_permission') END;
END;
CREATE TRIGGER site_content_create_audit AFTER INSERT ON site_content BEGIN
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.updated_by,'content.create',NEW.kind||':'||NEW.slug);
END;
CREATE TRIGGER site_content_update_audit AFTER UPDATE ON site_content BEGIN
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.updated_by,'content.update',NEW.kind||':'||NEW.slug);
END;
