-- 138: a password that is also a secret custom field of a provider (NinjaOne), so that scripts there can read it.
CREATE TABLE password_fields (
  id TEXT PRIMARY KEY,
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  password_id TEXT NOT NULL REFERENCES passwords(id) ON DELETE CASCADE,
  entity TEXT NOT NULL,                    -- "organization:10", "location:4" or "node:12"
  source_id TEXT NOT NULL,                 -- the organization it belongs to
  place TEXT NOT NULL,                     -- its name, for people
  field TEXT NOT NULL,
  base TEXT NOT NULL DEFAULT '',           -- fingerprint of the value both sides had last
  clash INTEGER NOT NULL DEFAULT 0,
  problem TEXT NOT NULL DEFAULT '',
  checked_at TEXT NOT NULL,
  UNIQUE (integration_id, entity, field)
);
CREATE INDEX password_fields_password ON password_fields(password_id);

-- The custom fields of a provider as they were last seen: whether scripts may read one, and where it can be set.
CREATE TABLE provider_fields (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  label TEXT NOT NULL,
  scopes TEXT NOT NULL,                    -- JSON: node, organization, location
  script INTEGER NOT NULL,                 -- scripts may read it
  PRIMARY KEY (integration_id, name)
);
