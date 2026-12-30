-- Networks, VLANs and addresses that come from a connection (Meraki). A link whose record is gone was deleted in Atlas and stays, so that it does not come back.
CREATE TABLE network_links (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('network', 'vlan', 'address')),
  record_id TEXT NOT NULL,
  synced TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (integration_id, external_id)
);
-- What the connection says about a network: gateway, DHCP, DNS. Shown, not edited.
ALTER TABLE networks ADD COLUMN details TEXT NOT NULL DEFAULT '{}';
