-- Private lookup material derived from the verified original roster.
-- No historical email, provider identifier, password or privilege is stored.
CREATE TABLE legacy_member_recovery_keys (
 source TEXT NOT NULL,
 source_id TEXT NOT NULL,
 email_key TEXT CHECK(email_key IS NULL OR (length(email_key)=64 AND email_key NOT GLOB '*[^0-9a-f]*')),
 google_key TEXT CHECK(google_key IS NULL OR (length(google_key)=64 AND google_key NOT GLOB '*[^0-9a-f]*')),
 state TEXT NOT NULL CHECK(state IN('ready','inactive','unavailable')),
 PRIMARY KEY(source,source_id),
 FOREIGN KEY(source,source_id) REFERENCES legacy_archived_members(source,source_id),
 CHECK((state='ready' AND (email_key IS NOT NULL OR google_key IS NOT NULL)) OR (state<>'ready' AND email_key IS NULL AND google_key IS NULL))
) WITHOUT ROWID;
CREATE UNIQUE INDEX legacy_member_recovery_email ON legacy_member_recovery_keys(email_key,source) WHERE email_key IS NOT NULL;
CREATE UNIQUE INDEX legacy_member_recovery_google ON legacy_member_recovery_keys(google_key,source) WHERE google_key IS NOT NULL;
CREATE TRIGGER legacy_member_recovery_guard BEFORE INSERT ON legacy_member_recovery_keys
 WHEN NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=NEW.source)
 BEGIN SELECT RAISE(ABORT,'legacy_recovery_unreleased'); END;
CREATE INDEX legacy_complete_author_recovery ON legacy_complete_records(source,source_author,kind,target_id);
