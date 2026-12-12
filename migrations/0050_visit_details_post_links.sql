-- Add coarse aggregate dimensions without persisting raw user agents.
ALTER TABLE visit_buckets ADD COLUMN browser_edge INTEGER NOT NULL DEFAULT 0 CHECK(browser_edge BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN browser_firefox INTEGER NOT NULL DEFAULT 0 CHECK(browser_firefox BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN browser_chrome INTEGER NOT NULL DEFAULT 0 CHECK(browser_chrome BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN browser_safari INTEGER NOT NULL DEFAULT 0 CHECK(browser_safari BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN browser_samsung INTEGER NOT NULL DEFAULT 0 CHECK(browser_samsung BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN browser_opera INTEGER NOT NULL DEFAULT 0 CHECK(browser_opera BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN browser_other INTEGER NOT NULL DEFAULT 0 CHECK(browser_other BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN os_android INTEGER NOT NULL DEFAULT 0 CHECK(os_android BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN os_ios INTEGER NOT NULL DEFAULT 0 CHECK(os_ios BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN os_windows INTEGER NOT NULL DEFAULT 0 CHECK(os_windows BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN os_mac INTEGER NOT NULL DEFAULT 0 CHECK(os_mac BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN os_linux INTEGER NOT NULL DEFAULT 0 CHECK(os_linux BETWEEN 0 AND 16);
ALTER TABLE visit_buckets ADD COLUMN os_other INTEGER NOT NULL DEFAULT 0 CHECK(os_other BETWEEN 0 AND 16);
-- Two optional external links on each post; changing the destination resets its count.
ALTER TABLE posts ADD COLUMN link_1 TEXT NOT NULL DEFAULT '' CHECK(length(link_1)<=2048 AND (link_1='' OR link_1 LIKE 'https://%' OR link_1 LIKE 'http://%'));
ALTER TABLE posts ADD COLUMN link_2 TEXT NOT NULL DEFAULT '' CHECK(length(link_2)<=2048 AND (link_2='' OR link_2 LIKE 'https://%' OR link_2 LIKE 'http://%'));
ALTER TABLE posts ADD COLUMN link_1_hits INTEGER NOT NULL DEFAULT 0 CHECK(link_1_hits BETWEEN 0 AND 2147483647);
ALTER TABLE posts ADD COLUMN link_2_hits INTEGER NOT NULL DEFAULT 0 CHECK(link_2_hits BETWEEN 0 AND 2147483647);
CREATE TABLE post_link_quota(id INTEGER PRIMARY KEY CHECK(id=1),day INTEGER NOT NULL CHECK(day>=0),hits INTEGER NOT NULL CHECK(hits BETWEEN 0 AND 1000));
INSERT INTO post_link_quota VALUES(1,0,0);
CREATE TRIGGER post_link_1_record AFTER UPDATE OF link_1_hits ON posts WHEN NEW.link_1=OLD.link_1 AND NEW.link_1_hits=OLD.link_1_hits+1 BEGIN
 UPDATE post_link_quota SET hits=CASE WHEN day=unixepoch()/86400 THEN hits+1 ELSE 1 END,day=unixepoch()/86400 WHERE id=1;
END;
CREATE TRIGGER post_link_2_record AFTER UPDATE OF link_2_hits ON posts WHEN NEW.link_2=OLD.link_2 AND NEW.link_2_hits=OLD.link_2_hits+1 BEGIN
 UPDATE post_link_quota SET hits=CASE WHEN day=unixepoch()/86400 THEN hits+1 ELSE 1 END,day=unixepoch()/86400 WHERE id=1;
END;
