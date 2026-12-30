-- The relations a backup connection made between its record and the systems it protects. Only these are taken back by a
-- sync. One whose relation is gone was removed by a person, and stays here so that it does not come back.
CREATE TABLE backup_links (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  system_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  relation_id TEXT NOT NULL,
  PRIMARY KEY (integration_id, asset_id, system_id)
);
