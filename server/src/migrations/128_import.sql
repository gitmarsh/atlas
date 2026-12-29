-- Which record of another system became which record here, so that an import can run again without doubling anything.
CREATE TABLE import_links (
  source TEXT NOT NULL,                         -- host of the other system
  kind TEXT NOT NULL,
  external_id TEXT NOT NULL,
  local_id TEXT NOT NULL,
  PRIMARY KEY (source, kind, external_id)
);
CREATE INDEX import_links_local ON import_links (source, kind, local_id);
CREATE TABLE import_runs (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT NULL,
  status TEXT NOT NULL,                         -- running | ok | stopped | error
  counts TEXT NOT NULL DEFAULT '{}',            -- JSON: kind -> how many were added
  notes TEXT NOT NULL DEFAULT '[]',             -- JSON: what was left out, and why
  error TEXT NOT NULL DEFAULT ''
);
