-- Privacy-preserving, bounded visit counters; existing sites remain opt-in.
INSERT INTO settings(key,value) VALUES('visit_stats_enabled','0');
CREATE TABLE visit_buckets (
 bucket INTEGER PRIMARY KEY CHECK(bucket>=0 AND bucket%300=0),
 guests INTEGER NOT NULL CHECK(guests>=0),
 members INTEGER NOT NULL CHECK(members>=0),
 first_visits INTEGER NOT NULL CHECK(first_visits>=0 AND first_visits<=guests+members),
 CHECK(guests+members BETWEEN 1 AND 16)
);
CREATE INDEX users_created_idx ON users(created_at DESC,id DESC);
CREATE INDEX posts_created_idx ON posts(created_at DESC,id DESC);
CREATE INDEX comments_created_idx ON comments(created_at DESC,id DESC);
CREATE TABLE operation_status (
 id INTEGER PRIMARY KEY CHECK(id=1),
 maintenance_at INTEGER NOT NULL DEFAULT 0 CHECK(maintenance_at>=0),
 backup_verified_at INTEGER NOT NULL DEFAULT 0 CHECK(backup_verified_at>=0),
 backup_bytes INTEGER NOT NULL DEFAULT 0 CHECK(backup_bytes>=0)
);
INSERT INTO operation_status(id) VALUES(1);
