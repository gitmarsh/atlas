-- 133: password sync in both directions.

-- What both sides last agreed on, which tells who changed what since. Encrypted JSON of the fields; '' for a link
-- older than this column. `clash`: fields both sides changed (encrypted JSON), until somebody decides. `waiting`:
-- 1 the change has not reached Bitwarden yet, 2 Bitwarden refused it; `problem` says why.
ALTER TABLE password_links ADD COLUMN base TEXT NOT NULL DEFAULT '';
ALTER TABLE password_links ADD COLUMN clash TEXT NOT NULL DEFAULT '';
ALTER TABLE password_links ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0;
ALTER TABLE password_links ADD COLUMN problem TEXT NOT NULL DEFAULT '';

-- Deleted in Atlas, still to be deleted in Bitwarden. Only done when the item has not changed there since.
CREATE TABLE password_deletes (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  name TEXT NOT NULL,
  company_id TEXT NOT NULL,
  PRIMARY KEY (integration_id, item_id)
);

-- Where the passwords of a client go that were made in Atlas, when several collections belong to it.
ALTER TABLE integration_sources ADD COLUMN is_home INTEGER NOT NULL DEFAULT 0;
-- Never sent to a password manager.
ALTER TABLE passwords ADD COLUMN atlas_only INTEGER NOT NULL DEFAULT 0;
