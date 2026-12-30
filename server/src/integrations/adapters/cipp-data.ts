/* Reading from CIPP: its endpoints, its nightly collection, and what of it is asked live instead. */
import { fetchJson } from '../http.js';
import { ConnectError, type ConnectContext } from '../types.js';
import { msOf, text, type Row } from './assets.js';
import { bearer, clientCredentialsToken } from './oauth.js';

const DAY = 86400e3;
/** Data CIPP collected longer ago than this is asked live instead. */
const STALE_DAYS = 3;
/** Live answers for a large tenant take a while; CIPP itself allows ten minutes. */
const TIMEOUT_MS = 180_000;

export async function get(ctx: ConnectContext, endpoint: string, query: Record<string, string> = {}): Promise<Row[]> {
  const base = ctx.baseUrl.trim().replace(/\/+$/, '').replace(/\/api$/i, '');
  if (!/^https:\/\/[^\s/]+$/i.test(base)) throw new ConnectError('Enter the address of your CIPP, like https://cipp.example.com');
  const { tenantId = '', clientId = '' } = ctx.credentials;
  const token = await clientCredentialsToken(ctx, `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`, { scope: `api://${clientId}/.default` });
  let answer: unknown;
  try { answer = await fetchJson(`${base}/api/${endpoint}`, { headers: bearer(token), query, timeoutMs: TIMEOUT_MS }); } catch (e) {
    const status = e instanceof ConnectError ? e.status : undefined;
    if (status === 401) throw new ConnectError('CIPP did not accept this API client. Check in CIPP that it is enabled, and that “Save to Azure” was pressed afterwards', status);
    if (status === 403) throw new ConnectError(`The role of this API client in CIPP does not allow ${endpoint}`, status);
    // Microsoft's own refusal, handed through as a 500 with the answer as text inside of text.
    if (status === 500 && /forbidden|access.?denied|insufficient privileges/i.test((e as Error).message)) throw new ConnectError(endpoint === 'ListDevices' ? 'Microsoft refused: this tenant has no Intune license, or CIPP lacks the Intune rights there' : `Microsoft refused CIPP the rights for ${endpoint}`, status);
    if (status === 429) throw new ConnectError('CIPP is limiting this API client: too many requests, or its daily amount of data is used up', status);
    throw e;
  }
  // A sign-in page or the portal itself, answered by whatever is in front of the API.
  if (typeof answer === 'string') throw new ConnectError('This address answered with a web page. Use the API address that CIPP shows under Settings, Integrations, CIPP-API');
  const list = Array.isArray(answer) ? answer : answer && typeof answer === 'object' && 'Results' in answer ? (answer as { Results: unknown }).Results : answer;
  return arr(list).filter((r): r is Row => !!r && typeof r === 'object');
}
/** PowerShell writes a list of one as the thing itself. */
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]);
export const rowsOf = (v: unknown) => arr(v).filter((r): r is Row => !!r && typeof r === 'object');
export const isTrue = (v: unknown) => v === true || /^true$/i.test(text(v));

export interface Tenant { id: string; domain: string; initial: string; name: string }
export async function tenants(ctx: ConnectContext): Promise<Tenant[]> {
  return (await get(ctx, 'ListTenants')).filter((t) => text(t.customerId) && text(t.defaultDomainName) && t.customerId !== 'AllTenants')
    .map((t) => ({ id: text(t.customerId), domain: text(t.defaultDomainName), initial: text(t.initialDomainName), name: text(t.displayName) || text(t.defaultDomainName) }));
}

/** What the nightly collection has: rows and age, by tenant and collection. Empty on a CIPP that is too old for it. */
export type Cache = Map<string, { count: number; at: number }>;
export const cacheKey = (domain: string, type: string) => `${domain}|${type}`.toLowerCase();
export async function cached(ctx: ConnectContext): Promise<Cache> {
  try {
    return new Map((await get(ctx, 'ListDBCache', { tenantFilter: 'AllTenants', countsOnly: 'true' })).map((r) => [cacheKey(text(r.Tenant), text(r.Type)), { count: Number(r.Count) || 0, at: msOf(r.LastRefresh) || Date.now() }]));
  } catch (e) {
    if (e instanceof ConnectError && e.status === 429) throw e; // asking live instead would only make it worse
    return new Map();
  }
}

/** The collections in use: the endpoint that asks live ('' when there is none worth it), and the fields to keep. */
const COLLECTIONS = {
  Users: ['ListUsers', 'id,displayName,userPrincipalName,mail,jobTitle,department,officeLocation,mobilePhone,businessPhones,userType,accountEnabled,assignedLicenses,createdDateTime,manager'],
  LicenseOverview: ['ListLicenses', 'License,skuId,CountUsed,TotalLicenses,TermInfo'],
  ManagedDevices: ['ListDevices', 'id,deviceName,operatingSystem,osVersion,serialNumber,manufacturer,model,userDisplayName,userPrincipalName,complianceState,isEncrypted,managedDeviceOwnerType,enrolledDateTime,lastSyncDateTime,wiFiMacAddress,totalStorageSpaceInBytes,imei,phoneNumber,subscriberCarrier'],
  MFAState: ['ListMFAUsers', 'UPN,DisplayName,AccountEnabled,isLicensed,MFARegistration,MFAMethods,CoveredByCA,CoveredBySD,PerUser,IsAdmin'],
  Domains: ['ListDomains', 'id'],
  Organization: ['ListTenantDetails', 'id,createdDateTime,onPremisesSyncEnabled,onPremisesLastSyncDateTime,technicalNotificationMails,securityComplianceNotificationMails,businessPhones,street,city,state,postalCode,countryLetterCode'],
  SecureScore: ['ListSecureScore', 'currentScore,maxScore,createdDateTime'],
  Roles: ['', 'displayName,roleTemplateId,members'],
  SecurityDefaults: ['', 'isEnabled'],
  ConditionalAccessPolicies: ['', 'displayName,state,conditions,grantControls'],
  Apps: ['', 'appId,displayName,owners,passwordCredentials,keyCredentials'],
  ServicePrincipals: ['', 'appId,displayName,preferredSingleSignOnMode,notificationEmailAddresses,keyCredentials'],
  Mailboxes: ['ListMailboxes', 'displayName,primarySmtpAddress,recipientTypeDetails,ForwardingSmtpAddress,LitigationHoldEnabled,ArchiveEnabled'],
  ExoAcceptedDomains: ['', 'DomainName,DomainType,Default'],
  ExoInboundConnector: ['', 'Name,Enabled,SenderIPAddresses,TlsSenderCertificateName'],
  ExoOutboundConnector: ['', 'Name,Enabled,SmartHosts,TlsSettings,TlsDomain'],
  ExoTransportRules: ['', 'Name,State,Mode,Priority'],
} as const;
export type Collection = keyof typeof COLLECTIONS;
export type Got = Partial<Record<Collection, Row[]>>;
/** In this order, so that the mailboxes are known before what only matters with them. */
export const TYPES = Object.keys(COLLECTIONS) as Collection[];
export const WORDS: Record<Collection, string> = {
  Users: 'people', LicenseOverview: 'licenses', ManagedDevices: 'devices', MFAState: 'multi-factor state', Domains: 'domains', Organization: 'directory details', SecureScore: 'secure score', Roles: 'admin roles', SecurityDefaults: 'security defaults', ConditionalAccessPolicies: 'Conditional Access',
  Apps: 'app secrets', ServicePrincipals: 'single sign-on certificates', Mailboxes: 'mailboxes', ExoAcceptedDomains: 'mail domains', ExoInboundConnector: 'incoming mail connectors', ExoOutboundConnector: 'outgoing mail connectors', ExoTransportRules: 'transport rules',
};
/** Every tenant has these, so none at all means that collecting them failed. No devices may simply be none. */
const NEVER_EMPTY = new Set<Collection>(['Users', 'Roles', 'Organization', 'SecurityDefaults']);

/** Only name and dates of a secret or certificate: not the hint, not the key. */
const credentials = (kind: string, v: unknown) => rowsOf(v).map((c) => ({ kind, name: text(c.displayName), ends: text(c.endDateTime) }));
/** What is not needed goes before anything is kept in memory, above all what belongs to a secret. */
const KEEP: Partial<Record<Collection, (r: Row) => Row | null>> = {
  Roles: (r) => ({ ...r, members: rowsOf(r.members).map((m) => ({ id: m.id, displayName: m.displayName, userPrincipalName: m.userPrincipalName, type: m['@odata.type'] })) }),
  Apps: (r) => ({ appId: r.appId, displayName: r.displayName, owners: rowsOf(r.owners).map((o) => text(o.displayName) || text(o.userPrincipalName)).filter(Boolean), credentials: [...credentials('Secret', r.passwordCredentials), ...credentials('Certificate', r.keyCredentials)] }),
  ServicePrincipals: (r) => (/^saml$/i.test(text(r.preferredSingleSignOnMode)) ? { appId: r.appId, displayName: r.displayName, mails: arr(r.notificationEmailAddresses).map(text).filter(Boolean), credentials: credentials('Certificate', r.keyCredentials) } : null),
};

/** What each connection read last. CIPP collects once a night, so every other run in the day can do without asking again. */
const memory = new Map<string, Map<string, { count: number; at: number; rows: Row[] }>>();
export function remembered(ctx: ConnectContext, cache: Cache) {
  const mine = memory.get(ctx.id) ?? new Map<string, { count: number; at: number; rows: Row[] }>(); memory.set(ctx.id, mine);
  for (const k of mine.keys()) if (!cache.has(k)) mine.delete(k);
  return mine;
}

/** The rows of a collection; null when CIPP has not collected it lately and there is nothing to ask instead. */
export async function load(ctx: ConnectContext, cache: Cache, mine: ReturnType<typeof remembered>, t: Tenant, type: Collection): Promise<Row[] | null> {
  const [live, select] = COLLECTIONS[type], key = cacheKey(t.domain, type), hit = cache.get(key), latest = type === 'SecureScore';
  const trimmed = (rows: Row[]) => { const keep = KEEP[type]; return keep ? rows.flatMap((r) => keep(r) ?? []) : rows; };
  if (hit && Date.now() - hit.at < STALE_DAYS * DAY && (hit.count > 0 || !NEVER_EMPTY.has(type))) {
    if (!hit.count) return [];
    const old = mine.get(key); if (old && old.at === hit.at && old.count === hit.count) return old.rows;
    const rows = trimmed(await get(ctx, 'ListDBCache', { tenantFilter: t.domain, type, select, ...(latest ? { latestOnly: 'true' } : {}) }));
    mine.set(key, { ...hit, rows }); return rows;
  }
  return live ? trimmed(await get(ctx, live, { tenantFilter: t.domain, ...(latest ? { top: '1', select } : {}) })) : null;
}
