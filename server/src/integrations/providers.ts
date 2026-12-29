/* The eight core integrations. A provider describes how to authenticate, what it can pull,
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
  mapsTo: ('company' | 'asset' | 'password' | 'article')[];
}

export interface Provider {
  code: string;
  name: string;
  category: 'backup' | 'networking' | 'identity' | 'rmm' | 'distribution' | 'secrets';
  blurb: string;
  /** Default API base; `config.baseUrl` overrides it for regional / self-hosted tenants. */
  baseUrl: string;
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
    blurb: 'Pull Datto SIRIS / ALTO appliances, protected agents and backup status per client.',
    baseUrl: 'https://api.datto.com',
    auth: { kind: 'apiKey', fields: [{ key: 'publicKey', label: 'Public API key' }, { key: 'secretKey', label: 'Secret API key', secret: true }] },
    syncs: [
      { key: 'appliances', label: 'Appliances', kinds: ['appliance'], mapsTo: ['asset'] },
      { key: 'agents', label: 'Protected systems and backup status', kinds: ['protected-agent'], mapsTo: ['asset'] },
    ],
    layoutId: 'backup-appliances',
    docs: 'https://continuity.datto.com/help/Content/kb/siris-alto-nas/360016394931.html',
  },
  {
    code: 'slide-bcdr', name: 'Slide BCDR', category: 'backup',
    blurb: 'Pull Slide Box appliances, protected systems and backup health.',
    baseUrl: 'https://api.slide.tech',
    auth: { kind: 'apiKey', fields: [{ key: 'apiKey', label: 'API key', secret: true }] },
    syncs: [
      { key: 'appliances', label: 'Slide Boxes', kinds: ['appliance'], mapsTo: ['asset'] },
      { key: 'protected', label: 'Protected systems', kinds: ['protected-system'], mapsTo: ['asset'] },
    ],
    layoutId: 'backup-appliances',
    docs: 'https://docs.slide.tech/api/',
  },
  {
    code: 'meraki', name: 'Meraki', category: 'networking',
    blurb: 'Pull organizations, networks and devices from Cisco Meraki Dashboard.',
    baseUrl: 'https://api.meraki.com/api/v1',
    auth: { kind: 'apiKey', fields: [{ key: 'apiKey', label: 'Dashboard API key', secret: true }] },
    syncs: [
      { key: 'organizations', label: 'Organizations', kinds: ['organization'], mapsTo: ['company'] },
      { key: 'networks', label: 'Networks', kinds: ['network'], mapsTo: ['asset'] },
      { key: 'devices', label: 'Devices', kinds: ['device'], mapsTo: ['asset'] },
    ],
    layoutId: 'network-devices',
    docs: 'https://developer.cisco.com/meraki/api-v1/!',
  },
  {
    code: 'microsoft-365', name: 'Microsoft 365', category: 'identity',
    blurb: 'Pull tenant users, licenses and mailboxes from Microsoft Graph.',
    baseUrl: 'https://graph.microsoft.com/v1.0',
    auth: { kind: 'clientSecret', fields: [
      { key: 'tenantId', label: 'Tenant ID' },
      { key: 'clientId', label: 'Client (app) ID' },
      { key: 'clientSecret', label: 'Client secret', secret: true },
    ] },
    syncs: [
      { key: 'organization', label: 'Organization', kinds: ['organization'], mapsTo: ['company'] },
      { key: 'users', label: 'Users and licenses', kinds: ['user', 'license'], mapsTo: ['asset', 'article'] },
      { key: 'mailboxes', label: 'Mailboxes', kinds: ['mailbox'], mapsTo: ['asset'] },
    ],
    docs: 'https://learn.microsoft.com/graph/api/',
  },
  {
    code: 'azure', name: 'Azure', category: 'identity',
    blurb: 'Pull subscriptions, resource groups and virtual machines from Azure Resource Manager.',
    baseUrl: 'https://management.azure.com',
    auth: { kind: 'clientSecret', fields: [
      { key: 'tenantId', label: 'Tenant ID' },
      { key: 'clientId', label: 'Client (app) ID' },
      { key: 'clientSecret', label: 'Client secret', secret: true },
    ] },
    syncs: [
      { key: 'subscriptions', label: 'Subscriptions', kinds: ['subscription'], mapsTo: ['company'] },
      { key: 'vms', label: 'Virtual machines', kinds: ['virtual-machine'], mapsTo: ['asset'] },
    ],
    layoutId: 'virtual-machines',
    docs: 'https://learn.microsoft.com/rest/api/azure/',
  },
  {
    code: 'ninjaone', name: 'NinjaOne', category: 'rmm',
    blurb: 'Turn devices into assets with hardware, operating system, network, disk, user and warranty details.',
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
    ],
    layoutId: 'computer-assets',
    docs: 'https://app.ninjarmm.com/apidocs-beta/',
  },
  {
    code: 'pax8', name: 'Pax8', category: 'distribution',
    blurb: 'Pull companies, subscriptions and licensing from the Pax8 marketplace.',
    baseUrl: 'https://api.pax8.com',
    auth: { kind: 'clientSecret', fields: [
      { key: 'clientId', label: 'Client ID' },
      { key: 'clientSecret', label: 'Client secret', secret: true },
    ] },
    syncs: [
      { key: 'companies', label: 'Companies', kinds: ['company'], mapsTo: ['company'] },
      { key: 'subscriptions', label: 'Subscriptions', kinds: ['subscription'], mapsTo: ['asset', 'article'] },
    ],
    layoutId: 'contracts-slas',
    docs: 'https://devx.pax8.com/',
  },
  {
    code: 'bitwarden', name: 'Bitwarden', category: 'secrets',
    blurb: 'Keep client passwords in step with Bitwarden or Vaultwarden, per collection or folder.',
    baseUrl: 'https://vault.bitwarden.com',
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
