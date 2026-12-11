-- Isolated local E2E fixture only. Expired rows must be collected without affecting live records.
INSERT INTO messages(sender_id,recipient_id,request_key,subject,body,created_at,expires_at)
SELECT s.id,r.id,'qa-expired-message','expired fixture','expired body',unixepoch()-7776001,unixepoch()-1
FROM users s JOIN users r WHERE s.username='qa_other' AND r.username='qa_points';
INSERT INTO notifications(user_id,comment_id,kind,created_at,expires_at)
SELECT u.id,c.id,'comment',unixepoch()-2592001,unixepoch()-1 FROM users u JOIN comments c
WHERE u.username='qa_points' AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.user_id=u.id AND n.comment_id=c.id)
ORDER BY c.id LIMIT 1;
