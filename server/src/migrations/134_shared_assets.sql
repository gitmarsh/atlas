-- 134: one asset can be looked after by several connections (a laptop known to NinjaOne and to CIPP). Each keeps to
-- the fields it filled first; `synced` of its link says which.
DROP INDEX asset_links_asset;
CREATE INDEX asset_links_asset ON asset_links(asset_id);
