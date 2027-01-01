-- Lists get their items (they were only counted so far), layouts get back the drop-down fields that use them; labels;
-- IPAM: subnets become networks of their own with a parent, addresses, VLAN zones, status and role; more about racks.

ALTER TABLE lists ADD COLUMN builtin INTEGER NOT NULL DEFAULT 0;   -- used by Atlas itself: can be edited, not deleted
CREATE TABLE list_items (
  id TEXT PRIMARY KEY,
  list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX list_items_list ON list_items(list_id, position);
INSERT OR IGNORE INTO lists (id, name, items, created_at, builtin) VALUES
  ('list-0', 'Access System Types', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-1', 'Application Categories', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-2', 'Application Importance', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-3', 'Backup Local Retention Policy', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-4', 'Backup Offsite Provider', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-5', 'Backup Offsite Replication', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-6', 'Backup Technology', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-7', 'Backup Types', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-8', 'Backup Window', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-9', 'Cellular Carriers', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-10', 'Change Impact to Business', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-11', 'Change Priority', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-12', 'Change Risk to Business', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-13', 'Change Status', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-14', 'Computer Brands', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-15', 'Contract Types', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-16', 'Database Engines', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-17', 'Email Anti-Spam Solution', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-18', 'Email Host', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-19', 'File Sharing Types', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-20', 'Hypervisors', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-21', 'Insurance Policy Types', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-22', 'Mobile Device Types', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-23', 'NAS Manufacturers', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-24', 'PBX / Phone System Types', 0, '2026-05-30T00:00:00.000Z', 0),
  ('list-ipam-status', 'IPAM: Status', 0, '2026-05-30T00:00:00.000Z', 1),
  ('list-ipam-role', 'IPAM: Role', 0, '2026-05-30T00:00:00.000Z', 1),
  ('list-rack-role', 'Racks: Role', 0, '2026-05-30T00:00:00.000Z', 1);
INSERT INTO list_items (id, list_id, name, position) VALUES
  ('list-0-0', 'list-0', 'Key Card', 0),
  ('list-0-1', 'list-0', 'Key Fob', 1),
  ('list-0-2', 'list-0', 'Keypad', 2),
  ('list-0-3', 'list-0', 'Biometric', 3),
  ('list-0-4', 'list-0', 'Mobile Credential', 4),
  ('list-0-5', 'list-0', 'Intercom', 5),
  ('list-0-6', 'list-0', 'Mechanical Key', 6),
  ('list-1-0', 'list-1', 'Line of Business', 0),
  ('list-1-1', 'list-1', 'Productivity', 1),
  ('list-1-2', 'list-1', 'Accounting & Finance', 2),
  ('list-1-3', 'list-1', 'Communication', 3),
  ('list-1-4', 'list-1', 'Security', 4),
  ('list-1-5', 'list-1', 'Utility', 5),
  ('list-1-6', 'list-1', 'Other', 6),
  ('list-2-0', 'list-2', 'Critical', 0),
  ('list-2-1', 'list-2', 'High', 1),
  ('list-2-2', 'list-2', 'Medium', 2),
  ('list-2-3', 'list-2', 'Low', 3),
  ('list-3-0', 'list-3', '7 days', 0),
  ('list-3-1', 'list-3', '14 days', 1),
  ('list-3-2', 'list-3', '30 days', 2),
  ('list-3-3', 'list-3', '90 days', 3),
  ('list-3-4', 'list-3', '1 year', 4),
  ('list-4-0', 'list-4', 'Datto Cloud', 0),
  ('list-4-1', 'list-4', 'Slide Cloud', 1),
  ('list-4-2', 'list-4', 'Microsoft Azure', 2),
  ('list-4-3', 'list-4', 'Amazon S3', 3),
  ('list-4-4', 'list-4', 'Wasabi', 4),
  ('list-5-0', 'list-5', 'Continuous', 0),
  ('list-5-1', 'list-5', 'Daily', 1),
  ('list-5-2', 'list-5', 'Weekly', 2),
  ('list-5-3', 'list-5', 'None', 3),
  ('list-6-0', 'list-6', 'Datto BCDR', 0),
  ('list-6-1', 'list-6', 'Slide BCDR', 1),
  ('list-6-2', 'list-6', 'Veeam', 2),
  ('list-6-3', 'list-6', 'Synology Active Backup', 3),
  ('list-7-0', 'list-7', 'Image', 0),
  ('list-7-1', 'list-7', 'File and Folder', 1),
  ('list-7-2', 'list-7', 'Database', 2),
  ('list-7-3', 'list-7', 'Virtual Machine', 3),
  ('list-7-4', 'list-7', 'Microsoft 365', 4),
  ('list-7-5', 'list-7', 'Google Workspace', 5),
  ('list-7-6', 'list-7', 'Bare Metal', 6),
  ('list-8-0', 'list-8', 'Hourly', 0),
  ('list-8-1', 'list-8', 'Nightly', 1),
  ('list-8-2', 'list-8', 'Business Hours', 2),
  ('list-8-3', 'list-8', 'Weekend', 3),
  ('list-9-0', 'list-9', 'AT&T', 0),
  ('list-9-1', 'list-9', 'Verizon', 1),
  ('list-9-2', 'list-9', 'T-Mobile', 2),
  ('list-9-3', 'list-9', 'FirstNet', 3),
  ('list-9-4', 'list-9', 'US Cellular', 4),
  ('list-9-5', 'list-9', 'Google Fi', 5),
  ('list-9-6', 'list-9', 'Other', 6),
  ('list-10-0', 'list-10', 'High', 0),
  ('list-10-1', 'list-10', 'Medium', 1),
  ('list-10-2', 'list-10', 'Low', 2),
  ('list-11-0', 'list-11', 'Emergency', 0),
  ('list-11-1', 'list-11', 'High', 1),
  ('list-11-2', 'list-11', 'Normal', 2),
  ('list-11-3', 'list-11', 'Low', 3),
  ('list-12-0', 'list-12', 'High', 0),
  ('list-12-1', 'list-12', 'Medium', 1),
  ('list-12-2', 'list-12', 'Low', 2),
  ('list-13-0', 'list-13', 'Draft', 0),
  ('list-13-1', 'list-13', 'Submitted', 1),
  ('list-13-2', 'list-13', 'In Review', 2),
  ('list-13-3', 'list-13', 'Approved', 3),
  ('list-13-4', 'list-13', 'Rejected', 4),
  ('list-13-5', 'list-13', 'Scheduled', 5),
  ('list-13-6', 'list-13', 'In Progress', 6),
  ('list-13-7', 'list-13', 'Completed', 7),
  ('list-13-8', 'list-13', 'Rolled Back', 8),
  ('list-13-9', 'list-13', 'Cancelled', 9),
  ('list-14-0', 'list-14', 'Dell', 0),
  ('list-14-1', 'list-14', 'HP', 1),
  ('list-14-2', 'list-14', 'Lenovo', 2),
  ('list-14-3', 'list-14', 'Apple', 3),
  ('list-14-4', 'list-14', 'Microsoft', 4),
  ('list-14-5', 'list-14', 'ASUS', 5),
  ('list-14-6', 'list-14', 'Acer', 6),
  ('list-14-7', 'list-14', 'Intel', 7),
  ('list-14-8', 'list-14', 'Samsung', 8),
  ('list-14-9', 'list-14', 'Supermicro', 9),
  ('list-14-10', 'list-14', 'Custom Build', 10),
  ('list-15-0', 'list-15', 'Managed Services', 0),
  ('list-15-1', 'list-15', 'Break-Fix', 1),
  ('list-15-2', 'list-15', 'Block Hours', 2),
  ('list-15-3', 'list-15', 'Hardware Warranty', 3),
  ('list-15-4', 'list-15', 'Software Subscription', 4),
  ('list-15-5', 'list-15', 'Service Level Agreement', 5),
  ('list-15-6', 'list-15', 'Lease', 6),
  ('list-15-7', 'list-15', 'Non-Disclosure Agreement', 7),
  ('list-16-0', 'list-16', 'Microsoft SQL Server', 0),
  ('list-16-1', 'list-16', 'SQL Server Express', 1),
  ('list-16-2', 'list-16', 'MySQL', 2),
  ('list-16-3', 'list-16', 'MariaDB', 3),
  ('list-16-4', 'list-16', 'PostgreSQL', 4),
  ('list-16-5', 'list-16', 'Oracle', 5),
  ('list-16-6', 'list-16', 'SQLite', 6),
  ('list-16-7', 'list-16', 'MongoDB', 7),
  ('list-16-8', 'list-16', 'Redis', 8),
  ('list-16-9', 'list-16', 'Microsoft Access', 9),
  ('list-17-0', 'list-17', 'Microsoft Defender for Office 365', 0),
  ('list-17-1', 'list-17', 'Proofpoint', 1),
  ('list-17-2', 'list-17', 'Mimecast', 2),
  ('list-17-3', 'list-17', 'Barracuda', 3),
  ('list-18-0', 'list-18', 'Microsoft 365', 0),
  ('list-18-1', 'list-18', 'Google Workspace', 1),
  ('list-18-2', 'list-18', 'Exchange Server', 2),
  ('list-18-3', 'list-18', 'Zoho Mail', 3),
  ('list-18-4', 'list-18', 'GoDaddy', 4),
  ('list-18-5', 'list-18', 'Rackspace', 5),
  ('list-18-6', 'list-18', 'Proton Mail', 6),
  ('list-18-7', 'list-18', 'Zimbra', 7),
  ('list-18-8', 'list-18', 'IONOS', 8),
  ('list-18-9', 'list-18', 'Bluehost', 9),
  ('list-18-10', 'list-18', 'cPanel', 10),
  ('list-18-11', 'list-18', 'Other', 11),
  ('list-19-0', 'list-19', 'SMB Share', 0),
  ('list-19-1', 'list-19', 'DFS Namespace', 1),
  ('list-19-2', 'list-19', 'SharePoint', 2),
  ('list-19-3', 'list-19', 'OneDrive', 3),
  ('list-19-4', 'list-19', 'NFS Export', 4),
  ('list-19-5', 'list-19', 'Google Drive', 5),
  ('list-19-6', 'list-19', 'Dropbox', 6),
  ('list-19-7', 'list-19', 'Egnyte', 7),
  ('list-19-8', 'list-19', 'SFTP', 8),
  ('list-20-0', 'list-20', 'VMware ESXi', 0),
  ('list-20-1', 'list-20', 'Microsoft Hyper-V', 1),
  ('list-20-2', 'list-20', 'Proxmox VE', 2),
  ('list-20-3', 'list-20', 'Nutanix AHV', 3),
  ('list-20-4', 'list-20', 'XCP-ng', 4),
  ('list-20-5', 'list-20', 'Citrix Hypervisor', 5),
  ('list-20-6', 'list-20', 'KVM', 6),
  ('list-21-0', 'list-21', 'Cyber Liability', 0),
  ('list-21-1', 'list-21', 'General Liability', 1),
  ('list-21-2', 'list-21', 'Errors & Omissions', 2),
  ('list-21-3', 'list-21', 'Property', 3),
  ('list-21-4', 'list-21', 'Workers Compensation', 4),
  ('list-21-5', 'list-21', 'Business Interruption', 5),
  ('list-21-6', 'list-21', 'Umbrella', 6),
  ('list-22-0', 'list-22', 'Phone', 0),
  ('list-22-1', 'list-22', 'Tablet', 1),
  ('list-22-2', 'list-22', 'Hotspot', 2),
  ('list-22-3', 'list-22', 'Rugged Handheld', 3),
  ('list-22-4', 'list-22', 'Wearable', 4),
  ('list-23-0', 'list-23', 'Synology', 0),
  ('list-23-1', 'list-23', 'QNAP', 1),
  ('list-23-2', 'list-23', 'TrueNAS', 2),
  ('list-23-3', 'list-23', 'Netgear', 3),
  ('list-23-4', 'list-23', 'Buffalo', 4),
  ('list-23-5', 'list-23', 'Western Digital', 5),
  ('list-23-6', 'list-23', 'Dell', 6),
  ('list-23-7', 'list-23', 'Asustor', 7),
  ('list-24-0', 'list-24', 'Hosted VoIP', 0),
  ('list-24-1', 'list-24', 'Microsoft Teams Phone', 1),
  ('list-24-2', 'list-24', 'On-Premises PBX', 2),
  ('list-24-3', 'list-24', 'Hybrid', 3),
  ('list-24-4', 'list-24', 'SIP Trunk', 4),
  ('list-24-5', 'list-24', 'Analog', 5),
  ('list-24-6', 'list-24', 'Key System', 6),
  ('list-ipam-status-0', 'list-ipam-status', 'Active', 0),
  ('list-ipam-status-1', 'list-ipam-status', 'Reserved', 1),
  ('list-ipam-status-2', 'list-ipam-status', 'Deprecated', 2),
  ('list-ipam-status-3', 'list-ipam-status', 'DHCP Pool', 3),
  ('list-ipam-role-0', 'list-ipam-role', 'LAN', 0),
  ('list-ipam-role-1', 'list-ipam-role', 'Servers', 1),
  ('list-ipam-role-2', 'list-ipam-role', 'Voice', 2),
  ('list-ipam-role-3', 'list-ipam-role', 'Guest', 3),
  ('list-ipam-role-4', 'list-ipam-role', 'Management', 4),
  ('list-ipam-role-5', 'list-ipam-role', 'DMZ', 5),
  ('list-ipam-role-6', 'list-ipam-role', 'IoT', 6),
  ('list-ipam-role-7', 'list-ipam-role', 'Storage', 7),
  ('list-ipam-role-8', 'list-ipam-role', 'Point-to-Point', 8),
  ('list-rack-role-0', 'list-rack-role', 'Server Room', 0),
  ('list-rack-role-1', 'list-rack-role', 'Network Closet', 1),
  ('list-rack-role-2', 'list-rack-role', 'Data Center', 2),
  ('list-rack-role-3', 'list-rack-role', 'Wall Mount', 3),
  ('list-rack-role-4', 'list-rack-role', 'Lab', 4);

UPDATE asset_layouts SET fields = '[' || '{"id":"fld_applications_list-2","label":"Importance","section":null,"type":"list","listId":"list-2","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'applications' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Importance');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_applications_list-1","label":"Category","section":null,"type":"list","listId":"list-1","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'applications' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Category');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_backup_list-5","label":"Offsite Replication","section":null,"type":"list","listId":"list-5","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'backup' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Offsite Replication');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_backup_list-4","label":"Offsite Provider","section":null,"type":"list","listId":"list-4","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'backup' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Offsite Provider');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_backup_list-3","label":"Local Retention Policy","section":null,"type":"list","listId":"list-3","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'backup' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Local Retention Policy');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_backup_list-8","label":"Backup Window","section":null,"type":"list","listId":"list-8","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'backup' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Backup Window');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_backup_list-6","label":"Backup Technology","section":null,"type":"list","listId":"list-6","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'backup' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Backup Technology');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_backup_list-7","label":"Backup Type","section":null,"type":"list","listId":"list-7","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'backup' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Backup Type');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_cellular-backup_list-9","label":"Carrier","section":null,"type":"list","listId":"list-9","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'cellular-backup' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Carrier');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_computer-assets_list-14","label":"Brand","section":null,"type":"list","listId":"list-14","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'computer-assets' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Brand');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_contracts-slas_list-15","label":"Contract Type","section":null,"type":"list","listId":"list-15","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'contracts-slas' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Contract Type');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_databases_list-16","label":"Database Engine","section":null,"type":"list","listId":"list-16","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'databases' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Database Engine');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_door-access-systems_list-0","label":"System Type","section":null,"type":"list","listId":"list-0","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'door-access-systems' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'System Type');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_email_list-17","label":"Anti-Spam Solution","section":null,"type":"list","listId":"list-17","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'email' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Anti-Spam Solution');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_email_list-18","label":"Email Host","section":null,"type":"list","listId":"list-18","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'email' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Email Host');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_file-sharing_list-19","label":"Type","section":null,"type":"list","listId":"list-19","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'file-sharing' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Type');
UPDATE asset_layouts SET fields = (SELECT json_group_array(json(CASE WHEN json_extract(value, '$.label') = 'Platform' THEN json_set(value, '$.type', 'list', '$.listId', 'list-20') ELSE value END)) FROM (SELECT value FROM json_each(asset_layouts.fields) ORDER BY key)) WHERE id = 'hyper-visor';
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_insurance-policies_list-21","label":"Policy Type","section":null,"type":"list","listId":"list-21","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'insurance-policies' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Policy Type');
UPDATE asset_layouts SET fields = (SELECT json_group_array(json(CASE WHEN json_extract(value, '$.label') = 'Carrier' THEN json_set(value, '$.type', 'list', '$.listId', 'list-9') ELSE value END)) FROM (SELECT value FROM json_each(asset_layouts.fields) ORDER BY key)) WHERE id = 'mobile-devices';
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_mobile-devices_list-22","label":"Device Type","section":null,"type":"list","listId":"list-22","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'mobile-devices' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Device Type');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_nas_list-23","label":"Manufacturer","section":null,"type":"list","listId":"list-23","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'nas' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Manufacturer');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_phone-systems-voip_list-24","label":"System Type","section":null,"type":"list","listId":"list-24","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'phone-systems-voip' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'System Type');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_requests-for-change_list-12","label":"Risk to Business","section":null,"type":"list","listId":"list-12","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'requests-for-change' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Risk to Business');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_requests-for-change_list-10","label":"Impact to Business","section":null,"type":"list","listId":"list-10","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'requests-for-change' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Impact to Business');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_requests-for-change_list-11","label":"Priority","section":null,"type":"list","listId":"list-11","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'requests-for-change' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Priority');
UPDATE asset_layouts SET fields = '[' || '{"id":"fld_requests-for-change_list-13","label":"Status","section":null,"type":"list","listId":"list-13","wide":false,"expiry":false}' || CASE WHEN fields = '[]' THEN ']' ELSE ',' || substr(fields, 2) END WHERE id = 'requests-for-change' AND NOT EXISTS (SELECT 1 FROM json_each(asset_layouts.fields) WHERE json_extract(value, '$.label') = 'Status');

CREATE TABLE labels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE record_labels (
  label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  PRIMARY KEY (record_type, record_id, label_id)
);

ALTER TABLE networks ADD COLUMN parent_id TEXT NULL REFERENCES networks(id) ON DELETE CASCADE;
ALTER TABLE networks ADD COLUMN status TEXT NOT NULL DEFAULT '';
ALTER TABLE networks ADD COLUMN role TEXT NOT NULL DEFAULT '';
CREATE INDEX networks_parent ON networks(parent_id);
INSERT INTO networks (id, company_id, name, cidr, description, parent_id, created_at, updated_at, created_by)
  SELECT s.id, n.company_id, CASE WHEN s.name = '' THEN s.cidr ELSE s.name END, s.cidr, s.description, n.id, s.created_at, s.created_at, s.created_by
  FROM network_subnets s JOIN networks n ON n.id = s.network_id;
DROP TABLE network_subnets;

CREATE TABLE ip_addresses (
  id TEXT PRIMARY KEY,
  network_id TEXT NOT NULL REFERENCES networks(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  number INTEGER NOT NULL,                      -- the address as a number, for sorting and counting
  name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  mac TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  asset_id TEXT NULL REFERENCES assets(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (network_id, number)
);
CREATE INDEX ip_addresses_asset ON ip_addresses(asset_id);

CREATE TABLE vlan_zones (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  first INTEGER NOT NULL,                       -- VLAN IDs the zone covers
  last INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL
);
CREATE INDEX vlan_zones_company ON vlan_zones(company_id);
ALTER TABLE vlans ADD COLUMN zone_id TEXT NULL REFERENCES vlan_zones(id) ON DELETE SET NULL;

ALTER TABLE racks ADD COLUMN role TEXT NOT NULL DEFAULT '';
ALTER TABLE racks ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE racks ADD COLUMN serial TEXT NOT NULL DEFAULT '';
ALTER TABLE racks ADD COLUMN asset_tag TEXT NOT NULL DEFAULT '';
ALTER TABLE racks ADD COLUMN width INTEGER NOT NULL DEFAULT 19;           -- inches
ALTER TABLE racks ADD COLUMN max_watts INTEGER NOT NULL DEFAULT 0;       -- 0 = not known
ALTER TABLE racks ADD COLUMN descending INTEGER NOT NULL DEFAULT 0;      -- unit 1 at the top
ALTER TABLE rack_units ADD COLUMN watts INTEGER NOT NULL DEFAULT 0;      -- on the first unit of a device
