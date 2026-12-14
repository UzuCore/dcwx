-- Separate short-lived presence from anonymous, long-term visit aggregates.
CREATE TABLE online_presence (
 visitor_key TEXT PRIMARY KEY,
 user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
 ip TEXT NOT NULL CHECK(length(ip) BETWEEN 2 AND 45),
 page_path TEXT NOT NULL CHECK(length(page_path) BETWEEN 1 AND 120 AND substr(page_path,1,1)='/' AND instr(page_path,'?')=0 AND instr(page_path,'#')=0),
 last_seen INTEGER NOT NULL CHECK(last_seen>=0),
 CHECK((user_id IS NULL AND visitor_key='g:'||ip) OR (user_id>0 AND visitor_key='m:'||user_id))
) WITHOUT ROWID;
CREATE INDEX online_presence_recent_idx ON online_presence(last_seen DESC,visitor_key);
CREATE TABLE online_presence_budget (
 id INTEGER PRIMARY KEY CHECK(id=1),
 bucket INTEGER NOT NULL CHECK(bucket>=0),
 writes INTEGER NOT NULL CHECK(writes BETWEEN 0 AND 32)
);
INSERT INTO online_presence_budget VALUES(1,0,0);
-- Only successful inserts/updates consume budget. D1 serializes statements.
-- Prune expired rows on every successful write, even if cron is delayed.
CREATE TRIGGER online_presence_insert AFTER INSERT ON online_presence BEGIN
 UPDATE online_presence_budget SET writes=CASE WHEN bucket=NEW.last_seen/300 THEN writes+1 ELSE 1 END,bucket=NEW.last_seen/300 WHERE id=1;
 DELETE FROM online_presence WHERE last_seen<=NEW.last_seen-300;
END;
CREATE TRIGGER online_presence_update AFTER UPDATE ON online_presence BEGIN
 UPDATE online_presence_budget SET writes=CASE WHEN bucket=NEW.last_seen/300 THEN writes+1 ELSE 1 END,bucket=NEW.last_seen/300 WHERE id=1;
 DELETE FROM online_presence WHERE last_seen<=NEW.last_seen-300;
END;
CREATE TRIGGER online_presence_disable AFTER UPDATE OF value ON settings
 WHEN NEW.key='visit_stats_enabled' AND NEW.value<>'1' BEGIN
 DELETE FROM online_presence;
END;
