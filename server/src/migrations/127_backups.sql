-- Scheduled backups to an S3 bucket.
CREATE TABLE backups (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT NULL,
  status TEXT NOT NULL,                         -- running | ok | error
  object TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL DEFAULT 0,
  files INTEGER NOT NULL DEFAULT 0,             -- uploaded files copied this time
  error TEXT NOT NULL DEFAULT ''
);
CREATE TABLE backup_files (                     -- files that already lie in the bucket named by `target`
  target TEXT NOT NULL,
  file_id TEXT NOT NULL,
  PRIMARY KEY (target, file_id)
);
