-- Additive, opt-in registration policy. Existing accounts and social
-- sign-in are untouched. A pending challenge is not a member account.
CREATE TABLE signup_email_challenges (
 browser_hash TEXT PRIMARY KEY CHECK(length(browser_hash)=64),
 email TEXT NOT NULL COLLATE NOCASE CHECK(length(email) BETWEEN 3 AND 254),
 nonce TEXT NOT NULL CHECK(length(nonce)=64),
 code_hash TEXT NOT NULL CHECK(length(code_hash)=64),
 issued_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>=issued_at),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 sent INTEGER NOT NULL DEFAULT 0 CHECK(sent IN(0,1)),
 verified_at INTEGER CHECK(verified_at IS NULL OR (sent=1 AND verified_at>=issued_at AND verified_at<expires_at))
);
CREATE INDEX signup_email_expiry ON signup_email_challenges(expires_at,browser_hash);
CREATE INDEX signup_email_address ON signup_email_challenges(email);
CREATE TRIGGER signup_email_consumed AFTER INSERT ON users BEGIN
 DELETE FROM signup_email_challenges WHERE email=NEW.email;
END;
