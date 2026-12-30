-- 150: earlier versions of articles, and a number that grows with every change of the text, so that two people
-- who edit the same article do not overwrite each other.
ALTER TABLE articles ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
ALTER TABLE articles ADD COLUMN text_at TEXT NOT NULL DEFAULT '';   -- when title or text last changed; '' = see updated_at
ALTER TABLE articles ADD COLUMN text_by TEXT NOT NULL DEFAULT '';
ALTER TABLE articles ADD COLUMN run_at TEXT NOT NULL DEFAULT '';    -- when the current sitting of automatic saves began

-- What an article was before a change. Automatic saves of one sitting make one version, not hundreds.
CREATE TABLE article_versions (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  html TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  saved_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX article_versions_article ON article_versions(article_id, saved_at);
