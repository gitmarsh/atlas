-- Scripts that come from a connection (NinjaOne). A link without a script was deleted in Atlas and stays, so that it does not come back.
CREATE TABLE script_links (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  script_id TEXT NULL REFERENCES scripts(id) ON DELETE SET NULL,
  synced TEXT NOT NULL DEFAULT '{}',         -- JSON: the values both sides agree on
  details TEXT NOT NULL DEFAULT '{}',        -- JSON: what is shown, not edited
  remote_at TEXT NOT NULL,                   -- when it last changed there
  code_at TEXT NULL,                         -- the remote_at of the code that is here; the API does not give the code itself
  gone INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (integration_id, external_id)
);
CREATE INDEX script_links_script ON script_links(script_id);
