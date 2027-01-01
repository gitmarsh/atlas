-- Outgoing mail, invitations and password resets, alerts and workflows, website monitoring, secure notes.
CREATE TABLE mail_queue (
  id TEXT PRIMARY KEY,
  recipients TEXT NOT NULL,                     -- JSON array
  subject TEXT NOT NULL,
  body TEXT NOT NULL,                           -- encrypted JSON {text, action}: it can hold a reset link
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at TEXT NULL,                            -- NULL: given up
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE user_tokens (
  hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                           -- 'invite' | 'reset'
  expires_at TEXT NOT NULL
);

-- An alert tells somebody; a workflow does something. Both wait for the same kinds of events.
CREATE TABLE rules (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                           -- 'alert' | 'workflow'
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  trigger TEXT NOT NULL,                        -- JSON, see automation/rules.ts
  actions TEXT NOT NULL,                        -- JSON array
  created_at TEXT NOT NULL,
  created_by TEXT NULL
);
CREATE TABLE rule_runs (
  id INTEGER PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  title TEXT NOT NULL,
  error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX rule_runs_rule ON rule_runs(rule_id, id);
-- Where the rules read on in the activity log.
INSERT INTO settings (section, value, updated_at) SELECT 'automation', json_object('cursor', COALESCE(MAX(rowid), 0)), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM activity_log;
CREATE TABLE rule_seen (                        -- what a rule already spoke about, e.g. a date that comes closer
  rule_id TEXT NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  PRIMARY KEY (rule_id, key)
);

ALTER TABLE websites ADD COLUMN monitor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE websites ADD COLUMN state TEXT NOT NULL DEFAULT '';          -- '' | 'up' | 'down'
ALTER TABLE websites ADD COLUMN fails INTEGER NOT NULL DEFAULT 0;
ALTER TABLE websites ADD COLUMN details TEXT NOT NULL DEFAULT '{}';      -- JSON: http, tls, dns, mail
ALTER TABLE websites ADD COLUMN details_at TEXT NULL;
ALTER TABLE websites ADD COLUMN domain_at TEXT NULL;
CREATE TABLE website_checks (
  website_id TEXT NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  ok INTEGER NOT NULL,
  ms INTEGER NOT NULL
);
CREATE INDEX website_checks_site ON website_checks(website_id, at);

CREATE TABLE secure_notes (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,                           -- encrypted; emptied once it cannot be read any more
  once INTEGER NOT NULL,
  opened_at TEXT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
