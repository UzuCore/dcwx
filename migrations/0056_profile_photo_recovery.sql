-- Existing member photos remain unchanged; Google and archived icons are additive.
ALTER TABLE profile_photos ADD COLUMN mime TEXT NOT NULL DEFAULT 'image/webp' CHECK(mime IN('image/webp','image/jpeg','image/png'));
ALTER TABLE users ADD COLUMN profile_photo_auto_disabled INTEGER NOT NULL DEFAULT 0 CHECK(profile_photo_auto_disabled IN(0,1));
CREATE TABLE legacy_profile_photos(
 user_id INTEGER PRIMARY KEY REFERENCES legacy_archived_members(user_id),
 data_base64 TEXT NOT NULL CHECK(length(data_base64) BETWEEN 32 AND 43692 AND length(data_base64)%4=0 AND data_base64 NOT GLOB '*[^A-Za-z0-9+/=]*'),
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 24 AND 32768 AND bytes=length(data_base64)/4*3-(CASE WHEN substr(data_base64,-2)='==' THEN 2 WHEN substr(data_base64,-1)='=' THEN 1 ELSE 0 END)),
 icon_base64 TEXT CHECK(icon_base64 IS NULL OR (length(icon_base64) BETWEEN 32 AND 43692 AND length(icon_base64)%4=0 AND icon_base64 NOT GLOB '*[^A-Za-z0-9+/=]*')),
 icon_bytes INTEGER CHECK((icon_base64 IS NULL AND icon_bytes IS NULL) OR (icon_base64 IS NOT NULL AND icon_bytes BETWEEN 24 AND 32768 AND icon_bytes=length(icon_base64)/4*3-(CASE WHEN substr(icon_base64,-2)='==' THEN 2 WHEN substr(icon_base64,-1)='=' THEN 1 ELSE 0 END)))
);
-- Old public member icons are historical attribution, not an active account's photo.
CREATE VIEW public_author_photos AS
 SELECT u.id AS user_id,1 AS kind FROM users u JOIN profile_photos p ON p.user_id=u.id
 WHERE u.active=1 AND u.withdrawn_at IS NULL AND u.profile_public=1
 UNION ALL
 SELECT p.user_id,2 FROM legacy_profile_photos p JOIN legacy_archived_members m ON m.user_id=p.user_id
 JOIN legacy_member_recovery_keys k ON k.source=m.source AND k.source_id=m.source_id
 JOIN legacy_live_releases r ON r.source=m.source JOIN users u ON u.id=p.user_id
 WHERE p.icon_base64 IS NOT NULL AND k.state='ready' AND u.active=0 AND u.withdrawn_at IS NULL
 AND u.password_hash='!legacy-archive-locked'
 AND NOT EXISTS(SELECT 1 FROM legacy_content_claims c WHERE c.source=m.source AND c.source_id=m.source_id);
-- Restore full historical photo only after verified ownership claim, never
-- overwrite existing manual/Google photos or a member's removal preference.
CREATE TRIGGER legacy_photo_claim AFTER INSERT ON legacy_content_claims BEGIN
 INSERT INTO profile_photos(user_id,data_base64,bytes)
 SELECT NEW.user_id,p.data_base64,p.bytes FROM legacy_archived_members m JOIN legacy_profile_photos p ON p.user_id=m.user_id
 JOIN users u ON u.id=NEW.user_id
 WHERE m.source=NEW.source AND m.source_id=NEW.source_id AND u.active=1 AND u.withdrawn_at IS NULL AND u.profile_photo_auto_disabled=0
 AND NOT EXISTS(SELECT 1 FROM profile_photos f WHERE f.user_id=u.id)
 AND (SELECT photo_count FROM profile_photo_quota WHERE id=1)<512 ON CONFLICT(user_id) DO NOTHING;
END;
CREATE TRIGGER legacy_photo_import AFTER INSERT ON legacy_profile_photos BEGIN
 INSERT INTO profile_photos(user_id,data_base64,bytes)
 SELECT c.user_id,NEW.data_base64,NEW.bytes FROM legacy_archived_members m JOIN legacy_content_claims c ON c.source=m.source AND c.source_id=m.source_id
 JOIN users u ON u.id=c.user_id
 WHERE m.user_id=NEW.user_id AND u.active=1 AND u.withdrawn_at IS NULL AND u.profile_photo_auto_disabled=0
 AND NOT EXISTS(SELECT 1 FROM profile_photos f WHERE f.user_id=u.id)
 AND (SELECT photo_count FROM profile_photo_quota WHERE id=1)<512 ON CONFLICT(user_id) DO NOTHING;
END;
