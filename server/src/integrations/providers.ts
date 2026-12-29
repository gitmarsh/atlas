/* The eight core integrations. A provider describes how to authenticate, what it can pull,
   and which Atlas record kinds that maps onto. Adapters live in ./adapters/<code>.ts.

   Auth kinds:
     apiKey       one secret sent in a header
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
    auth: { kind: 'apiKey', fields: [{ key: 'apiKey', label: 'API key', secret: true }] },
    syncs: [
      { key: 'appliances', label: 'Appliances', kinds: ['appliance'], mapsTo: ['asset'] },
      { key: 'agents', label: 'Protected systems', kinds: ['protected-agent'], mapsTo: ['asset'] },
      { key: 'backup-status', label: 'Backup status', kinds: ['backup-status'], mapsTo: ['asset'] },
    ],
    layoutId: 'backup-appliances',
    docs: 'https://help.datto.com/',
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
    docs: 'https://www.getslide.com/',
  },
  {
    code: 'meraki', name: 'Meraki', category: 'networking',
    blurb: 'Pull organizations, networks and devices from Cisco Meraki Dashboard.',
    baseUrl: 'https://api.meraki.cua.io/api/v1',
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
    blurb: 'Pull organizations, devices and software from the NinjaOne API.',
    baseUrl: 'https://eu.ninjarmm.com',
    auth: { kind: 'clientSecret', fields: [
      { key: 'clientId', label: 'Client ID' },
      { key: 'clientSecret', label: 'Client secret', secret: true },
    ] },
    syncs: [
      { key: 'organizations', label: 'Organizations', kinds: ['organization'], mapsTo: ['company'] },
      { key: 'devices', label: 'Devices', kinds: ['device'], mapsTo: ['asset'] },
      { key: 'software', label: 'Software inventory', kinds: ['software'], mapsTo: ['asset'] },
    ],
    layoutId: 'computer-assets',
    docs: 'https://developer.ninjarmm.com/',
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
      { key: 'subscriptions', label: 'Subscriptions', kinds: ['subscription', 'license'], mapsTo: ['asset', 'article'] },
    ],
    layoutId: 'contracts-slas',
    docs: 'https://pax8.com/developers/',
  },
  {
    code: 'bitwarden', name: 'Bitwarden', category: 'secrets',
    blurb: 'Pull organization collections and items as password records; secrets stay in Bitwarden unless copied.',
    baseUrl: 'https://api.bitwarden.com',
    auth: { kind: 'clientSecret', fields: [
      { key: 'clientId', label: 'Organization API client ID' },
      { key: 'clientSecret', label: 'Organization API client secret', secret: true },
    ] },
    syncs: [
      { key: 'collections', label: 'Collections', kinds: ['collection'], mapsTo: ['article'] },
      { key: 'items', label: 'Items', kinds: ['item'], mapsTo: ['password'] },
    ],
    docs: 'https://bitwarden.com/help/public-api/',
  },
];

export const CORE_CODES = PROVIDERS.map((p) => p.code);

export function providerByCode(code: string): Provider | undefined {
  return PROVIDERS.find((p) => p.code === code);
}
