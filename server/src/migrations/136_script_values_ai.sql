-- 136: scripts get a category (the folder of before) and parameters whose values come from the documentation; AI assets.
ALTER TABLE scripts RENAME COLUMN folder TO category;
ALTER TABLE scripts ADD COLUMN params TEXT NOT NULL DEFAULT '[]';   -- JSON, see lib/sources.ts: where a value comes from, never a secret

-- What was chosen last time for a client, so that nobody chooses twice. References and plain text, no secrets.
CREATE TABLE fill_choices (
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  company_id TEXT NOT NULL DEFAULT '',          -- '' without a client
  choices TEXT NOT NULL,                        -- JSON {parameter: source}
  PRIMARY KEY (record_type, record_id, company_id)
);

INSERT OR IGNORE INTO lists (id, name, items, created_at, builtin) VALUES
  ('list-script-category', 'Scripts: Category', 0, '2026-12-29T00:00:00.000Z', 1),
  ('list-ai-category', 'AI Library: Category', 0, '2026-12-29T00:00:00.000Z', 1);
INSERT OR IGNORE INTO list_items (id, list_id, name, position) VALUES
  ('list-sc-0', 'list-script-category', 'Reports', 0), ('list-sc-1', 'list-script-category', 'Maintenance', 1), ('list-sc-2', 'list-script-category', 'Security', 2),
  ('list-sc-3', 'list-script-category', 'Users & Groups', 3), ('list-sc-4', 'list-script-category', 'Network', 4), ('list-sc-5', 'list-script-category', 'Deployment', 5),
  ('list-sc-6', 'list-script-category', 'Backup', 6), ('list-sc-7', 'list-script-category', 'Microsoft 365', 7), ('list-sc-8', 'list-script-category', 'Printing', 8),
  ('list-ac-0', 'list-ai-category', 'Service Desk', 0), ('list-ac-1', 'list-ai-category', 'Documentation', 1), ('list-ac-2', 'list-ai-category', 'Security', 2),
  ('list-ac-3', 'list-ai-category', 'Automation', 3), ('list-ac-4', 'list-ai-category', 'Development', 4), ('list-ac-5', 'list-ai-category', 'Sales & Clients', 5);

-- Everything an AI tool is made of. Without a client it belongs to the library.
CREATE TABLE ai_assets (
  id TEXT PRIMARY KEY,
  company_id TEXT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                           -- prompt | skill | plugin | config | model | connection | agent
  name TEXT NOT NULL,
  slug TEXT NOT NULL,                           -- its name in files
  category TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',        -- draft | active | retired
  body TEXT NOT NULL DEFAULT '',                -- the prompt, the instructions, the file, or notes
  data TEXT NOT NULL DEFAULT '{}',              -- JSON, what only this kind has; see ai/kinds.ts
  params TEXT NOT NULL DEFAULT '[]',            -- JSON, the blanks of a prompt
  from_id TEXT NULL,
  from_at TEXT NULL,
  archived_at TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX ai_assets_company ON ai_assets(company_id, kind);
CREATE TABLE ai_versions (
  id TEXT PRIMARY KEY,
  ai_id TEXT NOT NULL REFERENCES ai_assets(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  data TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  saved_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX ai_versions_ai ON ai_versions(ai_id, saved_at);
