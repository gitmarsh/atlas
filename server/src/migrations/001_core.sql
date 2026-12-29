-- 001_core: tables every slice shares. Slices add their own tables in files numbered 010+ (A), 020+ (B), 030+ (C).
-- Convention for every record table (company, asset, password, article, process, website, network, rack, ...):
--   id TEXT PRIMARY KEY, company_id TEXT (NULL for global records), name TEXT NOT NULL,
--   created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by TEXT NULL
-- The generic record-meta code in src/records.ts relies on those columns.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',          -- 'admin' | 'user'
  password_hash TEXT NOT NULL,                 -- set by the identity slice; '!' means "cannot sign in"
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                          -- sha256 of the token sent in the cookie / bearer header
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Written by logActivity() in src/activity.ts for every create / update / delete.
CREATE TABLE activity_log (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,                         -- created | updated | deleted | flagged | signed in | ...
  title TEXT NOT NULL,                          -- record name at the time
  record_type TEXT NULL,                        -- company | asset | password | article | process | website | network | rack | ...
  record_id TEXT NULL,
  company_id TEXT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX activity_created ON activity_log(created_at DESC);
CREATE INDEX activity_company ON activity_log(company_id);

CREATE TABLE flag_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'blue',
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE flags (
  id TEXT PRIMARY KEY,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  flag_type_id TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by TEXT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX flags_record ON flags(record_type, record_id);

CREATE TABLE favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, record_type, record_id)
);

CREATE TABLE recents (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  visits INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, record_type, record_id)
);
CREATE INDEX recents_user ON recents(user_id, updated_at DESC);

-- Two-way links between any two records. Both halves are stored in one row.
CREATE TABLE relations (
  id TEXT PRIMARY KEY,
  a_type TEXT NOT NULL,
  a_id TEXT NOT NULL,
  b_type TEXT NOT NULL,
  b_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (a_type, a_id, b_type, b_id)
);
CREATE INDEX relations_b ON relations(b_type, b_id);
