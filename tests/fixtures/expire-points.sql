-- Isolated synthetic test member only. Never run against a production database.
UPDATE point_expiry_lots SET expires_at=expires_at-366*86400 WHERE user_id=(SELECT id FROM users WHERE username='qa_expiry_member');
