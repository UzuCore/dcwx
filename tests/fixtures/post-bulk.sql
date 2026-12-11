-- Disposable E2E database only. Exercise the D1 trigger implementation without account changes.
INSERT INTO posts(id,board_id,author_id,title,body)
 SELECT 900001,2,id,'QA bulk A','fixture A' FROM users WHERE role='admin' AND active=1 ORDER BY id LIMIT 1;
INSERT INTO posts(id,board_id,author_id,title,body)
 SELECT 900002,2,id,'QA bulk B','fixture B' FROM users WHERE role='admin' AND active=1 ORDER BY id LIMIT 1;
INSERT INTO post_bulk_jobs(request_id,actor_id,action,snapshot,issued_at)
 SELECT lower(hex(randomblob(32))),author_id,'pin',json_group_array(json_array(id,board_id,deleted,pinned,COALESCE(trashed_at,0),updated_at,secret,bulk_revision)),unixepoch() FROM posts WHERE id IN (900001,900002);
INSERT INTO post_bulk_jobs(request_id,actor_id,action,snapshot,issued_at)
 SELECT lower(hex(randomblob(32))),author_id,'unpin',json_group_array(json_array(id,board_id,deleted,pinned,COALESCE(trashed_at,0),updated_at,secret,bulk_revision)),unixepoch() FROM posts WHERE id IN (900001,900002);
INSERT INTO post_bulk_jobs(request_id,actor_id,action,snapshot,issued_at)
 SELECT lower(hex(randomblob(32))),author_id,'trash',json_group_array(json_array(id,board_id,deleted,pinned,COALESCE(trashed_at,0),updated_at,secret,bulk_revision)),unixepoch() FROM posts WHERE id IN (900001,900002);
INSERT INTO post_bulk_jobs(request_id,actor_id,action,snapshot,issued_at)
 SELECT lower(hex(randomblob(32))),author_id,'restore',json_group_array(json_array(id,board_id,deleted,pinned,COALESCE(trashed_at,0),updated_at,secret,bulk_revision)),unixepoch() FROM posts WHERE id IN (900001,900002);
