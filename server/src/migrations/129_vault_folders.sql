-- Folders in My Vault, by name, like the ones of passwords and articles.
ALTER TABLE vault ADD COLUMN folder TEXT NOT NULL DEFAULT '';
