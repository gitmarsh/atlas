-- 020: companies, asset layouts, assets (fields, comments). Record tables follow the 001_core convention.

CREATE TABLE companies (
  id TEXT PRIMARY KEY,
  company_id TEXT NULL,                       -- a company belongs to itself (its own id)
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'Client',
  id_number TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  zip TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  fax TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',             -- HTML
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL
);

-- Not a record table: layouts are templates, never flagged or related.
CREATE TABLE asset_layouts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'circle',
  desc TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,    -- sidebar / admin order
  list_columns TEXT NOT NULL DEFAULT '[]',    -- JSON string[] of field labels shown in list tables
  fields TEXT NOT NULL DEFAULT '[]',          -- JSON [{id, label, section, type, wide, expiry}]
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL
);

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  company_id TEXT NULL REFERENCES companies(id) ON DELETE CASCADE,
  layout_id TEXT NOT NULL REFERENCES asset_layouts(id),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL,
  updated_by TEXT NULL
);
CREATE INDEX assets_company_layout ON assets(company_id, layout_id);

-- One row per entry of the asset's `fields` array, in order. Heading rows carry `heading` and no label.
CREATE TABLE asset_fields (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  heading TEXT NULL,
  label TEXT NULL,
  value TEXT NOT NULL DEFAULT '',
  full INTEGER NOT NULL DEFAULT 0,
  href TEXT NULL,
  html TEXT NULL,
  field_id TEXT NULL,                        -- layout field this row fills (null for headings)
  expiry_date TEXT NULL                      -- ISO date when the field is an expiry field and the value parses
);
CREATE INDEX asset_fields_asset ON asset_fields(asset_id, position);
CREATE INDEX asset_fields_expiry ON asset_fields(expiry_date);

CREATE TABLE asset_comments (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  who TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX asset_comments_asset ON asset_comments(asset_id, created_at DESC);
