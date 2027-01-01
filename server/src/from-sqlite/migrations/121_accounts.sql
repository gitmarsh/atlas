-- Accounts: two-factor sign-in, single sign-on, avatar and time zone.
ALTER TABLE users ADD COLUMN totp_secret TEXT NOT NULL DEFAULT '';        -- encrypted; counts only once totp_enabled = 1
ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN totp_last INTEGER NOT NULL DEFAULT 0;        -- time step of the last code used, so none works twice
ALTER TABLE users ADD COLUMN recovery_codes TEXT NOT NULL DEFAULT '[]';   -- JSON array of sha256 hashes; a used one is removed
ALTER TABLE users ADD COLUMN timezone TEXT NOT NULL DEFAULT '';           -- IANA name; empty = the browser's
ALTER TABLE users ADD COLUMN avatar BLOB NULL;
ALTER TABLE users ADD COLUMN avatar_type TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN oidc_subject TEXT NULL;                      -- "<issuer>|<sub>"
CREATE UNIQUE INDEX users_oidc ON users(oidc_subject) WHERE oidc_subject IS NOT NULL;
ALTER TABLE sessions ADD COLUMN via TEXT NOT NULL DEFAULT 'password';     -- 'password' | 'sso'
