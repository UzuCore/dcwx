-- Only newly earned automatic rewards can expire. Existing balances and ledger rows are never rewritten.
INSERT INTO settings(key,value) VALUES('point_expiry_days','0');
CREATE TABLE point_expiry_lots (
 id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id),
 expires_at INTEGER NOT NULL CHECK(expires_at>0 AND expires_at%86400=0),
 remaining INTEGER NOT NULL CHECK(typeof(remaining)='integer' AND remaining BETWEEN 0 AND 1000000000),
 UNIQUE(user_id,expires_at)
);
CREATE INDEX point_expiry_due_idx ON point_expiry_lots(expires_at,id);
CREATE TRIGGER point_expiry_role_guard BEFORE UPDATE OF role ON users
 WHEN OLD.role='member' AND NEW.role<>'member' AND EXISTS(SELECT 1 FROM point_expiry_lots WHERE user_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'point_expiry_role'); END;
-- A real expiration must correspond exactly to a currently due lot and chunk.
CREATE TRIGGER point_expiry_debit_guard BEFORE INSERT ON point_ledger WHEN NEW.delta<0 OR substr(NEW.event_key,1,7)='expire:' BEGIN
 SELECT CASE WHEN substr(NEW.event_key,1,7)='expire:' AND NOT EXISTS(
 SELECT 1 FROM point_expiry_lots l WHERE l.user_id=NEW.user_id AND l.remaining>0 AND l.expires_at<=unixepoch()
 AND NEW.event_key='expire:'||l.id||':'||l.remaining AND NEW.delta=-MIN(l.remaining,1000000)
 AND NEW.kind='adjustment' AND NEW.actor_id IS NULL
 ) THEN RAISE(ABORT,'point_expiry_invalid') END;
 SELECT CASE WHEN substr(NEW.event_key,1,7)<>'expire:' AND NEW.delta<0 AND NEW.balance_after<COALESCE(
 (SELECT SUM(remaining) FROM point_expiry_lots WHERE user_id=NEW.user_id AND expires_at<=unixepoch()),0
 ) THEN RAISE(ABORT,'point_insufficient') END;
END;
-- FIFO among live expiring lots, then the implicit permanent balance. Snapshot the ordered source before writing.
CREATE TRIGGER point_expiry_spend AFTER INSERT ON point_ledger WHEN NEW.delta<0 AND substr(NEW.event_key,1,7)<>'expire:' BEGIN
 UPDATE point_expiry_lots SET remaining=remaining-spend.used
 FROM (SELECT id,MIN(remaining,MAX(0,-NEW.delta-COALESCE(SUM(remaining) OVER(ORDER BY expires_at,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0))) AS used
 FROM point_expiry_lots WHERE user_id=NEW.user_id AND expires_at>unixepoch() AND remaining>0) AS spend
 WHERE point_expiry_lots.id=spend.id AND spend.used>0;
 DELETE FROM point_expiry_lots WHERE user_id=NEW.user_id AND remaining=0;
END;
CREATE TRIGGER point_expiry_apply AFTER INSERT ON point_ledger WHEN substr(NEW.event_key,1,7)='expire:' BEGIN
 UPDATE point_expiry_lots SET remaining=remaining+NEW.delta WHERE user_id=NEW.user_id AND NEW.event_key='expire:'||id||':'||remaining;
 DELETE FROM point_expiry_lots WHERE user_id=NEW.user_id AND remaining=0;
END;
-- At most 400 daily lots per member, including any backlog; never discard an unsettled balance.
CREATE TRIGGER point_expiry_credit AFTER INSERT ON point_ledger
 WHEN NEW.delta>0 AND (NEW.kind IN('signup','post','comment') OR substr(NEW.event_key,1,5)='poll:')
 AND (SELECT CAST(value AS INTEGER) FROM settings WHERE key='point_expiry_days') BETWEEN 1 AND 365
 BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM point_expiry_lots WHERE user_id=NEW.user_id AND expires_at=(unixepoch()/86400+1+(SELECT CAST(value AS INTEGER) FROM settings WHERE key='point_expiry_days'))*86400)
 AND (SELECT COUNT(*) FROM point_expiry_lots WHERE user_id=NEW.user_id)>=400 THEN RAISE(ABORT,'point_expiry_limit') END;
 INSERT INTO point_expiry_lots(user_id,expires_at,remaining)
 VALUES(NEW.user_id,(unixepoch()/86400+1+(SELECT CAST(value AS INTEGER) FROM settings WHERE key='point_expiry_days'))*86400,NEW.delta)
 ON CONFLICT(user_id,expires_at) DO UPDATE SET remaining=remaining+excluded.remaining;
END;
