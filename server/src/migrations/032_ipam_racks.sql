-- 032 (slice C): websites, IPAM (networks, subnets, VLANs) and racks.

CREATE TABLE websites (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  name TEXT NOT NULL,                           -- the URL
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  monitored_at TEXT NULL,                       -- last monitoring pass
  checked_at TEXT NULL,                         -- last manual/expired check
  domain_expires TEXT NULL,                     -- date string
  ssl_expires TEXT NULL,                        -- date string
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL
);
CREATE INDEX websites_company ON websites(company_id);

CREATE TABLE networks (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  name TEXT NOT NULL,
  cidr TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  vlan TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  assigned INTEGER NOT NULL DEFAULT 0,          -- addresses known to be in use (tracked manually in phase 1)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL
);
CREATE INDEX networks_company ON networks(company_id);

-- Subnets carved out of a network. Each one also counts towards the parent's assigned addresses.
CREATE TABLE network_subnets (
  id TEXT PRIMARY KEY,
  network_id TEXT NOT NULL REFERENCES networks(id) ON DELETE CASCADE,
  cidr TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  created_by TEXT NULL
);
CREATE INDEX network_subnets_network ON network_subnets(network_id);

CREATE TABLE vlans (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  name TEXT NOT NULL,
  tag INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL,
  UNIQUE (company_id, tag)
);
CREATE INDEX vlans_company ON vlans(company_id);

CREATE TABLE racks (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  name TEXT NOT NULL,
  height INTEGER NOT NULL,                      -- units
  start INTEGER NOT NULL DEFAULT 1,              -- number of the bottom unit
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NULL
);
CREATE INDEX racks_company ON racks(company_id);

-- One row per non-empty unit. A device can span several units of the same rack but lives in one rack;
-- "one rack per asset" is enforced by PUT /api/racks/:id/units (the unique write path).
CREATE TABLE rack_units (
  rack_id TEXT NOT NULL REFERENCES racks(id) ON DELETE CASCADE,
  unit INTEGER NOT NULL,
  asset_id TEXT NULL,
  label TEXT NULL,                             -- reservation text
  PRIMARY KEY (rack_id, unit),
  CHECK ((asset_id IS NULL) <> (label IS NULL))
);
CREATE INDEX rack_units_asset ON rack_units(asset_id) WHERE asset_id IS NOT NULL;
