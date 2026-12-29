-- 030 (slice C): password records and the per-user vault. Secrets are AES-256-GCM encrypted by the
-- server (src/slices/crypto.ts); nothing here ever stores or logs a plain value.

CREATE TABLE passwords (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  name TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  secret TEXT NOT NULL,                        -- "v1:<iv>:<tag>:<ciphertext>" (base64), empty when no value is set
  url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  asset_id TEXT NULL,                         -- the asset this login belongs to (assets.id), if any
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL
);
CREATE INDEX passwords_company ON passwords(company_id);
CREATE INDEX passwords_asset ON passwords(asset_id);

-- Vault entries belong to one user (owner-scoped, never shown to anyone else) and have no company.
CREATE TABLE vault (
  id TEXT PRIMARY KEY,
  company_id TEXT NULL,
  name TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  username TEXT NOT NULL DEFAULT '',
  secret TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL
);
CREATE INDEX vault_user ON vault(user_id);
