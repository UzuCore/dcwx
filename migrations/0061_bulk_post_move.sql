-- Expand the existing bounded, atomic administrator bulk queue.
CREATE TABLE legacy_bulk_post_moves(
 post_id INTEGER NOT NULL REFERENCES posts(id),
 previous_revision INTEGER NOT NULL CHECK(previous_revision>=0),
 source TEXT NOT NULL REFERENCES legacy_live_releases(source),
 origin_board_id INTEGER NOT NULL REFERENCES boards(id),
 from_board_id INTEGER NOT NULL REFERENCES boards(id),
 to_board_id INTEGER NOT NULL REFERENCES boards(id),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 request_id TEXT NOT NULL,
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(post_id,previous_revision),
 CHECK(from_board_id<>to_board_id)
) WITHOUT ROWID;
CREATE TRIGGER legacy_bulk_move_immutable BEFORE UPDATE ON legacy_bulk_post_moves BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_bulk_move_hold BEFORE DELETE ON legacy_bulk_post_moves BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER post_bulk_guard;
DROP TRIGGER post_bulk_apply;
DROP TRIGGER post_bulk_immutable;
DROP TRIGGER post_bulk_release;
DROP INDEX post_bulk_jobs_expiry_idx;
ALTER TABLE post_bulk_jobs RENAME TO post_bulk_jobs_old;
CREATE TABLE post_bulk_jobs (
 request_id TEXT PRIMARY KEY CHECK(length(request_id)=64 AND request_id NOT GLOB '*[^0-9a-f]*'),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 action TEXT NOT NULL CHECK(action IN ('trash','restore','pin','unpin','move')),
 snapshot TEXT NOT NULL CHECK(length(snapshot)<=4096 AND json_valid(snapshot) AND json_type(snapshot)='array' AND json_array_length(snapshot) BETWEEN 1 AND 20),
 issued_at INTEGER NOT NULL CHECK(issued_at>0),
 target_board_id INTEGER REFERENCES boards(id),
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 CHECK((action='move' AND target_board_id IS NOT NULL) OR (action<>'move' AND target_board_id IS NULL))
) WITHOUT ROWID;
INSERT INTO post_bulk_jobs(request_id,actor_id,action,snapshot,issued_at,created_at) SELECT request_id,actor_id,action,snapshot,issued_at,created_at FROM post_bulk_jobs_old;
DROP TABLE post_bulk_jobs_old;
CREATE INDEX post_bulk_jobs_expiry_idx ON post_bulk_jobs(created_at,request_id);
-- Validate exact selected states using at most twenty primary-key lookups.
CREATE TRIGGER post_bulk_guard BEFORE INSERT ON post_bulk_jobs BEGIN
 SELECT CASE WHEN typeof(NEW.snapshot)<>'text' OR length(NEW.snapshot)>4096 OR NOT json_valid(NEW.snapshot) THEN RAISE(ABORT,'bulk_snapshot') END;
 SELECT CASE WHEN json_type(NEW.snapshot)<>'array' OR json_array_length(NEW.snapshot) NOT BETWEEN 1 AND 20 THEN RAISE(ABORT,'bulk_snapshot') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor_id AND role='admin' AND active=1 AND withdrawn_at IS NULL)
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
    WHEN 'move' THEN p.deleted=0 AND p.board_id<>NEW.target_board_id AND EXISTS(SELECT 1 FROM boards dst WHERE dst.id=NEW.target_board_id AND dst.enabled=1)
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
 -- Historical provenance is recorded before the board update, in the same
 -- transaction. A failed policy check rolls back the entire job.
 INSERT INTO legacy_bulk_post_moves(post_id,previous_revision,source,origin_board_id,from_board_id,to_board_id,actor_id,request_id)
 SELECT p.id,p.bulk_revision,r.source,COALESCE(m.source_board_id,(SELECT h.origin_board_id FROM legacy_bulk_post_moves h WHERE h.post_id=p.id ORDER BY h.previous_revision DESC LIMIT 1),p.board_id),p.board_id,NEW.target_board_id,NEW.actor_id,NEW.request_id
 FROM json_each(NEW.snapshot) j JOIN posts p ON p.id=json_extract(j.value,'$[0]')
 JOIN legacy_complete_records r ON r.kind='post' AND r.target_id=p.id AND r.post_id=p.id
 JOIN legacy_live_releases lr ON lr.source=r.source
 LEFT JOIN legacy_live_post_moves m ON m.post_id=p.id AND m.source=r.source
 WHERE NEW.action='move';
 UPDATE posts SET board_id=NEW.target_board_id,category='',pinned=0,updated_at=unixepoch()
 WHERE NEW.action='move' AND id IN (SELECT json_extract(value,'$[0]') FROM json_each(NEW.snapshot));
 INSERT INTO audit_log(actor_id,action,target)
 SELECT NEW.actor_id,'post.bulk_'||NEW.action,CAST(json_extract(value,'$[0]') AS TEXT)||CASE WHEN NEW.action='move' THEN ':'||json_extract(value,'$[1]')||'->'||NEW.target_board_id ELSE '' END FROM json_each(NEW.snapshot);
 UPDATE post_bulk_quota SET job_count=job_count+1 WHERE id=1;
END;
CREATE TRIGGER post_bulk_immutable BEFORE UPDATE ON post_bulk_jobs BEGIN
 SELECT RAISE(ABORT,'bulk_immutable');
END;
CREATE TRIGGER post_bulk_release AFTER DELETE ON post_bulk_jobs BEGIN
 UPDATE post_bulk_quota SET job_count=job_count-1 WHERE id=1;
END;
CREATE TRIGGER legacy_bulk_move_insert_guard BEFORE INSERT ON legacy_bulk_post_moves
 WHEN NOT EXISTS(
 SELECT 1 FROM post_bulk_jobs j JOIN posts p ON p.id=NEW.post_id AND p.board_id=NEW.from_board_id AND p.bulk_revision=NEW.previous_revision AND p.deleted=0
 JOIN legacy_complete_records r ON r.kind='post' AND r.target_id=p.id AND r.post_id=p.id AND r.source=NEW.source
 JOIN legacy_live_releases lr ON lr.source=r.source
 JOIN legacy_import_batches x ON x.source=r.source AND x.complete_archive=1
 JOIN boards origin ON origin.id=NEW.origin_board_id AND origin.group_id=x.group_id
 JOIN legacy_service_board_policies bp ON bp.board_id=origin.id AND bp.source=r.source
 JOIN boards dst ON dst.id=NEW.to_board_id AND dst.enabled=1
 LEFT JOIN legacy_live_post_moves m ON m.post_id=p.id AND m.source=r.source
 WHERE j.request_id=NEW.request_id AND j.action='move' AND j.actor_id=NEW.actor_id AND j.target_board_id=NEW.to_board_id
 AND NEW.origin_board_id=COALESCE(m.source_board_id,(SELECT h.origin_board_id FROM legacy_bulk_post_moves h WHERE h.post_id=p.id ORDER BY h.previous_revision DESC LIMIT 1),p.board_id)
 AND EXISTS(SELECT 1 FROM json_each(j.snapshot) q WHERE json_extract(q.value,'$[0]')=p.id AND json_extract(q.value,'$[7]')=p.bulk_revision)
 AND NOT EXISTS(SELECT 1 FROM legacy_import_batches z JOIN legacy_review_service_stages st ON st.source=z.source WHERE z.group_id=dst.group_id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=z.source))
 )
 BEGIN SELECT RAISE(ABORT,'legacy_bulk_move_denied'); END;
DROP TRIGGER legacy_review_service_post_move_hold;
CREATE TRIGGER legacy_review_service_post_move_hold BEFORE UPDATE OF board_id ON posts
 WHEN NEW.board_id<>OLD.board_id AND NOT EXISTS(SELECT 1 FROM legacy_bulk_post_moves h WHERE h.post_id=OLD.id AND h.previous_revision=OLD.bulk_revision AND h.from_board_id=OLD.board_id AND h.to_board_id=NEW.board_id) AND (EXISTS(SELECT 1 FROM legacy_bulk_post_moves h WHERE h.post_id=OLD.id) OR EXISTS(
  SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id
  JOIN legacy_review_service_stages s ON s.source=x.source
  WHERE (b.id=OLD.board_id OR b.id=NEW.board_id)
   AND (NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source)
    OR (EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='post' AND i.target_id=OLD.id)
     AND NOT EXISTS(SELECT 1 FROM legacy_live_post_moves m LEFT JOIN legacy_live_post_returns r ON r.post_id=m.post_id
      WHERE m.source=x.source AND m.post_id=OLD.id AND (
       (r.post_id IS NULL AND m.source_board_id=OLD.board_id AND m.target_board_id=NEW.board_id)
       OR (r.previous_revision=OLD.bulk_revision AND OLD.secret=1 AND NEW.secret=1 AND OLD.author_id=NEW.author_id AND m.target_board_id=OLD.board_id AND m.source_board_id=NEW.board_id)
      ))))
 ))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
