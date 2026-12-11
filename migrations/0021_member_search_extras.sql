-- Optional, bounded features. Defaults preserve all existing behaviour.
INSERT INTO settings(key,value) VALUES ('popular_search_enabled','0'),('registration_policy_id','0');
CREATE TABLE search_terms (
 id INTEGER PRIMARY KEY AUTOINCREMENT, term TEXT NOT NULL UNIQUE CHECK(length(term) BETWEEN 2 AND 40),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN(0,1))
);
CREATE TRIGGER search_term_limit BEFORE INSERT ON search_terms WHEN (SELECT COUNT(*) FROM search_terms)>=100 BEGIN
 SELECT RAISE(ABORT,'search_term_limit');
END;
CREATE TRIGGER search_term_identity BEFORE UPDATE OF term ON search_terms WHEN NEW.term<>OLD.term BEGIN
 SELECT RAISE(ABORT,'search_term_identity');
END;
CREATE TABLE search_term_hits (
 term_id INTEGER NOT NULL REFERENCES search_terms(id) ON DELETE CASCADE,
 day INTEGER NOT NULL CHECK(day>=0), slot INTEGER NOT NULL CHECK(slot BETWEEN 0 AND 29 AND slot=day%30),
 hits INTEGER NOT NULL CHECK(hits BETWEEN 1 AND 1000),
 PRIMARY KEY(term_id,slot)
) WITHOUT ROWID;
CREATE INDEX search_term_day_idx ON search_term_hits(day,term_id);
CREATE TABLE search_daily_quota(id INTEGER PRIMARY KEY CHECK(id=1),day INTEGER NOT NULL,hits INTEGER NOT NULL CHECK(hits BETWEEN 0 AND 1000));
INSERT INTO search_daily_quota VALUES(1,0,0);
CREATE TRIGGER search_term_count_insert AFTER INSERT ON search_term_hits BEGIN
 UPDATE search_daily_quota SET day=NEW.day,hits=CASE WHEN day=NEW.day THEN hits+1 ELSE 1 END WHERE id=1;
END;
CREATE TRIGGER search_term_count_update AFTER UPDATE OF hits ON search_term_hits BEGIN
 UPDATE search_daily_quota SET day=NEW.day,hits=CASE WHEN day=NEW.day THEN hits+1 ELSE 1 END WHERE id=1;
END;
CREATE TABLE registration_policies (
 id INTEGER PRIMARY KEY AUTOINCREMENT, notice TEXT NOT NULL CHECK(length(notice)<=4000),
 agreement_required INTEGER NOT NULL CHECK(agreement_required IN(0,1)),
 profile_choice INTEGER NOT NULL CHECK(profile_choice IN(0,1)),
 created_by INTEGER NOT NULL REFERENCES users(id),created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 CHECK(agreement_required=0 OR length(trim(notice))>0)
);
CREATE TRIGGER registration_policy_guard BEFORE INSERT ON registration_policies BEGIN
 SELECT CASE WHEN (SELECT COUNT(*) FROM registration_policies)>=100 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.created_by AND role='admin' AND active=1) THEN RAISE(ABORT,'registration_policy_invalid') END;
END;
CREATE TRIGGER registration_policy_immutable BEFORE UPDATE ON registration_policies BEGIN SELECT RAISE(ABORT,'registration_policy_immutable'); END;
CREATE TRIGGER registration_policy_no_delete BEFORE DELETE ON registration_policies BEGIN SELECT RAISE(ABORT,'registration_policy_immutable'); END;
ALTER TABLE users ADD COLUMN signup_policy_id INTEGER REFERENCES registration_policies(id);
ALTER TABLE users ADD COLUMN signup_agreed_at INTEGER;
CREATE TRIGGER signup_policy_guard BEFORE INSERT ON users WHEN NEW.signup_policy_id IS NOT NULL OR NEW.signup_agreed_at IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.role<>'member' OR NOT EXISTS(SELECT 1 FROM registration_policies p JOIN settings s ON s.key='registration_policy_id' AND s.value=CAST(p.id AS TEXT) WHERE p.id=NEW.signup_policy_id AND ((p.agreement_required=1 AND NEW.signup_agreed_at IS NOT NULL) OR (p.agreement_required=0 AND NEW.signup_agreed_at IS NULL)) AND (p.profile_choice=1 OR NEW.profile_public=0)) THEN RAISE(ABORT,'signup_policy_changed') END;
END;
CREATE TRIGGER signup_policy_immutable BEFORE UPDATE OF signup_policy_id,signup_agreed_at ON users WHEN NEW.signup_policy_id IS NOT OLD.signup_policy_id OR NEW.signup_agreed_at IS NOT OLD.signup_agreed_at BEGIN SELECT RAISE(ABORT,'signup_policy_immutable'); END;
-- A separate small image table avoids reading binary values in ordinary account queries.
CREATE TABLE profile_photos (
 user_id INTEGER PRIMARY KEY REFERENCES users(id), data_base64 TEXT NOT NULL CHECK(length(data_base64) BETWEEN 32 AND 43692 AND length(data_base64)%4=0 AND data_base64 NOT GLOB '*[^A-Za-z0-9+/=]*'),
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 24 AND 32768 AND bytes=length(data_base64)/4*3-(CASE WHEN substr(data_base64,-2)='==' THEN 2 WHEN substr(data_base64,-1)='=' THEN 1 ELSE 0 END)), updated_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE profile_photo_quota(id INTEGER PRIMARY KEY CHECK(id=1),photo_count INTEGER NOT NULL CHECK(photo_count BETWEEN 0 AND 512));
INSERT INTO profile_photo_quota VALUES(1,0);
CREATE TRIGGER profile_photo_guard BEFORE INSERT ON profile_photos BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND withdrawn_at IS NULL) OR (NOT EXISTS(SELECT 1 FROM profile_photos WHERE user_id=NEW.user_id) AND (SELECT photo_count FROM profile_photo_quota WHERE id=1)>=512) THEN RAISE(ABORT,'profile_photo_denied') END;
END;
CREATE TRIGGER profile_photo_update_guard BEFORE UPDATE ON profile_photos BEGIN
 SELECT CASE WHEN NEW.user_id<>OLD.user_id OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND withdrawn_at IS NULL) THEN RAISE(ABORT,'profile_photo_denied') END;
END;
CREATE TRIGGER profile_photo_added AFTER INSERT ON profile_photos BEGIN UPDATE profile_photo_quota SET photo_count=photo_count+1 WHERE id=1; END;
CREATE TRIGGER profile_photo_removed AFTER DELETE ON profile_photos BEGIN UPDATE profile_photo_quota SET photo_count=photo_count-1 WHERE id=1; END;
