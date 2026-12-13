-- Keep the historical 0054 migration intact. Enforce the new 24-hour deadline
-- inside the same transaction as publication, even when expiry races the POST.
CREATE TRIGGER compose_upload_expiry BEFORE UPDATE OF state ON compose_uploads
WHEN NEW.state='moving' AND OLD.updated_at<=unixepoch()-86400
BEGIN
 SELECT RAISE(ABORT,'compose_upload_invalid');
END;
