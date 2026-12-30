/* CIPP, the CyberDrain Improved Partner Portal (https://docs.cipp.app/api-documentation): one connection for all
   Microsoft 365 tenants of an MSP. Read only.

   CIPP collects most of it once a night, and /api/ListDBCache hands that out in one go without asking Microsoft again.
   What is not in there, or older than a few days, is asked live. Only tenants with a client are read. A tenant that
   does not answer leaves its assets as they are; the rest still arrives, and the run says what was missing. */
import { fetchJson } from '../http.js';
import type { Device } from '../asset-sync.js';
import { contextFor, type IntegrationRow } from '../runner.js';
import { sources } from '../sources.js';
import { ConnectError, type Adapter, type ConnectContext } from '../types.js';
import type { DB } from '../../db.js';
import { dateOf, fact, facts, finish, LAYOUTS, msOf, source, text, type Row } from './assets.js';
import { COMPUTER, MOBILE, model, serial, size, memory } from './ninjaone-devices.js';
import { bearer, clientCredentialsToken } from './oauth.js';

const CIPP = 'CIPP', M365 = 'Microsoft 365', INTUNE = 'Intune', DAY = 86400e3;
/** Data CIPP collected longer ago than this is asked live instead. */
const STALE_DAYS = 3;
/** Devices that have not been in touch for this long are not imported anew. */
const LOST_DAYS = 90;
const AT_ONCE = 4;
/** Live answers for a large tenant take a while; CIPP itself allows ten minutes. */
const TIMEOUT_MS = 180_000;

/* ---------- talking to CIPP ---------- */

async function get(ctx: ConnectContext, endpoint: string, query: Record<string, string> = {}): Promise<Row[]> {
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
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]);
const rowsOf = (v: unknown) => arr(v).filter((r): r is Row => !!r && typeof r === 'object');

interface Tenant { id: string; domain: string; initial: string; name: string }
async function tenants(ctx: ConnectContext): Promise<Tenant[]> {
  return (await get(ctx, 'ListTenants')).filter((t) => text(t.customerId) && text(t.defaultDomainName) && t.customerId !== 'AllTenants')
    .map((t) => ({ id: text(t.customerId), domain: text(t.defaultDomainName), initial: text(t.initialDomainName), name: text(t.displayName) || text(t.defaultDomainName) }));
}

/** What the nightly collection has: rows and age, by tenant and collection. Empty on a CIPP that is too old for it. */
type Cache = Map<string, { count: number; at: number }>;
const cacheKey = (domain: string, type: string) => `${domain}|${type}`.toLowerCase();
async function cached(ctx: ConnectContext): Promise<Cache> {
  try {
    return new Map((await get(ctx, 'ListDBCache', { tenantFilter: 'AllTenants', countsOnly: 'true' })).map((r) => [cacheKey(text(r.Tenant), text(r.Type)), { count: Number(r.Count) || 0, at: msOf(r.LastRefresh) || Date.now() }]));
  } catch (e) {
    if (e instanceof ConnectError && e.status === 429) throw e; // asking live instead would only make it worse
    return new Map();
  }
}

/** The collections in use: the fields to keep, and the endpoint that asks live. */
const COLLECTIONS = {
  Users: ['ListUsers', 'id,displayName,userPrincipalName,mail,jobTitle,department,officeLocation,mobilePhone,businessPhones,userType,accountEnabled,assignedLicenses,createdDateTime,manager'],
  LicenseOverview: ['ListLicenses', 'License,skuId,CountUsed,TotalLicenses,TermInfo'],
  ManagedDevices: ['ListDevices', 'id,deviceName,operatingSystem,osVersion,serialNumber,manufacturer,model,userDisplayName,userPrincipalName,complianceState,isEncrypted,managedDeviceOwnerType,enrolledDateTime,lastSyncDateTime,wiFiMacAddress,ethernetMacAddress,totalStorageSpaceInBytes,physicalMemoryInBytes,imei,phoneNumber,subscriberCarrier'],
  MFAState: ['ListMFAUsers', 'UPN,DisplayName,AccountEnabled,isLicensed,MFARegistration,MFAMethods,CoveredByCA,CoveredBySD,PerUser,IsAdmin'],
  Domains: ['ListDomains', 'id'],
  Organization: ['ListTenantDetails', 'id,createdDateTime,onPremisesSyncEnabled,onPremisesLastSyncDateTime'],
  Mailboxes: ['', 'displayName,primarySmtpAddress,recipientTypeDetails'],
  SecureScore: ['', 'currentScore,maxScore,createdDateTime'],
} as const;
type Collection = keyof typeof COLLECTIONS;
const WORDS: Record<Collection, string> = { Users: 'people', LicenseOverview: 'licenses', ManagedDevices: 'devices', MFAState: 'multi-factor state', Domains: 'domains', Organization: 'directory details', Mailboxes: 'shared mailboxes', SecureScore: 'secure score' };

async function load(ctx: ConnectContext, cache: Cache, t: Tenant, type: Collection): Promise<Row[]> {
  const [live, select] = COLLECTIONS[type], hit = cache.get(cacheKey(t.domain, type));
  // A tenant without people means that collecting them failed; without devices it may simply have none.
  const usable = hit && Date.now() - hit.at < STALE_DAYS * DAY && (hit.count > 0 || type !== 'Users');
  if (usable) return hit.count ? get(ctx, 'ListDBCache', { tenantFilter: t.domain, type, select, ...(type === 'SecureScore' ? { latestOnly: 'true' } : {}) }) : [];
  return live ? get(ctx, live, { tenantFilter: t.domain }) : [];
}

/* ---------- what it means in Atlas ---------- */

/** Free products everybody can add. They come with thousands of "seats" and would only be noise. */
const isFree = (name: string, seats: number) => seats >= 10_000 || /\b(free|viral|exploratory|adhoc)\b|store for business/i.test(name);
const METHODS: Record<string, string> = {
  microsoftauthenticatorpush: 'Authenticator app', microsoftauthenticatorpasswordless: 'Authenticator app, passwordless', softwareonetimepasscode: 'Authenticator code', hardwareonetimepasscode: 'Hardware token',
  mobilephone: 'Phone', alternatemobilephone: 'Phone', officephone: 'Office phone', windowshelloforbusiness: 'Windows Hello', fido2securitykey: 'Security key', passkeydevicebound: 'Passkey', passkeydeviceboundauthenticator: 'Passkey', passkeydeviceboundwindowshello: 'Windows Hello', email: 'Email', temporaryaccesspass: '',
};
const isTrue = (v: unknown) => v === true || /^true$/i.test(text(v));
function mfa(m: Row | undefined): { state: string; by: string } {
  if (!m) return { state: '', by: '' };
  const methods = [...new Set(arr(m.MFAMethods).map(text).filter(Boolean).map((x) => METHODS[x.toLowerCase()] ?? x))].filter(Boolean);
  const registered = m.MFARegistration === null || m.MFARegistration === undefined || m.MFARegistration === '' ? '' : isTrue(m.MFARegistration) ? `Registered${methods.length ? `: ${methods.join(', ')}` : ''}` : 'Not registered';
  const ca = text(m.CoveredByCA), by = [/^enforced/i.test(ca) ? `Conditional Access${/specific/i.test(ca) ? ' (some apps)' : ''}` : '', isTrue(m.CoveredBySD) ? 'Security defaults' : '', /^(enforced|enabled)$/i.test(text(m.PerUser)) ? 'Per user' : ''].filter(Boolean);
  return { state: registered, by: by.join(', ') || (/^not enforced$/i.test(ca) ? 'Nothing' : '') };
}

function people(t: Tenant, users: Row[], names: Map<string, string>, state: Map<string, Row>): Device[] {
  return users.filter((u) => text(u.id) && !/^guest$/i.test(text(u.userType))).map((u) => {
    const upn = text(u.userPrincipalName), mail = text(u.mail) || upn, licenses = [...new Set(rowsOf(u.assignedLicenses).map((l) => names.get(text(l.skuId).toLowerCase()) ?? ''))].filter(Boolean).sort(), m = state.get(upn.toLowerCase()), secured = mfa(m);
    return {
      id: `${t.id}:user:${text(u.id)}`, sourceId: t.id, name: text(u.displayName) || upn, layout: LAYOUTS.person, serial: '', same: { label: 'Email Address', value: mail }, names: [],
      importable: u.accountEnabled === true && licenses.length > 0, // not shared mailboxes and leavers
      facts: [
        fact('', 'Status', u.accountEnabled === false ? 'Disabled' : 'Active'), ...facts('', { Title: text(u.jobTitle), Department: text(u.department), 'Email Address': mail, 'Office Phone number (DID)': text(arr(u.businessPhones)[0]), 'Cell Phone Number': text(u.mobilePhone) }),
        ...facts(M365, { 'Sign-in name': upn, 'Microsoft 365 licenses': licenses.join(', '), Office: text(u.officeLocation), Manager: text((u.manager as Row | null)?.displayName), 'Multi-factor sign-in': secured.state, 'Multi-factor required by': secured.by, Administrator: m ? (isTrue(m.IsAdmin) ? 'Yes' : 'No') : '' }),
        fact(M365, 'Account created', dateOf(u.createdDateTime), { type: 'date' }),
      ],
    };
  });
}

function licenses(t: Tenant, list: Row[]): Device[] {
  return list.filter((l) => text(l.skuId) && text(l.License)).map((l) => {
    const name = text(l.License), seats = Number(l.TotalLicenses) || 0, terms = rowsOf(l.TermInfo).filter((x) => !/deleted|suspended/i.test(text(x.Status)));
    const ends = terms.map((x) => dateOf(x.NextLifecycle)).filter((d) => d && d >= dateOf(Date.now())).sort()[0] ?? '';
    return {
      id: `${t.id}:sku:${text(l.skuId)}`, sourceId: t.id, name, layout: LAYOUTS.license, serial: '', same: { label: 'Software / Product', value: name }, names: [], importable: seats > 0 && !isFree(name, seats),
      facts: [
        ...facts('', { 'Software / Product': name, 'License Type': [...new Set(terms.map((x) => text(x.Term)).filter((x) => x && !/unknown/i.test(x)))].join(', '), 'Seats Purchased': String(seats), Vendor: 'Microsoft' }),
        fact('', 'Seats Used', text(l.CountUsed), { volatile: true }), fact('', 'Renewal Date', ends, { type: 'date', expiry: true }),
      ],
    };
  });
}

const mac = (v: unknown) => { const s = text(v).replace(/[^0-9a-f]/gi, '').toUpperCase(); return s.length === 12 && !/^0+$/.test(s) ? s.match(/../g)!.join(':') : ''; };
const COMPLIANCE: Record<string, string> = { compliant: 'Compliant', noncompliant: 'Not compliant', ingraceperiod: 'In grace period', conflict: 'Conflict', error: 'Error', configmanager: 'Managed by Configuration Manager' };
function devices(t: Tenant, list: Row[]): Device[] {
  return list.filter((d) => text(d.id)).map((d) => {
    const mobile = /ios|ipad|android/i.test(text(d.operatingSystem)), personal = /personal/i.test(text(d.managedDeviceOwnerType)), sn = serial(d.serialNumber), HW = 'Hardware', OS = 'Operating system details', USE = 'Assignment', name = text(d.deviceName) || model({ manufacturer: text(d.manufacturer), model: text(d.model) }) || `Device ${text(d.id).slice(0, 8)}`;
    return {
      id: `${t.id}:device:${text(d.id)}`, sourceId: t.id, name, layout: mobile ? MOBILE : COMPUTER, serial: sn, names: [text(d.deviceName)],
      // The private phone of an employee is nobody's asset.
      importable: !(personal && mobile) && (!d.lastSyncDateTime || Date.now() - msOf(d.lastSyncDateTime) < LOST_DAYS * DAY),
      facts: [
        fact(HW, 'Model', model({ manufacturer: text(d.manufacturer), model: text(d.model) }), { aliases: ['Make / Model', 'Make/Model'] }), fact(HW, 'Service tag', sn, { aliases: ['Serial number'] }),
        fact(HW, 'Memory', memory(Number(d.physicalMemoryInBytes)), { aliases: ['RAM'] }), fact(HW, 'Hard drive size', size(Number(d.totalStorageSpaceInBytes)), { aliases: ['Storage'] }),
        fact(OS, 'Operating system', text(d.operatingSystem)), fact(OS, 'OS version', text(d.osVersion)), fact('Network', 'MAC address', [mac(d.ethernetMacAddress), mac(d.wiFiMacAddress)].filter(Boolean).join(', ')),
        fact(USE, 'Assigned to', text(d.userDisplayName) || text(d.userPrincipalName), { aliases: ['Assigned User'] }),
        ...(mobile ? facts(USE, { 'Phone Number': text(d.phoneNumber), IMEI: text(d.imei), Carrier: text(d.subscriberCarrier), 'MDM Enrolled': 'Yes' }) : []),
        ...facts(INTUNE, { 'Intune compliance': COMPLIANCE[text(d.complianceState).toLowerCase()] ?? '', 'Disk encryption': typeof d.isEncrypted === 'boolean' ? (d.isEncrypted ? 'On' : 'Off') : '', Ownership: personal ? 'Personal' : /company|corporate/i.test(text(d.managedDeviceOwnerType)) ? 'Company' : '' }),
        fact(INTUNE, 'Added to Intune', dateOf(d.enrolledDateTime), { type: 'date' }), fact(INTUNE, 'Last Intune contact', dateOf(d.lastSyncDateTime), { volatile: true }),
        fact(INTUNE, 'Intune link', `https://intune.microsoft.com/${t.domain}#view/Microsoft_Intune_Devices/DeviceSettingsMenuBlade/~/overview/mdmDeviceId/${encodeURIComponent(text(d.id))}`, { type: 'url' }),
      ],
    };
  });
}

/** The tenant itself: what somebody needs to know before opening an admin center. */
function tenantAsset(t: Tenant, got: Partial<Record<Collection, Row[]>>): Device {
  const org = got.Organization?.[0], score = got.SecureScore?.[0], staff = (got.MFAState ?? []).filter((m) => isTrue(m.AccountEnabled) && isTrue(m.isLicensed)), known = staff.filter((m) => m.MFARegistration !== null && m.MFARegistration !== undefined), ok = known.filter((m) => isTrue(m.MFARegistration)).length;
  const lines = (list: string[]) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b)).join('\n'), long = { type: 'textarea' as const, wide: true };
  const sync = !org ? '' : isTrue(org.onPremisesSyncEnabled) ? `From Active Directory${dateOf(org.onPremisesLastSyncDateTime) ? `, last ${dateOf(org.onPremisesLastSyncDateTime)}` : ''}` : 'Cloud only';
  const org365 = encodeURIComponent(t.initial || t.domain), url = { type: 'url' as const };
  return {
    id: `${t.id}:tenant`, sourceId: t.id, name: `Microsoft 365 (${t.domain})`, layout: LAYOUTS.cloud, serial: '', same: { label: 'Account / Tenant ID', value: t.id }, names: [], importable: true,
    facts: [
      ...facts('', { Provider: M365, 'Account / Tenant ID': t.id, 'Account Name': t.name }), fact('', 'MFA Enabled', known.length ? (ok === known.length ? 'Yes' : 'No') : '', { volatile: true }),
      ...facts(M365, { 'Default domain': t.domain, 'Initial domain': t.initial }), fact(M365, 'Domains', lines((got.Domains ?? []).map((d) => text(d.id))), long), fact(M365, 'Directory sync', sync, { volatile: true }), fact(M365, 'Tenant created', dateOf(org?.createdDateTime), { type: 'date' }),
      fact(M365, 'Administrators', lines((got.MFAState ?? []).filter((m) => isTrue(m.IsAdmin) && isTrue(m.AccountEnabled)).map((m) => { const s = mfa(m).state; return `${text(m.DisplayName) || text(m.UPN)} (${text(m.UPN)})${s === 'Not registered' ? ', no multi-factor' : ''}`; })), long),
      fact(M365, 'Shared mailboxes', lines((got.Mailboxes ?? []).filter((m) => text(m.recipientTypeDetails) === 'SharedMailbox').map((m) => `${text(m.displayName)} <${text(m.primarySmtpAddress)}>`)), long),
      fact(M365, 'Multi-factor registered', known.length ? `${ok} of ${known.length} licensed people` : '', { volatile: true }), fact(M365, 'Secure Score', score && Number(score.maxScore) > 0 ? `${Math.round((Number(score.currentScore) / Number(score.maxScore)) * 100)}%` : '', { volatile: true }),
      fact('Admin centers', 'Microsoft 365 admin', `https://admin.cloud.microsoft/?delegatedOrg=${org365}`, url), fact('Admin centers', 'Exchange admin', `https://admin.cloud.microsoft/exchange?delegatedOrg=${org365}`, url), fact('Admin centers', 'Entra admin', `https://entra.microsoft.com/${t.domain}`, url),
      fact('Admin centers', 'Intune admin', `https://intune.microsoft.com/${t.domain}`, url), fact('Admin centers', 'Security admin', `https://security.microsoft.com/?tid=${t.id}`, url),
    ],
  };
}

/* ---------- the sync ---------- */

async function eachOf<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => { for (let x = queue.shift(); x !== undefined; x = queue.shift()) await work(x); }));
}
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

async function sync(db: DB, row: IntegrationRow) {
  const ctx = contextFor(row), all = await tenants(ctx), cache = await cached(ctx), clients = new Map(sources(db, row.id).map((s) => [s.external_id, s.client_id]));
  const mine = all.filter((t) => clients.get(t.id) ?? row.company_id), out: Device[] = [], missing = new Map<Collection, { names: string[]; why: string }>(), unread = new Set<string>();
  await eachOf(mine, async (t) => {
    const got: Partial<Record<Collection, Row[]>> = {};
    for (const type of Object.keys(COLLECTIONS) as Collection[]) {
      try { got[type] = await load(ctx, cache, t, type); } catch (e) {
        if (!(e instanceof ConnectError) || e.status === 401 || e.status === 429) throw e; // the same for every tenant
        const m = missing.get(type) ?? { names: [], why: e.message }; m.names.push(t.name); missing.set(type, m);
      }
    }
    const names = new Map((got.LicenseOverview ?? []).filter((l) => !isFree(text(l.License), Number(l.TotalLicenses) || 0)).map((l) => [text(l.skuId).toLowerCase(), text(l.License)]));
    // Without the license names nobody counts as licensed, so the people wait for the next run as well.
    if (got.Users && got.LicenseOverview) out.push(...people(t, got.Users, names, new Map((got.MFAState ?? []).map((m) => [text(m.UPN).toLowerCase(), m])))); else unread.add(`${t.id}:user:`);
    if (got.LicenseOverview) out.push(...licenses(t, got.LicenseOverview)); else unread.add(`${t.id}:sku:`);
    if (got.ManagedDevices) out.push(...devices(t, got.ManagedDevices)); else unread.add(`${t.id}:device:`);
    out.push(tenantAsset(t, got));
  });
  const core = (['Users', 'LicenseOverview', 'ManagedDevices'] as const).map((k) => missing.get(k));
  if (mine.length && core.every((m) => m?.names.length === mine.length)) throw new ConnectError(core[0]!.why);

  const read = new Set(mine.map((t) => t.id)), known = new Set(all.map((t) => t.id)), waiting = all.length - mine.length;
  const notes = [waiting ? `${many(waiting, 'tenant')} not mapped to a client` : '', ...[...missing].map(([type, m]) => `${WORDS[type]} unavailable for ${m.names.length > 3 ? many(m.names.length, 'tenant') : m.names.join(', ')} (${m.why})`)].filter(Boolean);
  const counted = all.map((t) => ({ ...source(t.id, t.name), items: (['Users', 'ManagedDevices', 'LicenseOverview'] as const).reduce((n, type) => n + (cache.get(cacheKey(t.domain, type))?.count ?? 0), 0) }));
  // Left alone: tenants without a client, and parts that did not answer. A tenant that left CIPP is marked as gone.
  return finish(db, row, CIPP, counted, out, notes, (id) => { const t = id.split(':')[0]!; return (known.has(t) && !read.has(t)) || [...unread].some((p) => id.startsWith(p)); });
}

const cipp: Adapter = {
  async test(ctx) {
    if (!(await tenants(ctx)).length) throw new ConnectError('Connected, but this API client sees no tenants. Check its role in CIPP');
  },
  sync: async (db, row, key) => (key === 'assets' ? sync(db, row) : null),
  pull: async () => [],
};
export default cipp;
