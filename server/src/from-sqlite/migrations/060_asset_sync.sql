-- 060: assets synced from a provider (NinjaOne first). The mapping table made for Bitwarden collections now
-- serves every provider that has something a client maps to.
ALTER TABLE password_sources RENAME TO integration_sources;           -- kind: collection | folder | organization
ALTER TABLE integration_sources RENAME COLUMN logins TO items;        -- logins or devices in it at the last sync

-- Which asset is which provider device. `synced` holds the last value the provider gave per field label, which is
-- how a value typed in Atlas is told apart from a synced one. asset_id is NULL once the asset was deleted in Atlas,
-- so that the next sync does not bring it back.
CREATE TABLE asset_links (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  asset_id TEXT NULL REFERENCES assets(id) ON DELETE SET NULL,
  synced TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (integration_id, external_id)
);
CREATE UNIQUE INDEX asset_links_asset ON asset_links(asset_id);

-- Fields a connection has added to a layout. One an admin removes afterwards stays removed.
CREATE TABLE asset_sync_fields (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  layout_id TEXT NOT NULL REFERENCES asset_layouts(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  PRIMARY KEY (integration_id, layout_id, label)
);
