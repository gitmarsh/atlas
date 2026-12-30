/* The integrations. A provider describes how to authenticate, what it can pull,
   and which Atlas record kinds that maps onto. Adapters live in ./adapters/<code>.ts.

   Auth kinds:
     apiKey       an API key (or a public / secret pair) sent in the Authorization header
     clientSecret OAuth2 client credentials (tenant / issuer URL + client id + client secret)
     accessToken  a long-lived token sent as Bearer
   Field names ending in "secret" are stored encrypted; nothing else is. */
export type AuthKind = 'apiKey' | 'clientSecret' | 'accessToken';

export interface AuthField { key: string; label: string; secret?: boolean; placeholder?: string }

export interface Sync {
  /** Stable key used in runs and object kinds. */
  key: string;
  label: string;
  /** Provider object kinds this sync pulls. */
  kinds: string[];
  /** What the pulled objects become in Atlas once mapped. */
  mapsTo: ('company' | 'asset' | 'password' | 'article' | 'network' | 'script')[];
  /** Runs only when this setting of the connection is filled. */
  needs?: string;
}

export interface Provider {
  code: string;
  name: string;
  category: 'backup' | 'networking' | 'identity' | 'rmm' | 'distribution' | 'secrets' | 'monitoring';
  blurb: string;
  /** Default API base; `config.baseUrl` overrides it for regional / self-hosted tenants. '' when everybody has their own. */
  baseUrl: string;
  /** What such an address looks like. */
  address?: string;
  /** Other addresses to offer, for providers with regions. */
  regions?: { name: string; url: string }[];
  auth: { kind: AuthKind; fields: AuthField[] };
  syncs: Sync[];
  /** Suggested asset layout id for device-like objects (created on first sync if missing). */
  layoutId?: string;
  docs: string;
}

export const PROVIDERS: Provider[] = [
  {
    code: 'datto-bcdr', name: 'Datto BCDR', category: 'backup',
    blurb: 'Document SIRIS and ALTO appliances with their systems, alerts, offsite copies, service and warranty dates, plus SaaS Protection and direct-to-cloud backups.',
    baseUrl: 'https://api.datto.com',
    auth: { kind: 'apiKey', fields: [{ key: 'publicKey', label: 'Public API key' }, { key: 'secretKey', label: 'Secret API key', secret: true }] },
    syncs: [{ key: 'assets', label: 'Appliances, protected systems and cloud backups', kinds: [], mapsTo: ['asset'] }],
    layoutId: 'backup',
    docs: 'https://continuity.datto.com/help/Content/kb/siris-alto-nas/360016394931.html',
  },
  {
    code: 'slide-bcdr', name: 'Slide BCDR', category: 'backup',
    blurb: 'Document Slide Boxes with their systems, schedule, retention, alerts, network, subscription and recovery set-up, machines without a backup, plus Microsoft 365 backups.',
    baseUrl: 'https://api.slide.tech',
    auth: { kind: 'apiKey', fields: [{ key: 'apiKey', label: 'Account API token', secret: true, placeholder: '“Read only”; it ends after 90 days unless you choose longer' }] },
    syncs: [{ key: 'assets', label: 'Slide Boxes, protected systems and cloud backups', kinds: [], mapsTo: ['asset'] }],
    layoutId: 'backup',
    docs: 'https://docs.slide.tech/account/',
  },
  {
    code: 'meraki', name: 'Meraki', category: 'networking',
    blurb: 'Document firewalls, switches, access points, cameras and sensors with their set-up, end of support and licenses, and every network and VLAN with its gateway, DHCP and reserved addresses.',
    baseUrl: 'https://api.meraki.com/api/v1',
    auth: { kind: 'apiKey', fields: [{ key: 'apiKey', label: 'Dashboard API key', secret: true }] },
    syncs: [{ key: 'assets', label: 'Devices, set-up and licenses', kinds: [], mapsTo: ['asset'] }, { key: 'networks', label: 'Networks and VLANs', kinds: [], mapsTo: ['network'] }],
    layoutId: 'network-devices',
    docs: 'https://developer.cisco.com/meraki/api-v1/',
  },
  {
    code: 'cipp', name: 'CIPP', category: 'identity',
    blurb: 'Document all Microsoft 365 tenants with one connection: people, licenses, Intune devices, administrators, sign-in rules, email, and app secrets before they expire.',
    baseUrl: '', address: 'https://cipp.example.com',
    auth: { kind: 'clientSecret', fields: [
      { key: 'tenantId', label: 'Your own tenant ID' },
      { key: 'clientId', label: 'API client: application ID' },
      { key: 'clientSecret', label: 'API client: secret', secret: true },
    ] },
    syncs: [{ key: 'assets', label: 'Tenants, people, licenses, devices, email and app secrets', kinds: [], mapsTo: ['asset'] }],
    docs: 'https://docs.cipp.app/api-documentation/setup-and-authentication',
  },
  {
    code: 'microsoft-365', name: 'Microsoft 365', category: 'identity',
    blurb: 'Document one tenant with its people, licenses and renewal dates. With CIPP, one connection covers all of them.',
    baseUrl: 'https://graph.microsoft.com/v1.0',
    regions: [
      { name: 'Worldwide', url: 'https://graph.microsoft.com/v1.0' }, { name: 'US Government GCC High', url: 'https://graph.microsoft.us/v1.0' }, { name: 'US Government DoD', url: 'https://dod-graph.microsoft.us/v1.0' }, { name: 'China', url: 'https://microsoftgraph.chinacloudapi.cn/v1.0' },
    ],
    auth: { kind: 'clientSecret', fields: [
      { key: 'tenantId', label: 'Tenant ID' },
      { key: 'clientId', label: 'Client (app) ID' },
      { key: 'clientSecret', label: 'Client secret', secret: true },
    ] },
    syncs: [{ key: 'assets', label: 'Tenant, people and licenses', kinds: [], mapsTo: ['asset'] }],
    docs: 'https://learn.microsoft.com/graph/api/',
  },
  {
    code: 'azure', name: 'Azure', category: 'identity',
    blurb: 'Document subscriptions, virtual machines, VPN gateways, what Azure Backup protects, and every subnet with the machines in it.',
    baseUrl: 'https://management.azure.com',
    regions: [{ name: 'Worldwide', url: 'https://management.azure.com' }, { name: 'US Government', url: 'https://management.usgovcloudapi.net' }, { name: 'China', url: 'https://management.chinacloudapi.cn' }],
    auth: { kind: 'clientSecret', fields: [
      { key: 'tenantId', label: 'Tenant ID' },
      { key: 'clientId', label: 'Client (app) ID' },
      { key: 'clientSecret', label: 'Client secret', secret: true },
    ] },
    syncs: [{ key: 'assets', label: 'Subscriptions, machines, VPN and backup', kinds: [], mapsTo: ['asset'] }, { key: 'networks', label: 'Virtual networks', kinds: [], mapsTo: ['network'] }],
    layoutId: 'virtual-machines',
    docs: 'https://learn.microsoft.com/rest/api/azure/',
  },
  {
    code: 'ninjaone', name: 'NinjaOne', category: 'rmm',
    blurb: 'Turn devices into assets with hardware, operating system, network, disk, user and warranty details, and locations into records with their address. Keep documentation in step, one way or both ways.',
    baseUrl: 'https://app.ninjarmm.com',
    regions: [
      { name: 'United States', url: 'https://app.ninjarmm.com' }, { name: 'United States 2', url: 'https://us2.ninjarmm.com' }, { name: 'Europe', url: 'https://eu.ninjarmm.com' },
      { name: 'Canada', url: 'https://ca.ninjarmm.com' }, { name: 'Oceania', url: 'https://oc.ninjarmm.com' },
    ],
    auth: { kind: 'clientSecret', fields: [
      { key: 'clientId', label: 'Client ID' },
      { key: 'clientSecret', label: 'Client secret', secret: true },
    ] },
    syncs: [
      { key: 'devices', label: 'Organizations and devices', kinds: ['asset'], mapsTo: ['company', 'asset'] },
      { key: 'software', label: 'Software inventory', kinds: ['software'], mapsTo: ['asset'] },
      { key: 'contacts', label: 'Contacts', kinds: [], mapsTo: ['asset'], needs: 'contacts' },
      { key: 'fields', label: 'Custom fields', kinds: [], mapsTo: ['asset'], needs: 'fields' },
      { key: 'passwords', label: 'Passwords in custom fields', kinds: [], mapsTo: ['password'], needs: 'passwordFields' },
      { key: 'docs', label: 'Documentation', kinds: [], mapsTo: ['article', 'asset'], needs: 'docs' },
      { key: 'relations', label: 'Relationships', kinds: [], mapsTo: ['article', 'asset'], needs: 'docs' },
      { key: 'scripts', label: 'Scripts', kinds: [], mapsTo: ['script'], needs: 'scripts' },
    ],
    layoutId: 'computer-assets',
    docs: 'https://app.ninjarmm.com/apidocs-beta/',
  },
  {
    code: 'pax8', name: 'Pax8', category: 'distribution',
    blurb: 'Document what each client subscribes to: seats, cost and commitment dates.',
    baseUrl: 'https://api.pax8.com',
    auth: { kind: 'clientSecret', fields: [
      { key: 'clientId', label: 'Client ID' },
      { key: 'clientSecret', label: 'Client secret', secret: true },
    ] },
    syncs: [{ key: 'assets', label: 'Subscriptions', kinds: [], mapsTo: ['asset'] }],
    layoutId: 'licenses',
    docs: 'https://devx.pax8.com/',
  },
  {
    code: 'tempstick', name: 'Temp Stick', category: 'monitoring',
    blurb: 'Document temperature and humidity sensors: what they measure now, battery, limits, recent alerts and calibration.',
    baseUrl: 'https://tempstickapi.com/api/v1',
    auth: { kind: 'apiKey', fields: [{ key: 'apiKey', label: 'API key', secret: true }] },
    syncs: [{ key: 'assets', label: 'Sensors', kinds: [], mapsTo: ['asset'] }],
    layoutId: 'environment-sensors',
    docs: 'https://tempstickapi.com/docs/',
  },
  {
    code: 'bitwarden', name: 'Bitwarden', category: 'secrets',
    blurb: 'Keep client passwords in step with Bitwarden or Vaultwarden, one way or both, per collection or folder.',
    baseUrl: 'https://vault.bitwarden.com',
    regions: [{ name: 'United States', url: 'https://vault.bitwarden.com' }, { name: 'Europe', url: 'https://vault.bitwarden.eu' }],
    auth: { kind: 'clientSecret', fields: [
      { key: 'clientId', label: 'Personal API key: client ID', placeholder: 'user.…' },
      { key: 'clientSecret', label: 'Personal API key: client secret', secret: true },
      { key: 'masterPassword', label: 'Master password of that account', secret: true },
    ] },
    syncs: [
      { key: 'passwords', label: 'Passwords', kinds: ['password'], mapsTo: ['password'] },
    ],
    docs: 'https://bitwarden.com/help/personal-api-key/',
  },
];

export const CORE_CODES = PROVIDERS.map((p) => p.code);

export function providerByCode(code: string): Provider | undefined {
  return PROVIDERS.find((p) => p.code === code);
}
