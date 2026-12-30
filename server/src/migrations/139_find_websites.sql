-- Domains of clients that Atlas looked at for a website (automation/find-websites.ts). A row whose website is gone stands
-- for one that somebody deleted: it is not added again.
CREATE TABLE website_domains (
  company_id TEXT NOT NULL,
  domain TEXT NOT NULL,
  website_id TEXT NULL,
  tried_at TEXT NOT NULL,
  PRIMARY KEY (company_id, domain)
);
