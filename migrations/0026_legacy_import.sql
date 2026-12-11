-- Offline import provenance, no live import endpoint. Existing rows untouched.
CREATE TABLE legacy_import_batches (
 source TEXT PRIMARY KEY CHECK(length(source) BETWEEN 2 AND 30),
 digest TEXT NOT NULL CHECK(length(digest)=64 AND digest NOT GLOB '*[^0-9a-f]*'),
 group_id INTEGER REFERENCES board_groups(id) ON DELETE SET NULL,
 actor_id INTEGER NOT NULL REFERENCES users(id),
 board_count INTEGER NOT NULL CHECK(board_count BETWEEN 1 AND 20),
 post_count INTEGER NOT NULL CHECK(post_count BETWEEN 1 AND 5000),
 comment_count INTEGER NOT NULL CHECK(comment_count BETWEEN 0 AND 15000),
 created_at INTEGER NOT NULL DEFAULT(unixepoch())
) WITHOUT ROWID;
CREATE TABLE legacy_import_items (
 source TEXT NOT NULL REFERENCES legacy_import_batches(source),
 kind TEXT NOT NULL CHECK(kind IN('board','post','comment')),
 external_id TEXT NOT NULL CHECK(length(external_id) BETWEEN 1 AND 80),
 target_id INTEGER NOT NULL CHECK(target_id>0),
 PRIMARY KEY(source,kind,external_id),
 UNIQUE(kind,target_id)
) WITHOUT ROWID;
CREATE TRIGGER legacy_import_batch_limit BEFORE INSERT ON legacy_import_batches
 WHEN (SELECT COUNT(*) FROM legacy_import_batches)>=20 BEGIN SELECT RAISE(ABORT,'legacy_import_limit'); END;
CREATE TRIGGER legacy_import_item_immutable BEFORE UPDATE ON legacy_import_items BEGIN SELECT RAISE(ABORT,'legacy_import_immutable'); END;
