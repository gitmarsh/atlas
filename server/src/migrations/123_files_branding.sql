-- Files on records, photos in folders, public article links, more about clients, own branding.
CREATE TABLE files (
  id TEXT PRIMARY KEY,                          -- also the name of the file on disk
  kind TEXT NOT NULL,                           -- 'file' (attached to a record) | 'photo' (of a client) | 'inline' (inside a text)
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  folder_id TEXT NULL REFERENCES photo_folders(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,                           -- decided from the bytes, not from what the browser said
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NULL
);
CREATE INDEX files_record ON files(record_type, record_id, kind);
CREATE TABLE photo_folders (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX photo_folders_company ON photo_folders(company_id);

ALTER TABLE articles ADD COLUMN share_token TEXT NULL;
CREATE UNIQUE INDEX articles_share ON articles(share_token) WHERE share_token IS NOT NULL;

ALTER TABLE companies ADD COLUMN nickname TEXT NOT NULL DEFAULT '';
ALTER TABLE companies ADD COLUMN parent_id TEXT NULL REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE companies ADD COLUMN address2 TEXT NOT NULL DEFAULT '';
ALTER TABLE companies ADD COLUMN country TEXT NOT NULL DEFAULT '';
ALTER TABLE companies ADD COLUMN portal_notes TEXT NOT NULL DEFAULT '';   -- HTML shown to the client in the portal
ALTER TABLE companies ADD COLUMN logo TEXT NULL;                          -- files.id

CREATE TABLE branding (
  key TEXT PRIMARY KEY,                         -- header | signin | favicon | css
  type TEXT NOT NULL,
  data BLOB NOT NULL,
  updated_at TEXT NOT NULL
);

-- Long texts get the formatting editor. Plain text in them stays plain until somebody edits it.
UPDATE asset_layouts SET fields = replace(fields, '"type":"textarea"', '"type":"rich"');
