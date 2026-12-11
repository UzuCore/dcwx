-- Synthetic isolated QA data only; simulates a previously verified test member.
UPDATE users SET email_verified_at=unixepoch() WHERE username='qa_service_owner' AND role='member';
UPDATE users SET email_verified_at=NULL WHERE username='qa_service_staff' AND role='member';
