-- 031 (slice C): knowledge-base articles and processes (checklists) with their runs.

CREATE TABLE articles (
  id TEXT PRIMARY KEY,
  company_id TEXT NULL,                         -- NULL: a global / Central KB article
  name TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '',
  html TEXT NOT NULL DEFAULT '',                -- rich text, stored as sent
  public INTEGER NOT NULL DEFAULT 0,            -- "public" is a reserved-ish word in some engines; quoted below
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL
);
CREATE INDEX articles_company ON articles(company_id, archived);

-- A process is a checklist template: tasks is JSON [{name, desc, subs: string[]}].
CREATE TABLE processes (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  tasks TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL
);
CREATE INDEX processes_company ON processes(company_id);

-- One execution of a process. done is JSON {"<taskIndex>.<subIndex>": true}.
CREATE TABLE process_runs (
  id TEXT PRIMARY KEY,
  process_id TEXT NOT NULL REFERENCES processes(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  started_by TEXT NOT NULL,
  done TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX process_runs_process ON process_runs(process_id, started_at DESC);
