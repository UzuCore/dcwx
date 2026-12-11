-- Bounded, idempotent, all-or-nothing post administration.
-- A monotonic revision also detects edits that occur within the same second.
ALTER TABLE posts ADD COLUMN bulk_revision INTEGER NOT NULL DEFAULT 0 CHECK(bulk_revision>=0);
CREATE TRIGGER post_bulk_revision AFTER UPDATE OF board_id,title,body,body_html,category,pinned,secret,deleted,updated_at,trashed_at ON posts BEGIN
 UPDATE posts SET bulk_revision=bulk_revision+1 WHERE id=NEW.id;
END;
CREATE TABLE post_bulk_quota (
 id INTEGER PRIMARY KEY CHECK(id=1),
 job_count INTEGER NOT NULL DEFAULT 0 CHECK(job_count BETWEEN 0 AND 4096)
);
INSERT INTO post_bulk_quota(id) VALUES(1);
CREATE TABLE post_bulk_jobs (
 request_id TEXT PRIMARY KEY CHECK(length(request_id)=64 AND request_id NOT GLOB '*[^0-9a-f]*'),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 action TEXT NOT NULL CHECK(action IN ('trash','restore','pin','unpin')),
 snapshot TEXT NOT NULL CHECK(length(snapshot)<=4096 AND json_valid(snapshot) AND json_type(snapshot)='array' AND json_array_length(snapshot) BETWEEN 1 AND 20),
 issued_at INTEGER NOT NULL CHECK(issued_at>0),
 created_at INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;
CREATE INDEX post_bulk_jobs_expiry_idx ON post_bulk_jobs(created_at,request_id);
-- Validate exact selected states using at most twenty primary-key lookups.
CREATE TRIGGER post_bulk_guard BEFORE INSERT ON post_bulk_jobs BEGIN
 SELECT CASE WHEN typeof(NEW.snapshot)<>'text' OR length(NEW.snapshot)>4096 OR NOT json_valid(NEW.snapshot) THEN RAISE(ABORT,'bulk_snapshot') END;
 SELECT CASE WHEN json_type(NEW.snapshot)<>'array' OR json_array_length(NEW.snapshot) NOT BETWEEN 1 AND 20 THEN RAISE(ABORT,'bulk_snapshot') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor_id AND role='admin' AND active=1)
 OR NOT EXISTS(SELECT 1 FROM post_bulk_quota WHERE id=1 AND job_count<4096)
 OR NEW.issued_at<=unixepoch()-600 OR NEW.issued_at>unixepoch()+5
 OR EXISTS(SELECT 1 FROM post_bulk_jobs WHERE request_id=NEW.request_id)
 THEN RAISE(ABORT,'bulk_unavailable') END;
 SELECT CASE WHEN EXISTS(
  SELECT 1 FROM json_each(NEW.snapshot) j WHERE j.type<>'array' OR json_array_length(j.value)<>8
   OR EXISTS(SELECT 1 FROM json_each(j.value) x WHERE x.type<>'integer')
 ) OR (SELECT COUNT(DISTINCT json_extract(value,'$[0]')) FROM json_each(NEW.snapshot))<>json_array_length(NEW.snapshot)
 THEN RAISE(ABORT,'bulk_snapshot') END;
 SELECT CASE WHEN EXISTS(
  SELECT 1 FROM json_each(NEW.snapshot) j LEFT JOIN posts p ON p.id=json_extract(j.value,'$[0]')
  WHERE p.id IS NULL OR p.board_id<>json_extract(j.value,'$[1]')
   OR p.deleted<>json_extract(j.value,'$[2]') OR p.pinned<>json_extract(j.value,'$[3]')
   OR COALESCE(p.trashed_at,0)<>json_extract(j.value,'$[4]')
   OR p.updated_at<>json_extract(j.value,'$[5]') OR p.secret<>json_extract(j.value,'$[6]') OR p.bulk_revision<>json_extract(j.value,'$[7]')
   OR NOT CASE NEW.action
    WHEN 'trash' THEN p.deleted=0
    WHEN 'restore' THEN p.deleted=1 AND p.trashed_at IS NOT NULL AND p.trashed_at+604800>unixepoch()
    WHEN 'pin' THEN p.deleted=0 AND p.pinned=0 AND p.secret=0
    WHEN 'unpin' THEN p.deleted=0 AND p.pinned=1
    ELSE 0 END
 ) THEN RAISE(ABORT,'bulk_stale') END;
END;
CREATE TRIGGER post_bulk_apply AFTER INSERT ON post_bulk_jobs BEGIN
 -- Separate UPDATEs ensure unrelated trash triggers are not entered for pin changes.
 UPDATE posts SET deleted=1,updated_at=unixepoch()
 WHERE NEW.action='trash' AND id IN (SELECT json_extract(value,'$[0]') FROM json_each(NEW.snapshot));
 UPDATE posts SET deleted=0,updated_at=unixepoch()
 WHERE NEW.action='restore' AND id IN (SELECT json_extract(value,'$[0]') FROM json_each(NEW.snapshot));
 UPDATE posts SET pinned=CASE NEW.action WHEN 'pin' THEN 1 ELSE 0 END,updated_at=unixepoch()
 WHERE NEW.action IN ('pin','unpin') AND id IN (SELECT json_extract(value,'$[0]') FROM json_each(NEW.snapshot));
 INSERT INTO audit_log(actor_id,action,target)
 SELECT NEW.actor_id,'post.bulk_'||NEW.action,CAST(json_extract(value,'$[0]') AS TEXT) FROM json_each(NEW.snapshot);
 UPDATE post_bulk_quota SET job_count=job_count+1 WHERE id=1;
END;
CREATE TRIGGER post_bulk_immutable BEFORE UPDATE ON post_bulk_jobs BEGIN
 SELECT RAISE(ABORT,'bulk_immutable');
END;
CREATE TRIGGER post_bulk_release AFTER DELETE ON post_bulk_jobs BEGIN
 UPDATE post_bulk_quota SET job_count=job_count-1 WHERE id=1;
END;
