-- 137: documentation in step with a provider (NinjaOne): its articles are articles here, its documents are assets.
-- `base` holds per value what each side had when they last agreed, as [hash here, hash there]: the provider may write
-- the same text differently. `clash` lists the values changed on both sides, `problem` says why a change was refused.
-- A link whose record is gone stands for "deleted in Atlas".
CREATE TABLE doc_links (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                      -- article | document
  external_id TEXT NOT NULL,
  source_id TEXT NOT NULL,                 -- organization there, or "global"
  company_id TEXT,                         -- client of the record when both sides were last compared
  record_type TEXT NOT NULL,               -- article | asset
  record_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  revision TEXT NOT NULL DEFAULT '',
  base TEXT NOT NULL DEFAULT '{}',
  clash TEXT NOT NULL DEFAULT '',
  problem TEXT NOT NULL DEFAULT '',
  pictures TEXT NOT NULL DEFAULT '{}',     -- file here -> address there
  resting INTEGER NOT NULL DEFAULT 0,      -- its fields are not chosen at the moment
  checked_at TEXT NOT NULL,
  PRIMARY KEY (integration_id, kind, external_id)
);
CREATE UNIQUE INDEX doc_links_record ON doc_links(record_type, record_id);

-- The layout made for a template of the provider, and which of its fields is which.
CREATE TABLE doc_layouts (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  template_id TEXT NOT NULL,
  layout_id TEXT NOT NULL REFERENCES asset_layouts(id) ON DELETE CASCADE,
  fields TEXT NOT NULL DEFAULT '{}',       -- field name there -> field id here
  PRIMARY KEY (integration_id, template_id)
);
