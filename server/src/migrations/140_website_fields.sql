-- Websites: what people know about a site (purpose, who looks after it, renewal ...). What Atlas finds out stays in `details`.
ALTER TABLE websites ADD COLUMN info TEXT NOT NULL DEFAULT '{}';
INSERT OR IGNORE INTO lists (id, name, items, created_at, builtin) VALUES ('list-website-purpose', 'Websites: Purpose', 0, '2026-12-30T00:00:00.000Z', 1);
INSERT OR IGNORE INTO list_items (id, list_id, name, position) VALUES
  ('list-website-purpose-0', 'list-website-purpose', 'Main website', 0),
  ('list-website-purpose-1', 'list-website-purpose', 'Online shop', 1),
  ('list-website-purpose-2', 'list-website-purpose', 'Customer portal', 2),
  ('list-website-purpose-3', 'list-website-purpose', 'Web application', 3),
  ('list-website-purpose-4', 'list-website-purpose', 'Landing page', 4),
  ('list-website-purpose-5', 'list-website-purpose', 'Redirect', 5),
  ('list-website-purpose-6', 'list-website-purpose', 'Domain only', 6);
-- There is more to find out now, so the watched ones are looked at again.
UPDATE websites SET details_at = NULL, domain_at = NULL WHERE monitor = 1;
