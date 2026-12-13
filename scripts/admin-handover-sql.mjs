// Offline maintenance only. No HTTP route. One INSERT trigger is the atomic
// operation: promotion, exact existing Google binding, old login retirement.
export function handoverSql(x){
 const q=v=>"'"+String(v).replaceAll("'","''")+"'";
 if(!Number.isSafeInteger(x.old_id)||!Number.isSafeInteger(x.new_id)||x.old_id<=0||x.new_id<=0||x.old_id===x.new_id||!/^[-_a-zA-Z0-9]{3,24}$/.test(x.new_username)||!x.nickname||x.nickname.length>40||![0,1].includes(x.public_profile)||!Number.isSafeInteger(x.linked_at)||![x.subject_hash,x.client_hash,x.admin_email_hash].every(v=>/^[a-f0-9]{64}$/.test(v))||typeof x.config_revision!=='string'||!x.config_revision)throw Error('Invalid handover inputs');
 return `CREATE TABLE cb_admin_handover_once(old_id INTEGER,new_id INTEGER,old_username TEXT,expected_username TEXT,email TEXT,new_username TEXT,nickname TEXT,public_profile INTEGER,source TEXT,source_id TEXT,subject_hash TEXT,client_hash TEXT,admin_email_hash TEXT,linked_at INTEGER,config_revision TEXT);
CREATE TRIGGER cb_admin_handover_execute AFTER INSERT ON cb_admin_handover_once BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users a JOIN users u ON u.id=NEW.new_id JOIN social_accounts s ON s.user_id=u.id JOIN legacy_content_claims c ON c.user_id=u.id JOIN legacy_archived_members m ON m.source=c.source AND m.source_id=c.source_id
 WHERE a.id=NEW.old_id AND a.username=NEW.old_username AND a.active=1 AND a.role='admin' AND a.withdrawn_at IS NULL
 AND u.username=NEW.expected_username AND u.email=NEW.email AND u.role='member' AND u.active=1 AND u.withdrawn_at IS NULL AND u.email_verified_at IS NOT NULL
 AND c.source=NEW.source AND c.source_id=NEW.source_id AND json_extract(m.profile_json,'$.source_display_name')=NEW.nickname
 AND s.subject_hash=NEW.subject_hash AND s.client_hash=NEW.client_hash AND s.admin_email_hash IS NULL AND s.created_at=NEW.linked_at
 AND EXISTS(SELECT 1 FROM profile_photos WHERE user_id=u.id)
 AND NOT EXISTS(SELECT 1 FROM users WHERE username=NEW.new_username AND id<>u.id)
 AND NOT EXISTS(SELECT 1 FROM point_expiry_lots WHERE user_id=u.id)
 AND (SELECT value FROM settings WHERE key='oauth_config_google')=NEW.config_revision
 AND (SELECT COUNT(*) FROM users WHERE role='admin' AND active=1 AND withdrawn_at IS NULL)=1
 ) THEN RAISE(ABORT,'handover_precondition_changed') END;
 UPDATE users SET username=NEW.new_username,display_name=NEW.nickname,profile_public=NEW.public_profile,role='admin',level=10 WHERE id=NEW.new_id;
 INSERT INTO social_accounts(user_id,subject_hash,client_hash,created_at,admin_email_hash) VALUES(NEW.new_id,NEW.subject_hash,NEW.client_hash,NEW.linked_at,NEW.admin_email_hash);
 UPDATE users SET role='member',level=1 WHERE id=NEW.old_id;
 UPDATE users SET username='retired_admin_'||id,password_hash='!retired-admin',active=0,withdrawn_at=unixepoch(),recovery_blocked=1,profile_public=0,receive_messages=0,receive_notifications=0 WHERE id=NEW.old_id;
 DELETE FROM sessions WHERE user_id IN(NEW.old_id,NEW.new_id);
 DELETE FROM social_pending WHERE user_id IN(NEW.old_id,NEW.new_id);
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.new_id,'admin.handover',CAST(NEW.old_id AS TEXT));
 SELECT CASE WHEN (SELECT COUNT(*) FROM users WHERE role='admin' AND active=1 AND withdrawn_at IS NULL)<>1 OR NOT EXISTS(SELECT 1 FROM users u JOIN social_accounts s ON s.user_id=u.id WHERE u.id=NEW.new_id AND u.role='admin' AND u.active=1 AND s.subject_hash=NEW.subject_hash AND s.client_hash=NEW.client_hash AND s.admin_email_hash=NEW.admin_email_hash) OR EXISTS(SELECT 1 FROM users WHERE id=NEW.old_id AND (active<>0 OR role<>'member' OR withdrawn_at IS NULL OR recovery_blocked<>1)) THEN RAISE(ABORT,'handover_postcondition_failed') END;
END;
INSERT INTO cb_admin_handover_once VALUES(${x.old_id},${x.new_id},${q(x.old_username)},${q(x.expected_username)},${q(x.email)},${q(x.new_username)},${q(x.nickname)},${x.public_profile},${q(x.source)},${q(x.source_id)},${q(x.subject_hash)},${q(x.client_hash)},${q(x.admin_email_hash)},${x.linked_at},${q(x.config_revision)});
DROP TABLE cb_admin_handover_once;`;
}
