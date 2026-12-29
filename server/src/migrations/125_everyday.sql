-- Museum for every record type, assigned runs, examples to follow, settings that apply everywhere.
ALTER TABLE assets ADD COLUMN archived_at TEXT NULL;
ALTER TABLE passwords ADD COLUMN archived_at TEXT NULL;
ALTER TABLE processes ADD COLUMN archived_at TEXT NULL;
ALTER TABLE websites ADD COLUMN archived_at TEXT NULL;
ALTER TABLE networks ADD COLUMN archived_at TEXT NULL;
ALTER TABLE racks ADD COLUMN archived_at TEXT NULL;

ALTER TABLE process_runs ADD COLUMN assignee_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE process_runs ADD COLUMN due TEXT NULL;                       -- date
CREATE INDEX process_runs_assignee ON process_runs(assignee_id);

CREATE TABLE gold_standards (
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (record_type, record_id)
);
