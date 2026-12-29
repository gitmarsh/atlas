-- 090: one-time codes, password age, and links that share or request a login with someone outside Atlas.
ALTER TABLE passwords ADD COLUMN otp TEXT NOT NULL DEFAULT '';            -- encrypted Base32 secret or otpauth:// address
ALTER TABLE passwords ADD COLUMN password_changed_at TEXT NULL;           -- NULL: unknown (older than this column)

-- The link carries a random token in its #fragment, which browsers never send to a server or a proxy log; only its
-- hash is stored. `fields` is what a share shows, or what a request asks for.
CREATE TABLE password_shares (
  id TEXT PRIMARY KEY,
  password_id TEXT NOT NULL REFERENCES passwords(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                          -- share | request
  token_hash TEXT NOT NULL UNIQUE,
  fields TEXT NOT NULL,                        -- JSON string[]
  message TEXT NOT NULL DEFAULT '',
  once INTEGER NOT NULL DEFAULT 1,             -- stops working after the first use
  uses INTEGER NOT NULL DEFAULT 0,
  submission TEXT NOT NULL DEFAULT '',         -- encrypted JSON: what the other side sent for a request
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX password_shares_password ON password_shares(password_id);
