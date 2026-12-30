-- Relations that come from a connection (NinjaOne), by the two records they tie. `made`: the sync made it, so it may take it away
-- again; 0 when it was there before. A row without a relation was deleted in Atlas and stays, so that it does not come back.
CREATE TABLE relation_links (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  pair TEXT NOT NULL,                        -- "article:<id>|asset:<id>", in alphabetical order
  relation_id TEXT NULL REFERENCES relations(id) ON DELETE SET NULL,
  made INTEGER NOT NULL,
  PRIMARY KEY (integration_id, pair)
);
CREATE INDEX relation_links_relation ON relation_links(relation_id);
