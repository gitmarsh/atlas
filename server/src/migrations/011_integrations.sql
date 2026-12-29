-- 011_integrations: connections to external platforms (the eight core providers live in src/integrations/providers.ts).
-- Credentials are AES-256-GCM encrypted with the same key as passwords (src/slices/crypto.ts).
ALTER TABLE integrations ADD COLUMN provider TEXT NOT NULL DEFAULT '';
ALTER TABLE integrations ADD COLUMN company_id TEXT NULL;            -- NULL: whole workspace; otherwise one client
ALTER TABLE integrations ADD COLUMN status TEXT NOT NULL DEFAULT 'active';  -- active | paused | error
ALTER TABLE integrations ADD COLUMN config TEXT NOT NULL DEFAULT '{}';     -- non-secret options, JSON
ALTER TABLE integrations ADD COLUMN credentials TEXT NOT NULL DEFAULT '';  -- encrypted JSON of auth fields
ALTER TABLE integrations ADD COLUMN schedule TEXT NOT NULL DEFAULT 'hourly'; -- hourly | daily | manual
ALTER TABLE integrations ADD COLUMN last_run_at TEXT NULL;
ALTER TABLE integrations ADD COLUMN last_error TEXT NULL;
UPDATE integrations SET provider = 'ninjaone' WHERE name = 'Ninja';

-- Every sync attempt, so admins can see what was pulled and why it failed.
CREATE TABLE integration_runs (
  id TEXT PRIMARY KEY,
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  finished_at TEXT NULL,
  status TEXT NOT NULL,            -- running | ok | error
  sync TEXT NOT NULL,              -- provider sync key (see providers.ts)
  fetched INTEGER NOT NULL DEFAULT 0,
  upserted INTEGER NOT NULL DEFAULT 0,
  error TEXT NULL
);
CREATE INDEX integration_runs_integration ON integration_runs(integration_id, started_at DESC);

-- Raw objects pulled from a provider, keyed by its own id. Mapping into layouts / companies is a separate step.
CREATE TABLE integration_objects (
  id TEXT PRIMARY KEY,
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,              -- provider object type: organization, device, user, subscription, license, appliance, ...
  external_id TEXT NOT NULL,
  company_id TEXT NULL,           -- the Atlas company this object maps to (set by the mapping step)
  name TEXT NOT NULL,
  data TEXT NOT NULL,             -- the provider's record, JSON, as returned
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  UNIQUE (integration_id, kind, external_id)
);
CREATE INDEX integration_objects_integration ON integration_objects(integration_id, kind);
