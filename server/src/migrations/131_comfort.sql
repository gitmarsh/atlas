-- Assets are sorted into groups in the sidebar, and one record of a layout has a name of its own ("Firewall", not "Firewalls").
ALTER TABLE asset_layouts ADD COLUMN category TEXT NOT NULL DEFAULT '';
ALTER TABLE asset_layouts ADD COLUMN singular TEXT NOT NULL DEFAULT '';
UPDATE asset_layouts SET category = 'Devices' WHERE id IN ('computer-assets', 'mobile-devices', 'virtual-machines', 'hyper-visor', 'nas', 'printing', 'special-role-devices', 'ups-pdu', 'voip-phones');
UPDATE asset_layouts SET category = 'Network' WHERE id IN ('firewalls', 'switches', 'wireless', 'lan', 'isp-wan-circuits', 'cellular-backup', 'network-devices');
UPDATE asset_layouts SET category = 'Services' WHERE id IN ('active-directory-identity', 'applications', 'backup', 'cloud-accounts', 'databases', 'email', 'file-sharing', 'licenses', 'phone-systems-voip', 'api-secrets');
UPDATE asset_layouts SET category = 'Security' WHERE id IN ('security', 'security-cameras', 'door-access-systems');
UPDATE asset_layouts SET category = 'Business' WHERE id IN ('people', 'locations', 'vendors', 'contracts-slas', 'insurance-policies', 'requests-for-change');

-- Theme, columns, dashboard: they follow the person, not the browser.
ALTER TABLE users ADD COLUMN prefs TEXT NOT NULL DEFAULT '{}';

-- The last values of a password, encrypted like the current one, for when a change turns out to be wrong.
CREATE TABLE password_history (
  id TEXT PRIMARY KEY,
  password_id TEXT NOT NULL REFERENCES passwords(id) ON DELETE CASCADE,
  secret TEXT NOT NULL,
  until TEXT NOT NULL,                          -- when it was replaced
  changed_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX password_history_password ON password_history(password_id, until DESC);
