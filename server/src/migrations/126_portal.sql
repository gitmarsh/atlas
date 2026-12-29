-- Client portal: accounts of role 'portal' belong to one client and reach nothing but /api/portal.
ALTER TABLE users ADD COLUMN portal_company_id TEXT NULL REFERENCES companies(id) ON DELETE CASCADE;
CREATE TABLE portal_records (                   -- passwords and assets shown one by one
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  PRIMARY KEY (record_type, record_id)
);
