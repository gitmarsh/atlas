-- 100: password folders, the leaked-password check, and process templates.
ALTER TABLE passwords ADD COLUMN folder TEXT NOT NULL DEFAULT '';
ALTER TABLE passwords ADD COLUMN pwned_count INTEGER NULL;               -- times seen in known leaks; NULL: not checked
ALTER TABLE passwords ADD COLUMN pwned_checked_at TEXT NULL;
-- Whoever changes a password, the old verdict no longer applies.
CREATE TRIGGER passwords_secret_changed AFTER UPDATE OF secret ON passwords WHEN OLD.secret <> NEW.secret
BEGIN UPDATE passwords SET pwned_count = NULL, pwned_checked_at = NULL WHERE id = NEW.id; END;

CREATE TABLE process_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  tasks TEXT NOT NULL DEFAULT '[]',            -- as in processes.tasks
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL
);
