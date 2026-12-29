-- 040: password records synced with a password manager (Bitwarden / Vaultwarden).

-- The collections and folders a connection can see, and the client each one belongs to. Nothing is imported
-- from a source until an admin gives it a client (or the connection itself is scoped to one).
CREATE TABLE password_sources (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                          -- collection | folder
  external_id TEXT NOT NULL,
  organization_id TEXT NULL,                   -- the owning Bitwarden organization, for collections
  name TEXT NOT NULL,
  logins INTEGER NOT NULL DEFAULT 0,           -- logins in it at the last sync
  client_id TEXT NULL REFERENCES companies(id) ON DELETE SET NULL,
  PRIMARY KEY (integration_id, kind, external_id)
);

-- Which password record is a copy of which item. An item shared by two clients has one copy per client.
-- Deleting the connection drops the links and leaves the records as ordinary passwords.
CREATE TABLE password_links (
  password_id TEXT PRIMARY KEY REFERENCES passwords(id) ON DELETE CASCADE,
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  revision TEXT NOT NULL                       -- the item's revisionDate when it was copied
);
CREATE INDEX password_links_item ON password_links(integration_id, item_id);

ALTER TABLE integration_runs ADD COLUMN note TEXT NULL;   -- what a successful run left out, and why
