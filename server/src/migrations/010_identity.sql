-- 010_identity (slice A): users' login stamp, groups, settings sections, API keys, integrations, admin lists.
-- Sessions, users and activity_log already live in 001_core.sql.

ALTER TABLE users ADD COLUMN last_login_at TEXT NULL;

CREATE TABLE groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL DEFAULT 'allow',          -- 'allow' | 'deny'
  created_at TEXT NOT NULL
);

CREATE TABLE group_members (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);

-- One JSON object per settings page (general, security, design).
CREATE TABLE settings (
  section TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NULL
);

-- Only the sha256 of the key is stored; the key itself is shown once at creation.
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL DEFAULT 'all',           -- 'all' or a companies.id
  ips TEXT NOT NULL DEFAULT '[]',              -- JSON array of allowed origin IPs
  created_by TEXT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT NULL,
  expires_at TEXT NULL
);

-- Connected integrations (name + next scheduled run); no credentials in phase 1.
CREATE TABLE integrations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  next_run TEXT NULL,
  created_at TEXT NOT NULL
);

-- Admin > Lists: a named list with a number of items (items themselves are not stored in phase 1).
CREATE TABLE lists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  items INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
