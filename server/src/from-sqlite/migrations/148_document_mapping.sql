-- 148: where the documents of a provider go. Until now every template got a layout of its own; now its documents stand
-- with the records of the same kind, on the machine they describe, or where a person wants them.
ALTER TABLE doc_links ADD COLUMN template_id TEXT NOT NULL DEFAULT '';
-- 1: the record was there by itself, and only the fields of the document are copies.
ALTER TABLE doc_links ADD COLUMN guest INTEGER NOT NULL DEFAULT 0;
UPDATE doc_links SET template_id = COALESCE((SELECT d.template_id FROM assets a JOIN doc_layouts d ON d.layout_id = a.layout_id AND d.integration_id = doc_links.integration_id WHERE a.id = doc_links.record_id AND d.template_id GLOB '[0-9]*'), '') WHERE kind = 'document';
-- A machine can have a document and custom fields.
DROP INDEX doc_links_record;
CREATE UNIQUE INDEX doc_links_record ON doc_links(record_type, record_id, kind);

ALTER TABLE doc_layouts ADD COLUMN own INTEGER NOT NULL DEFAULT 1;     -- the layout was made for this template
ALTER TABLE doc_layouts ADD COLUMN device INTEGER NOT NULL DEFAULT 0;  -- onto the machine with the same name, if there is one
ALTER TABLE doc_layouts ADD COLUMN chosen TEXT NOT NULL DEFAULT '';    -- '' before 148, 'auto', or a mark of what a person chose
ALTER TABLE doc_layouts ADD COLUMN made TEXT NOT NULL DEFAULT '[]';    -- fields added for it, which go when it does
ALTER TABLE doc_layouts ADD COLUMN plain TEXT NOT NULL DEFAULT '[]';   -- values without formatting that stand in a formatted field
UPDATE doc_layouts SET own = 0, chosen = 'auto' WHERE template_id LIKE 'node:%';

-- What a person decided. `fields`: field name there -> field id here, "new" or "no".
CREATE TABLE doc_mappings (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  template_id TEXT NOT NULL,
  layout_id TEXT NULL,                     -- NULL: a layout of its own
  device INTEGER NOT NULL DEFAULT 0,
  fields TEXT NOT NULL DEFAULT '{}',
  secret TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (integration_id, template_id)
);
