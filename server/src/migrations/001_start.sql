-- The whole database as of the move to Postgres. Changes after that are files of their own, run once each, in order of name.
-- Times are ISO texts in UTC, and yes/no is 0 or 1, as the code has always had them. Lists and settings are JSON in text columns,
-- which keep the order of their keys.

-- For names: "Firewall" and "firewall" are the same and stand together in a list.
CREATE COLLATION nocase (provider = icu, locale = 'und-u-ks-level2', deterministic = false);

CREATE TABLE flag_types (
  id text PRIMARY KEY,
  name text NOT NULL,
  color text NOT NULL DEFAULT 'blue',
  position integer NOT NULL DEFAULT 0
);

CREATE TABLE flags (
  id text PRIMARY KEY,
  record_type text NOT NULL,
  record_id text NOT NULL,
  flag_type_id text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_by text,
  created_at text NOT NULL
);
CREATE INDEX flags_record ON flags(record_type, record_id);

CREATE TABLE relations (
  id text PRIMARY KEY,
  a_type text NOT NULL,
  a_id text NOT NULL,
  b_type text NOT NULL,
  b_id text NOT NULL,
  created_at text NOT NULL,
  UNIQUE (a_type, a_id, b_type, b_id)
);
CREATE INDEX relations_b ON relations(b_type, b_id);

CREATE TABLE groups (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  type text NOT NULL DEFAULT 'allow',  -- 'allow' | 'deny'
  created_at text NOT NULL,
  all_clients integer NOT NULL DEFAULT 0  -- 1: every client, also future ones
);

CREATE TABLE settings (
  section text PRIMARY KEY,
  value text NOT NULL,
  updated_at text NOT NULL,
  updated_by text
);

CREATE TABLE api_keys (
  id text PRIMARY KEY,
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  scope text NOT NULL DEFAULT 'all',  -- 'all' or a companies.id
  ips text NOT NULL DEFAULT '[]',  -- JSON array of allowed origin IPs
  created_by text,
  created_at text NOT NULL,
  last_used_at text,
  expires_at text
);

CREATE TABLE integrations (
  id text PRIMARY KEY,
  name text NOT NULL,
  next_run text,
  created_at text NOT NULL,
  provider text NOT NULL DEFAULT '',
  company_id text,  -- NULL: whole workspace; otherwise one client
  status text NOT NULL DEFAULT 'active',  -- active | paused | error
  config text NOT NULL DEFAULT '{}',  -- non-secret options, JSON
  credentials text NOT NULL DEFAULT '',  -- encrypted JSON of auth fields
  schedule text NOT NULL DEFAULT 'hourly',  -- hourly | daily | manual
  last_run_at text,
  last_error text
);

CREATE TABLE lists (
  id text PRIMARY KEY,
  name text NOT NULL,
  items integer NOT NULL DEFAULT 0,
  created_at text NOT NULL,
  builtin integer NOT NULL DEFAULT 0  -- used by Atlas itself: can be edited, not deleted
);

CREATE TABLE integration_runs (
  id text PRIMARY KEY,
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  started_at text NOT NULL,
  finished_at text,
  status text NOT NULL,  -- running | ok | error
  sync text NOT NULL,  -- provider sync key (see providers.ts)
  fetched integer NOT NULL DEFAULT 0,
  upserted integer NOT NULL DEFAULT 0,
  error text,
  note text  -- what a successful run left out, and why
);
CREATE INDEX integration_runs_integration ON integration_runs(integration_id, started_at DESC);

CREATE TABLE integration_objects (
  id text PRIMARY KEY,
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  kind text NOT NULL,  -- provider object type: organization, device, user, subscription, license, appliance, ...
  external_id text NOT NULL,
  company_id text,  -- the Atlas company this object maps to (set by the mapping step)
  name text NOT NULL,
  data text NOT NULL,  -- the provider's record, JSON, as returned
  first_seen_at text NOT NULL,
  last_seen_at text NOT NULL,
  UNIQUE (integration_id, kind, external_id)
);
CREATE INDEX integration_objects_integration ON integration_objects(integration_id, kind);

CREATE TABLE companies (
  id text PRIMARY KEY,
  company_id text,  -- a company belongs to itself (its own id)
  name text NOT NULL,
  type text NOT NULL DEFAULT 'Client',
  id_number text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT '',
  zip text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  fax text NOT NULL DEFAULT '',
  website text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',  -- HTML
  archived integer NOT NULL DEFAULT 0,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  nickname text NOT NULL DEFAULT '',
  parent_id text REFERENCES companies(id) ON DELETE SET NULL,
  address2 text NOT NULL DEFAULT '',
  country text NOT NULL DEFAULT '',
  portal_notes text NOT NULL DEFAULT '',  -- HTML shown to the client in the portal
  logo text  -- files.id
);

CREATE TABLE asset_layouts (
  id text PRIMARY KEY,
  name text NOT NULL,
  icon text NOT NULL DEFAULT 'circle',
  "desc" text NOT NULL DEFAULT '',
  position integer NOT NULL DEFAULT 0,  -- sidebar / admin order
  list_columns text NOT NULL DEFAULT '[]',  -- JSON string[] of field labels shown in list tables
  fields text NOT NULL DEFAULT '[]',  -- JSON [{id, label, section, type, wide, expiry}]
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  category text NOT NULL DEFAULT '',
  singular text NOT NULL DEFAULT ''
);

CREATE TABLE assets (
  id text PRIMARY KEY,
  company_id text REFERENCES companies(id) ON DELETE CASCADE,
  layout_id text NOT NULL REFERENCES asset_layouts(id),
  name text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  updated_by text,
  archived_at text
);
CREATE INDEX assets_company_layout ON assets(company_id, layout_id);

CREATE TABLE asset_fields (
  id text PRIMARY KEY,
  asset_id text NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  position integer NOT NULL,
  heading text,
  label text,
  value text NOT NULL DEFAULT '',
  "full" integer NOT NULL DEFAULT 0,
  href text,
  html text,
  field_id text,  -- layout field this row fills (null for headings)
  expiry_date text  -- ISO date when the field is an expiry field and the value parses
);
CREATE INDEX asset_fields_asset ON asset_fields(asset_id, position);
CREATE INDEX asset_fields_expiry ON asset_fields(expiry_date);

CREATE TABLE asset_comments (
  id text PRIMARY KEY,
  asset_id text NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  who text NOT NULL,
  text text NOT NULL,
  created_at text NOT NULL
);
CREATE INDEX asset_comments_asset ON asset_comments(asset_id, created_at DESC);

CREATE TABLE passwords (
  id text PRIMARY KEY,
  company_id text NOT NULL,
  name text NOT NULL,
  username text NOT NULL DEFAULT '',
  secret text NOT NULL,  -- "v1:<iv>:<tag>:<ciphertext>" (base64), empty when no value is set
  url text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  asset_id text,  -- the asset this login belongs to (assets.id), if any
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  otp text NOT NULL DEFAULT '',  -- encrypted Base32 secret or otpauth:// address
  password_changed_at text,  -- NULL: unknown (older than this column)
  folder text NOT NULL DEFAULT '',
  pwned_count integer,  -- times seen in known leaks; NULL: not checked
  pwned_checked_at text,
  archived_at text,
  atlas_only integer NOT NULL DEFAULT 0
);
CREATE INDEX passwords_company ON passwords(company_id);
CREATE INDEX passwords_asset ON passwords(asset_id);

CREATE TABLE articles (
  id text PRIMARY KEY,
  company_id text,  -- NULL: a global / Central KB article
  name text NOT NULL,
  folder text NOT NULL DEFAULT '',
  html text NOT NULL DEFAULT '',  -- rich text, stored as sent
  public integer NOT NULL DEFAULT 0,  -- "public" is a reserved-ish word in some engines; quoted below
  archived integer NOT NULL DEFAULT 0,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  share_token text,
  rev integer NOT NULL DEFAULT 1,
  text_at text NOT NULL DEFAULT '',  -- when title or text last changed; '' = see updated_at
  text_by text NOT NULL DEFAULT '',
  run_at text NOT NULL DEFAULT ''  -- when the current sitting of automatic saves began
);
CREATE INDEX articles_company ON articles(company_id, archived);
CREATE UNIQUE INDEX articles_share ON articles(share_token) WHERE share_token IS NOT NULL;

CREATE TABLE processes (
  id text PRIMARY KEY,
  company_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  tasks text NOT NULL DEFAULT '[]',
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  archived_at text
);
CREATE INDEX processes_company ON processes(company_id);

CREATE TABLE websites (
  id text PRIMARY KEY,
  company_id text NOT NULL,
  name text NOT NULL,  -- the URL
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT '',
  monitored_at text,  -- last monitoring pass
  checked_at text,  -- last manual/expired check
  domain_expires text,  -- date string
  ssl_expires text,  -- date string
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  monitor integer NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT '',  -- '' | 'up' | 'down'
  fails integer NOT NULL DEFAULT 0,
  details text NOT NULL DEFAULT '{}',  -- JSON: http, tls, dns, mail
  details_at text,
  domain_at text,
  archived_at text,
  info text NOT NULL DEFAULT '{}'
);
CREATE INDEX websites_company ON websites(company_id);

CREATE TABLE networks (
  id text PRIMARY KEY,
  company_id text NOT NULL,
  name text NOT NULL,
  cidr text NOT NULL,
  description text NOT NULL DEFAULT '',
  vlan text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  assigned integer NOT NULL DEFAULT 0,  -- addresses known to be in use (tracked manually in phase 1)
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  parent_id text REFERENCES networks(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT '',
  archived_at text,
  details text NOT NULL DEFAULT '{}'
);
CREATE INDEX networks_company ON networks(company_id);
CREATE INDEX networks_parent ON networks(parent_id);

CREATE TABLE racks (
  id text PRIMARY KEY,
  company_id text NOT NULL,
  name text NOT NULL,
  height integer NOT NULL,  -- units
  start integer NOT NULL DEFAULT 1,  -- number of the bottom unit
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  role text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  serial text NOT NULL DEFAULT '',
  asset_tag text NOT NULL DEFAULT '',
  width integer NOT NULL DEFAULT 19,  -- inches
  max_watts integer NOT NULL DEFAULT 0,  -- 0 = not known
  descending integer NOT NULL DEFAULT 0,  -- unit 1 at the top
  archived_at text
);
CREATE INDEX racks_company ON racks(company_id);

CREATE TABLE rack_units (
  rack_id text NOT NULL REFERENCES racks(id) ON DELETE CASCADE,
  unit integer NOT NULL,
  asset_id text,
  label text,  -- reservation text
  watts integer NOT NULL DEFAULT 0,  -- on the first unit of a device
  kind text NOT NULL DEFAULT '',  -- server, switch, patch …; a label without a kind is a reservation
  base integer,  -- lowest unit of the piece; NULL: neighbours with the same content are one
  PRIMARY KEY (rack_id, unit),
  CHECK ((asset_id IS NULL) <> (label IS NULL))
);
CREATE INDEX rack_units_asset ON rack_units(asset_id) WHERE asset_id IS NOT NULL;

CREATE TABLE integration_sources (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  kind text NOT NULL,  -- collection | folder
  external_id text NOT NULL,
  organization_id text,  -- the owning Bitwarden organization, for collections
  name text NOT NULL,
  items integer NOT NULL DEFAULT 0,  -- logins in it at the last sync
  client_id text REFERENCES companies(id) ON DELETE SET NULL,
  is_home integer NOT NULL DEFAULT 0,
  PRIMARY KEY (integration_id, kind, external_id)
);

CREATE TABLE password_links (
  password_id text PRIMARY KEY REFERENCES passwords(id) ON DELETE CASCADE,
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  item_id text NOT NULL,
  revision text NOT NULL,  -- the item's revisionDate when it was copied
  base text NOT NULL DEFAULT '',
  clash text NOT NULL DEFAULT '',
  waiting integer NOT NULL DEFAULT 0,
  problem text NOT NULL DEFAULT '',
  places text NOT NULL DEFAULT '',
  held integer NOT NULL DEFAULT 0
);
CREATE INDEX password_links_item ON password_links(integration_id, item_id);

CREATE TABLE group_clients (
  group_id text NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  client_id text NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, client_id)
);

CREATE TABLE asset_links (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  source_id text NOT NULL,
  asset_id text REFERENCES assets(id) ON DELETE SET NULL,
  synced text NOT NULL DEFAULT '{}',
  PRIMARY KEY (integration_id, external_id)
);
CREATE INDEX asset_links_asset ON asset_links(asset_id);

CREATE TABLE asset_sync_fields (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  layout_id text NOT NULL REFERENCES asset_layouts(id) ON DELETE CASCADE,
  label text NOT NULL,
  PRIMARY KEY (integration_id, layout_id, label)
);

CREATE TABLE process_templates (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  tasks text NOT NULL DEFAULT '[]',  -- as in processes.tasks
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text
);

CREATE TABLE list_items (
  id text PRIMARY KEY,
  list_id text NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  name text NOT NULL,
  position integer NOT NULL
);
CREATE INDEX list_items_list ON list_items(list_id, position);

CREATE TABLE labels (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  color text NOT NULL,
  created_at text NOT NULL
);

CREATE TABLE record_labels (
  label_id text NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  record_type text NOT NULL,
  record_id text NOT NULL,
  PRIMARY KEY (record_type, record_id, label_id)
);

CREATE TABLE ip_addresses (
  id text PRIMARY KEY,
  network_id text NOT NULL REFERENCES networks(id) ON DELETE CASCADE,
  address text NOT NULL,
  number bigint NOT NULL,  -- the address as a number, for sorting and counting
  name text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT '',
  mac text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  asset_id text REFERENCES assets(id) ON DELETE SET NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  UNIQUE (network_id, number)
);
CREATE INDEX ip_addresses_asset ON ip_addresses(asset_id);

CREATE TABLE vlan_zones (
  id text PRIMARY KEY,
  company_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  first integer NOT NULL,  -- VLAN IDs the zone covers
  last integer NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text
);
CREATE INDEX vlan_zones_company ON vlan_zones(company_id);

CREATE TABLE photo_folders (
  id text PRIMARY KEY,
  company_id text NOT NULL,
  name text NOT NULL,
  created_at text NOT NULL
);
CREATE INDEX photo_folders_company ON photo_folders(company_id);

CREATE TABLE branding (
  key text PRIMARY KEY,  -- header | signin | favicon | css
  type text NOT NULL,
  data bytea NOT NULL,
  updated_at text NOT NULL
);

CREATE TABLE mail_queue (
  id text PRIMARY KEY,
  recipients text NOT NULL,  -- JSON array
  subject text NOT NULL,
  body text NOT NULL,  -- encrypted JSON {text, action}: it can hold a reset link
  attempts integer NOT NULL DEFAULT 0,
  next_at text,  -- NULL: given up
  error text NOT NULL DEFAULT '',
  created_at text NOT NULL
);

CREATE TABLE rules (
  id text PRIMARY KEY,
  kind text NOT NULL,  -- 'alert' | 'workflow'
  name text NOT NULL,
  active integer NOT NULL DEFAULT 1,
  trigger text NOT NULL,  -- JSON, see automation/rules.ts
  actions text NOT NULL,  -- JSON array
  created_at text NOT NULL,
  created_by text
);

CREATE TABLE rule_runs (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  rule_id text NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
  at text NOT NULL,
  title text NOT NULL,
  error text NOT NULL DEFAULT ''
);
CREATE INDEX rule_runs_rule ON rule_runs(rule_id, id);

-- what a rule already spoke about, e.g. a date that comes closer
CREATE TABLE rule_seen (
  rule_id text NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
  key text NOT NULL,
  PRIMARY KEY (rule_id, key)
);

CREATE TABLE website_checks (
  website_id text NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  at text NOT NULL,
  ok integer NOT NULL,
  ms integer NOT NULL
);
CREATE INDEX website_checks_site ON website_checks(website_id, at);

CREATE TABLE gold_standards (
  record_type text NOT NULL,
  record_id text NOT NULL,
  note text NOT NULL DEFAULT '',
  created_by text NOT NULL,
  created_at text NOT NULL,
  PRIMARY KEY (record_type, record_id)
);

-- passwords and assets shown one by one
CREATE TABLE portal_records (
  record_type text NOT NULL,
  record_id text NOT NULL,
  PRIMARY KEY (record_type, record_id)
);

CREATE TABLE backups (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  started_at text NOT NULL,
  finished_at text,
  status text NOT NULL,  -- running | ok | error
  object text NOT NULL DEFAULT '',
  size bigint NOT NULL DEFAULT 0,
  files integer NOT NULL DEFAULT 0,  -- uploaded files copied this time
  error text NOT NULL DEFAULT ''
);

CREATE TABLE import_links (
  source text NOT NULL,  -- host of the other system
  kind text NOT NULL,
  external_id text NOT NULL,
  local_id text NOT NULL,
  PRIMARY KEY (source, kind, external_id)
);
CREATE INDEX import_links_local ON import_links (source, kind, local_id);

CREATE TABLE import_runs (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  source text NOT NULL,
  started_at text NOT NULL,
  finished_at text,
  status text NOT NULL,  -- running | ok | stopped | error
  counts text NOT NULL DEFAULT '{}',  -- JSON: kind -> how many were added
  notes text NOT NULL DEFAULT '[]',  -- JSON: what was left out, and why
  error text NOT NULL DEFAULT ''
);

CREATE TABLE password_history (
  id text PRIMARY KEY,
  password_id text NOT NULL REFERENCES passwords(id) ON DELETE CASCADE,
  secret text NOT NULL,
  until text NOT NULL,  -- when it was replaced
  changed_by text NOT NULL DEFAULT '',
  seq bigint GENERATED BY DEFAULT AS IDENTITY  -- the order in which rows came in, for those of the same moment
);
CREATE INDEX password_history_password ON password_history(password_id, until DESC);

CREATE TABLE password_deletes (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  item_id text NOT NULL,
  revision text NOT NULL,
  name text NOT NULL,
  company_id text NOT NULL,
  PRIMARY KEY (integration_id, item_id)
);

CREATE TABLE scripts (
  id text PRIMARY KEY,
  company_id text REFERENCES companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  language text NOT NULL DEFAULT 'powershell',  -- powershell | bash | python | batch | text
  category text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',  -- line ends are \n; a download gets those of its system
  from_id text,  -- the script this is a copy of
  from_at text,  -- how new that one was then
  archived_at text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  updated_by text NOT NULL DEFAULT '',
  params text NOT NULL DEFAULT '[]'  -- JSON, see lib/sources.ts: where a value comes from, never a secret
);
CREATE INDEX scripts_company ON scripts(company_id);

CREATE TABLE script_versions (
  id text PRIMARY KEY,
  script_id text NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  body text NOT NULL,
  saved_at text NOT NULL,
  saved_by text NOT NULL DEFAULT '',
  seq bigint GENERATED BY DEFAULT AS IDENTITY  -- the order in which rows came in, for those of the same moment
);
CREATE INDEX script_versions_script ON script_versions(script_id, saved_at);

CREATE TABLE fill_choices (
  record_type text NOT NULL,
  record_id text NOT NULL,
  company_id text NOT NULL DEFAULT '',  -- '' without a client
  choices text NOT NULL,  -- JSON {parameter: source}
  PRIMARY KEY (record_type, record_id, company_id)
);

CREATE TABLE ai_assets (
  id text PRIMARY KEY,
  company_id text REFERENCES companies(id) ON DELETE CASCADE,
  kind text NOT NULL,  -- prompt | skill | plugin | config | model | connection | agent
  name text NOT NULL,
  slug text NOT NULL,  -- its name in files
  category text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active',  -- draft | active | retired
  body text NOT NULL DEFAULT '',  -- the prompt, the instructions, the file, or notes
  data text NOT NULL DEFAULT '{}',  -- JSON, what only this kind has; see ai/kinds.ts
  params text NOT NULL DEFAULT '[]',  -- JSON, the blanks of a prompt
  from_id text,
  from_at text,
  archived_at text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  updated_by text NOT NULL DEFAULT ''
);
CREATE INDEX ai_assets_company ON ai_assets(company_id, kind);

CREATE TABLE ai_versions (
  id text PRIMARY KEY,
  ai_id text NOT NULL REFERENCES ai_assets(id) ON DELETE CASCADE,
  body text NOT NULL,
  data text NOT NULL,
  saved_at text NOT NULL,
  saved_by text NOT NULL DEFAULT '',
  seq bigint GENERATED BY DEFAULT AS IDENTITY  -- the order in which rows came in, for those of the same moment
);
CREATE INDEX ai_versions_ai ON ai_versions(ai_id, saved_at);

CREATE TABLE doc_links (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  kind text NOT NULL,  -- article | document
  external_id text NOT NULL,
  source_id text NOT NULL,  -- organization there, or "global"
  company_id text,  -- client of the record when both sides were last compared
  record_type text NOT NULL,  -- article | asset
  record_id text NOT NULL,
  name text NOT NULL DEFAULT '',
  revision text NOT NULL DEFAULT '',
  base text NOT NULL DEFAULT '{}',
  clash text NOT NULL DEFAULT '',
  problem text NOT NULL DEFAULT '',
  pictures text NOT NULL DEFAULT '{}',  -- file here -> address there
  resting integer NOT NULL DEFAULT 0,  -- its fields are not chosen at the moment
  checked_at text NOT NULL,
  template_id text NOT NULL DEFAULT '',
  guest integer NOT NULL DEFAULT 0,
  PRIMARY KEY (integration_id, kind, external_id)
);
CREATE UNIQUE INDEX doc_links_record ON doc_links(record_type, record_id, kind);

CREATE TABLE doc_layouts (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  template_id text NOT NULL,
  layout_id text NOT NULL REFERENCES asset_layouts(id) ON DELETE CASCADE,
  fields text NOT NULL DEFAULT '{}',  -- field name there -> field id here
  own integer NOT NULL DEFAULT 1,  -- the layout was made for this template
  device integer NOT NULL DEFAULT 0,  -- onto the machine with the same name, if there is one
  chosen text NOT NULL DEFAULT '',  -- '' before 148, 'auto', or a mark of what a person chose
  made text NOT NULL DEFAULT '[]',  -- fields added for it, which go when it does
  plain text NOT NULL DEFAULT '[]',  -- values without formatting that stand in a formatted field
  PRIMARY KEY (integration_id, template_id)
);

CREATE TABLE password_fields (
  id text PRIMARY KEY,
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  password_id text NOT NULL REFERENCES passwords(id) ON DELETE CASCADE,
  entity text NOT NULL,  -- "organization:10", "location:4" or "node:12"
  source_id text NOT NULL,  -- the organization it belongs to
  place text NOT NULL,  -- its name, for people
  field text NOT NULL,
  base text NOT NULL DEFAULT '',  -- fingerprint of the value both sides had last
  clash integer NOT NULL DEFAULT 0,
  problem text NOT NULL DEFAULT '',
  checked_at text NOT NULL,
  UNIQUE (integration_id, entity, field)
);
CREATE INDEX password_fields_password ON password_fields(password_id);

CREATE TABLE provider_fields (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  name text NOT NULL,
  label text NOT NULL,
  scopes text NOT NULL,  -- JSON: node, organization, location
  script integer NOT NULL,  -- scripts may read it
  PRIMARY KEY (integration_id, name)
);

CREATE TABLE website_domains (
  company_id text NOT NULL,
  domain text NOT NULL,
  website_id text,
  tried_at text NOT NULL,
  PRIMARY KEY (company_id, domain)
);

CREATE TABLE network_links (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  source_id text NOT NULL,
  kind text NOT NULL,
  record_id text NOT NULL,
  synced text NOT NULL DEFAULT '{}',
  PRIMARY KEY (integration_id, external_id),
  CHECK (kind IN ('network', 'vlan', 'address'))
);

CREATE TABLE script_links (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  script_id text REFERENCES scripts(id) ON DELETE SET NULL,
  synced text NOT NULL DEFAULT '{}',  -- JSON: the values both sides agree on
  details text NOT NULL DEFAULT '{}',  -- JSON: what is shown, not edited
  remote_at text NOT NULL,  -- when it last changed there
  code_at text,  -- the remote_at of the code that is here; the API does not give the code itself
  gone integer NOT NULL DEFAULT 0,
  PRIMARY KEY (integration_id, external_id)
);
CREATE INDEX script_links_script ON script_links(script_id);

CREATE TABLE relation_links (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  pair text NOT NULL,  -- "article:<id>|asset:<id>", in alphabetical order
  relation_id text REFERENCES relations(id) ON DELETE SET NULL,
  made integer NOT NULL,
  PRIMARY KEY (integration_id, pair)
);
CREATE INDEX relation_links_relation ON relation_links(relation_id);

CREATE TABLE backup_links (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  asset_id text NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  system_id text NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  relation_id text NOT NULL,
  PRIMARY KEY (integration_id, asset_id, system_id)
);

CREATE TABLE doc_mappings (
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  template_id text NOT NULL,
  layout_id text,  -- NULL: a layout of its own
  device integer NOT NULL DEFAULT 0,
  fields text NOT NULL DEFAULT '{}',
  secret text NOT NULL DEFAULT '[]',
  PRIMARY KEY (integration_id, template_id)
);

CREATE TABLE article_versions (
  id text PRIMARY KEY,
  article_id text NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  name text NOT NULL,
  html text NOT NULL,
  saved_at text NOT NULL,
  saved_by text NOT NULL DEFAULT '',
  seq bigint GENERATED BY DEFAULT AS IDENTITY  -- the order in which rows came in, for those of the same moment
);
CREATE INDEX article_versions_article ON article_versions(article_id, saved_at);

CREATE TABLE users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  role text NOT NULL DEFAULT 'user',  -- 'admin' | 'user'
  password_hash text NOT NULL,  -- set by the identity slice; '!' means "cannot sign in"
  created_at text NOT NULL,
  updated_at text NOT NULL,
  last_login_at text,
  totp_secret text NOT NULL DEFAULT '',  -- encrypted; counts only once totp_enabled = 1
  totp_enabled integer NOT NULL DEFAULT 0,
  totp_last bigint NOT NULL DEFAULT 0,  -- time step of the last code used, so none works twice
  recovery_codes text NOT NULL DEFAULT '[]',  -- JSON array of sha256 hashes; a used one is removed
  timezone text NOT NULL DEFAULT '',  -- IANA name; empty = the browser's
  avatar bytea,
  avatar_type text NOT NULL DEFAULT '',
  oidc_subject text,  -- "<issuer>|<sub>"
  portal_company_id text REFERENCES companies(id) ON DELETE CASCADE,
  prefs text NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX users_oidc ON users(oidc_subject) WHERE oidc_subject IS NOT NULL;

CREATE TABLE sessions (
  id text PRIMARY KEY,  -- sha256 of the token sent in the cookie / bearer header
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at text NOT NULL,
  expires_at text NOT NULL,
  last_seen_at text NOT NULL,
  via text NOT NULL DEFAULT 'password'  -- 'password' | 'sso'
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE activity_log (
  id text PRIMARY KEY,
  actor_user_id text REFERENCES users(id) ON DELETE SET NULL,
  actor_name text NOT NULL,
  action text NOT NULL,  -- created | updated | deleted | flagged | signed in | ...
  title text NOT NULL,  -- record name at the time
  record_type text,  -- company | asset | password | article | process | website | network | rack | ...
  record_id text,
  company_id text,
  created_at text NOT NULL,
  seq bigint GENERATED BY DEFAULT AS IDENTITY  -- the order in which rows came in, for those of the same moment
);
CREATE INDEX activity_created ON activity_log(created_at DESC);
CREATE INDEX activity_company ON activity_log(company_id);
CREATE UNIQUE INDEX activity_seq ON activity_log(seq);

CREATE TABLE favorites (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  record_type text NOT NULL,
  record_id text NOT NULL,
  created_at text NOT NULL,
  PRIMARY KEY (user_id, record_type, record_id)
);

CREATE TABLE recents (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  record_type text NOT NULL,
  record_id text NOT NULL,
  visits integer NOT NULL DEFAULT 1,
  updated_at text NOT NULL,
  PRIMARY KEY (user_id, record_type, record_id)
);
CREATE INDEX recents_user ON recents(user_id, updated_at DESC);

CREATE TABLE group_members (
  group_id text NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE vault (
  id text PRIMARY KEY,
  company_id text,
  name text NOT NULL,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  username text NOT NULL DEFAULT '',
  secret text NOT NULL DEFAULT '',
  url text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  folder text NOT NULL DEFAULT ''
);
CREATE INDEX vault_user ON vault(user_id);

CREATE TABLE process_runs (
  id text PRIMARY KEY,
  process_id text NOT NULL REFERENCES processes(id) ON DELETE CASCADE,
  started_at text NOT NULL,
  started_by text NOT NULL,
  done text NOT NULL DEFAULT '{}',
  assignee_id text REFERENCES users(id) ON DELETE SET NULL,
  due text  -- date
);
CREATE INDEX process_runs_process ON process_runs(process_id, started_at DESC);
CREATE INDEX process_runs_assignee ON process_runs(assignee_id);

CREATE TABLE vlans (
  id text PRIMARY KEY,
  company_id text NOT NULL,
  name text NOT NULL,
  tag integer NOT NULL,
  description text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  created_at text NOT NULL,
  updated_at text NOT NULL,
  created_by text,
  zone_id text REFERENCES vlan_zones(id) ON DELETE SET NULL,
  UNIQUE (company_id, tag)
);
CREATE INDEX vlans_company ON vlans(company_id);

CREATE TABLE password_shares (
  id text PRIMARY KEY,
  password_id text NOT NULL REFERENCES passwords(id) ON DELETE CASCADE,
  kind text NOT NULL,  -- share | request
  token_hash text NOT NULL UNIQUE,
  fields text NOT NULL,  -- JSON string[]
  message text NOT NULL DEFAULT '',
  once integer NOT NULL DEFAULT 1,  -- stops working after the first use
  uses integer NOT NULL DEFAULT 0,
  submission text NOT NULL DEFAULT '',  -- encrypted JSON: what the other side sent for a request
  created_at text NOT NULL,
  expires_at text NOT NULL,
  created_by text NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX password_shares_password ON password_shares(password_id);

CREATE TABLE files (
  id text PRIMARY KEY,  -- also the name of the file on disk
  kind text NOT NULL,  -- 'file' (attached to a record) | 'photo' (of a client) | 'inline' (inside a text)
  record_type text NOT NULL,
  record_id text NOT NULL,
  folder_id text REFERENCES photo_folders(id) ON DELETE SET NULL,
  name text NOT NULL,
  type text NOT NULL,  -- decided from the bytes, not from what the browser said
  size bigint NOT NULL,
  created_at text NOT NULL,
  created_by text
);
CREATE INDEX files_record ON files(record_type, record_id, kind);

CREATE TABLE user_tokens (
  hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,  -- 'invite' | 'reset'
  expires_at text NOT NULL
);

CREATE TABLE secure_notes (
  id text PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  title text NOT NULL,
  body text NOT NULL,  -- encrypted; emptied once it cannot be read any more
  once integer NOT NULL,
  opened_at text,
  expires_at text NOT NULL,
  created_at text NOT NULL,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE
);

-- Whoever changes a password, the old verdict about leaks no longer applies.
CREATE FUNCTION forget_leak_check() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.pwned_count := NULL; NEW.pwned_checked_at := NULL; RETURN NEW; END $$;
CREATE TRIGGER passwords_secret_changed BEFORE UPDATE OF secret ON passwords FOR EACH ROW WHEN (OLD.secret <> NEW.secret) EXECUTE FUNCTION forget_leak_check();

-- What every installation starts with.
INSERT INTO settings (section, value, updated_at, updated_by) VALUES
  ('automation', '{"cursor":0}', '2026-05-30T00:00:00.000Z', NULL);

INSERT INTO lists (id, name, items, created_at, builtin) VALUES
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
  ('list-rack-role', 'Racks: Role', 0, '2026-05-30T00:00:00.000Z', 1),
  ('list-script-category', 'Scripts: Category', 0, '2026-12-29T00:00:00.000Z', 1),
  ('list-ai-category', 'AI Library: Category', 0, '2026-12-29T00:00:00.000Z', 1),
  ('list-website-purpose', 'Websites: Purpose', 0, '2026-12-30T00:00:00.000Z', 1);

INSERT INTO asset_layouts (id, name, icon, "desc", position, list_columns, fields, created_at, updated_at, created_by, category, singular) VALUES
  ('active-directory-identity', 'Active Directory / Identity', 'active-directory-identity', 'Document directories, domains and identity providers', 0, '["Directory Type", "Domain Name", "Functional Level"]', '[{"id":"fld_active-directory-identity_h0","label":"Directory Type","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_active-directory-identity_h1","label":"Domain Name","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_active-directory-identity_h2","label":"Functional Level","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_active-directory-identity_h3","label":"Entra Tenant ID","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_active-directory-identity_h4","label":"Domain Controllers","section":null,"type":"rich","wide":true,"expiry":false},{"id":"fld_active-directory-identity_h5","label":"FSMO Holders","section":null,"type":"rich","wide":true,"expiry":false},{"id":"fld_active-directory-identity_h6","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Services', ''),
  ('api-secrets', 'API Secrets', 'api-secrets', 'Track API keys and app registrations. Keep the secret itself in Passwords', 0, '["Service Name", "Environment", "Expiration Date"]', '[{"id":"fld_api-secrets_h0","label":"Service Name","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_api-secrets_h1","label":"Key Name","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_api-secrets_h2","label":"Expiration Date","section":null,"type":"date","wide":false,"expiry":true},{"id":"fld_api-secrets_h3","label":"Environment","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_api-secrets_h4","label":"Scope / Permissions","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_api-secrets_h5","label":"Owner","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_api-secrets_h6","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Services', ''),
  ('cloud-accounts', 'Cloud Accounts', 'cloud-accounts', 'Document cloud tenants, subscriptions and hosting accounts', 0, '["Provider", "Account / Tenant ID", "Account Name"]', '[{"id":"fld_cloud-accounts_h0","label":"Provider","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_cloud-accounts_h1","label":"Account / Tenant ID","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_cloud-accounts_h2","label":"Account Name","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_cloud-accounts_h3","label":"Root / Owner Email","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_cloud-accounts_h4","label":"MFA Enabled","section":null,"type":"checkbox","wide":false,"expiry":false},{"id":"fld_cloud-accounts_h5","label":"Billing Contact","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_cloud-accounts_h6","label":"Monthly Spend","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_cloud-accounts_h7","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Services', ''),
  ('firewalls', 'Firewalls', 'firewalls', 'Document firewalls, firmware and management access', 0, '["Manufacturer", "Model", "Management IP"]', '[{"id":"fld_firewalls_h0","label":"Manufacturer","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_firewalls_h1","label":"Model","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_firewalls_h2","label":"Firmware Version","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_firewalls_h3","label":"Serial Number","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_firewalls_h4","label":"Management IP","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_firewalls_h5","label":"HA Pair","section":null,"type":"checkbox","wide":false,"expiry":false},{"id":"fld_firewalls_h6","label":"License Expiration","section":null,"type":"date","wide":false,"expiry":true},{"id":"fld_firewalls_h7","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Network', ''),
  ('hyper-visor', 'Hyper Visor', 'hyper-visor', 'Document virtualization hosts and clusters', 0, '["Platform", "Model", "IP address"]', '[{"id":"fld_hyper-visor_0","label":"Platform","section":null,"type":"list","wide":false,"expiry":false,"listId":"list-20"},{"id":"fld_hyper-visor_1","label":"Version","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_hyper-visor_2","label":"Model","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_hyper-visor_3","label":"Service tag","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_hyper-visor_4","label":"Processor","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_hyper-visor_5","label":"Memory","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_hyper-visor_6","label":"Storage","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_hyper-visor_7","label":"IP address","section":"Access","type":"text","wide":false,"expiry":false},{"id":"fld_hyper-visor_8","label":"Management URL","section":"Access","type":"url","wide":false,"expiry":false},{"id":"fld_hyper-visor_9","label":"Out-of-band management","section":"Access","type":"url","wide":false,"expiry":false},{"id":"fld_hyper-visor_10","label":"Cluster","section":"Configuration","type":"text","wide":false,"expiry":false},{"id":"fld_hyper-visor_11","label":"Virtual machines","section":"Configuration","type":"rich","wide":true,"expiry":false},{"id":"fld_hyper-visor_12","label":"Warranty End","section":"Support","type":"date","wide":false,"expiry":true},{"id":"fld_hyper-visor_13","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Devices', ''),
  ('isp-wan-circuits', 'ISP / WAN Circuits', 'isp-wan-circuits', 'Document internet and WAN circuits', 0, '["Circuit Type", "Provider", "Bandwidth"]', '[{"id":"fld_isp-wan-circuits_h0","label":"Circuit Type","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_isp-wan-circuits_h1","label":"Provider","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_isp-wan-circuits_h2","label":"Circuit ID","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_isp-wan-circuits_h3","label":"Bandwidth","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_isp-wan-circuits_h4","label":"IP Block","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_isp-wan-circuits_h5","label":"Gateway","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_isp-wan-circuits_h6","label":"SLA","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_isp-wan-circuits_h7","label":"Account Number","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_isp-wan-circuits_h8","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Network', ''),
  ('lan', 'LAN', 'lan', 'Document local networks, VLANs, DHCP and DNS', 0, '["VLAN ID", "Subnet", "Gateway"]', '[{"id":"fld_lan_h0","label":"VLAN ID","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_lan_h1","label":"VLAN Name","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_lan_h2","label":"Subnet","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_lan_h3","label":"Gateway","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_lan_h4","label":"DHCP Range","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_lan_h5","label":"Purpose","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_lan_h6","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Network', ''),
  ('licenses', 'Licenses', 'licenses', 'Track software licenses, seats and renewals', 0, '["Software / Product", "Seats Purchased", "Renewal Date"]', '[{"id":"fld_licenses_h0","label":"Software / Product","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_licenses_h1","label":"License Type","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_licenses_h2","label":"License Key","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_licenses_h3","label":"Seats Purchased","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_licenses_h4","label":"Seats Used","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_licenses_h5","label":"Vendor","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_licenses_h6","label":"Renewal Date","section":null,"type":"date","wide":false,"expiry":true},{"id":"fld_licenses_h7","label":"Cost","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_licenses_h8","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Services', ''),
  ('locations', 'Locations', 'locations', 'Document offices, sites and how to get in', 0, '["City", "State/Region/Province", "Front Desk Phone Number"]', '[{"id":"fld_locations_h0","label":"Address Line 1","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h1","label":"Address Line 2","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h2","label":"City","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h3","label":"Country","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h4","label":"State/Region/Province","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h5","label":"Postal Code","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h6","label":"Primary POC","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h7","label":"Front Desk Phone Number","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h8","label":"Office Email","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h9","label":"Hours of Operation","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h10","label":"Door Code","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h11","label":"Special Information","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_locations_h12","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Business', ''),
  ('people', 'People', 'people', 'Document staff, roles and contact details', 0, '["Title", "Email Address", "Office Phone number (DID)"]', '[{"id":"fld_people_h0","label":"Status","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_people_h1","label":"Email Address","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_people_h2","label":"Office Phone number (DID)","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_people_h3","label":"Cell Phone Number","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_people_h4","label":"Preferred Communications","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_people_h5","label":"Gender","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_people_h6","label":"Title","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_people_h7","label":"Department","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_people_h8","label":"Accept Text?","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_people_h9","label":"Workstation used","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_people_h10","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false},{"id":"fld_people_h11","label":"IP Address of Primary Computer","section":null,"type":"text","wide":false,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Business', ''),
  ('printing', 'Printing', 'printing', 'Document printers, copiers and print servers', 0, '["Make/Model", "IP Address", "Site Name"]', '[{"id":"fld_printing_h0","label":"Site Name","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_printing_h1","label":"IP Address","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_printing_h2","label":"Make/Model","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_printing_h3","label":"Deployment","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_printing_h4","label":"Published to Active Directory (AD)","section":null,"type":"checkbox","wide":false,"expiry":false},{"id":"fld_printing_h5","label":"Drivers Path","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_printing_h6","label":"Support Information","section":null,"type":"rich","wide":true,"expiry":false},{"id":"fld_printing_h7","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Devices', ''),
  ('security', 'Security', 'security', 'Document endpoint protection, email security and training', 0, '["EDR / AV Solution", "MFA Solution", "Email Security"]', '[{"id":"fld_security_h0","label":"EDR / AV Solution","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_security_h1","label":"DNS Filter","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_security_h2","label":"MFA Solution","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_security_h3","label":"Email Security","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_security_h4","label":"Password Policy","section":null,"type":"rich","wide":true,"expiry":false},{"id":"fld_security_h5","label":"Compliance Frameworks","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_security_h6","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Security', ''),
  ('switches', 'Switches', 'switches', 'Document switch models, port counts, and firmware', 0, '["Manufacturer", "Model", "Management IP"]', '[{"id":"fld_switches_h0","label":"Manufacturer","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_switches_h1","label":"Model","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_switches_h2","label":"Port Count","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_switches_h3","label":"Management IP","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_switches_h4","label":"Firmware Version","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_switches_h5","label":"Serial Number","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_switches_h6","label":"Stack Member","section":null,"type":"checkbox","wide":false,"expiry":false},{"id":"fld_switches_h7","label":"Notes","section":null,"type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Network', ''),
  ('wireless', 'Wireless', 'wireless', 'Document access points, SSIDs, and wireless networks', 0, '["Network SSID", "Encryption Type", "Manufacturer"]', '[{"id":"fld_wireless_h0","label":"Network SSID","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_wireless_h1","label":"Encryption Type","section":null,"type":"text","wide":false,"expiry":false},{"id":"fld_wireless_h2","label":"Management IP Address/URL","section":"Management","type":"text","wide":false,"expiry":false},{"id":"fld_wireless_h3","label":"Manufacturer","section":"Management","type":"text","wide":false,"expiry":false},{"id":"fld_wireless_h4","label":"Description/Notes","section":"Management","type":"rich","wide":true,"expiry":false}]', '2026-05-30T00:00:00.000Z', '2026-05-30T00:00:00.000Z', NULL, 'Network', '');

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
  ('list-rack-role-4', 'list-rack-role', 'Lab', 4),
  ('list-sc-0', 'list-script-category', 'Reports', 0),
  ('list-sc-1', 'list-script-category', 'Maintenance', 1),
  ('list-sc-2', 'list-script-category', 'Security', 2),
  ('list-sc-3', 'list-script-category', 'Users & Groups', 3),
  ('list-sc-4', 'list-script-category', 'Network', 4),
  ('list-sc-5', 'list-script-category', 'Deployment', 5),
  ('list-sc-6', 'list-script-category', 'Backup', 6),
  ('list-sc-7', 'list-script-category', 'Microsoft 365', 7),
  ('list-sc-8', 'list-script-category', 'Printing', 8),
  ('list-ac-0', 'list-ai-category', 'Service Desk', 0),
  ('list-ac-1', 'list-ai-category', 'Documentation', 1),
  ('list-ac-2', 'list-ai-category', 'Security', 2),
  ('list-ac-3', 'list-ai-category', 'Automation', 3),
  ('list-ac-4', 'list-ai-category', 'Development', 4),
  ('list-ac-5', 'list-ai-category', 'Sales & Clients', 5),
  ('list-website-purpose-0', 'list-website-purpose', 'Main website', 0),
  ('list-website-purpose-1', 'list-website-purpose', 'Online shop', 1),
  ('list-website-purpose-2', 'list-website-purpose', 'Customer portal', 2),
  ('list-website-purpose-3', 'list-website-purpose', 'Web application', 3),
  ('list-website-purpose-4', 'list-website-purpose', 'Landing page', 4),
  ('list-website-purpose-5', 'list-website-purpose', 'Redirect', 5),
  ('list-website-purpose-6', 'list-website-purpose', 'Domain only', 6);

