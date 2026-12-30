-- Meraki sensors came in as network devices; they belong with the other sensors. The next sync adds the fields the layout lacks.
INSERT OR IGNORE INTO asset_layouts (id, name, icon, desc, position, list_columns, fields, category, created_at, updated_at)
SELECT 'environment-sensors', 'Sensors', 'environment-sensors', 'Document temperature and humidity sensors, their limits and calibration', (SELECT COALESCE(MAX(position), -1) + 1 FROM asset_layouts),
  '["State","Temperature","Humidity","Battery"]', '[]', 'Devices', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE EXISTS (SELECT 1 FROM asset_links l JOIN integrations i ON i.id = l.integration_id JOIN assets a ON a.id = l.asset_id JOIN asset_fields f ON f.asset_id = a.id
  WHERE i.provider = 'meraki' AND a.layout_id = 'network-devices' AND f.label = 'Device type' AND f.value = 'Sensor');
UPDATE assets SET layout_id = 'environment-sensors' WHERE layout_id = 'network-devices' AND id IN (SELECT l.asset_id FROM asset_links l JOIN integrations i ON i.id = l.integration_id
  JOIN asset_fields f ON f.asset_id = l.asset_id WHERE i.provider = 'meraki' AND f.label = 'Device type' AND f.value = 'Sensor');
-- Left empty, so that the next sync fills it and ties every field of the record to its new layout.
UPDATE asset_fields SET value = '' WHERE label = 'Device type' AND value = 'Sensor' AND asset_id IN (SELECT a.id FROM assets a JOIN asset_links l ON l.asset_id = a.id JOIN integrations i ON i.id = l.integration_id
  WHERE i.provider = 'meraki' AND a.layout_id = 'environment-sensors');
