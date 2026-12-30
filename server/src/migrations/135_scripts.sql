-- 135: scripts. Without a client a script belongs to the library, from which clients get copies of their own.
CREATE TABLE scripts (
  id TEXT PRIMARY KEY,
  company_id TEXT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'powershell',  -- powershell | bash | python | batch | text
  folder TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',                -- line ends are \n; a download gets those of its system
  from_id TEXT NULL,                            -- the script this is a copy of
  from_at TEXT NULL,                            -- how new that one was then
  archived_at TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX scripts_company ON scripts(company_id);

-- What a script was before each save.
CREATE TABLE script_versions (
  id TEXT PRIMARY KEY,
  script_id TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  saved_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX script_versions_script ON script_versions(script_id, saved_at);
