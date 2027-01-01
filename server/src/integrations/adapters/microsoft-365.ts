/* Microsoft Graph (app registration, application permissions: User.Read.All, Organization.Read.All). */
import type { Device } from '../asset-sync.js';
import { contextFor } from '../runner.js';
import type { Adapter, ConnectContext } from '../types.js';
import { comma, dateOf, fact, facts, finish, known, LAYOUTS, optional, source, text, type Row } from './assets.js';
import { PRODUCTS } from './microsoft-products.js';
import { bearer, microsoftToken } from './oauth.js';
import { microsoftList } from './paging.js';

const list = async (ctx: ConnectContext, path: string, query: Record<string, string> = {}) => microsoftList(ctx.baseUrl, path, bearer(await microsoftToken(ctx)), query) as Promise<Row[]>;

const M = 'Microsoft 365';
/** Microsoft's product codes as people know them; an unknown one stays readable. */
const product = (code: string) => PRODUCTS[code.toUpperCase().replace(/\s/g, '')] ?? code.replace(/_/g, ' ');
/** Free products everybody can add. They come with thousands of "seats" and would only be noise. */
export const isFree = (name: string, seats: number) => seats >= 10_000 || /\b(free|viral|exploratory|adhoc|vtrial)\b|store for business|^microsoft stream$|power ?apps for developer/i.test(name);
const STATES: Record<string, string> = { enabled: 'Active', warning: 'In the grace period, not renewed', suspended: 'Suspended', lockedout: 'Cancelled', deleted: 'Deleted' };

const long = { type: 'textarea' as const, wide: true };
/** A tenant as Graph describes it (`organization`), also when CIPP hands it on. A property that is not in the answer says nothing. */
export function orgFacts(org: Row): Device['facts'] {
  const has = (key: string) => (org[key] === undefined ? fact : known), all = (key: string) => [org[key] ?? []].flat().map(text).filter(Boolean).join(', '), synced = /^true$/i.test(String(org.onPremisesSyncEnabled)), last = dateOf(org.onPremisesLastSyncDateTime);
  return [
    fact(M, 'Directory sync', synced ? `From Active Directory${last ? `, last ${last}` : ''}` : 'Cloud only', { volatile: true }), fact(M, 'Tenant created', dateOf(org.createdDateTime), { type: 'date' }),
    has('technicalNotificationMails')(M, 'Technical contact', all('technicalNotificationMails')), has('securityComplianceNotificationMails')(M, 'Security contact', all('securityComplianceNotificationMails')), has('businessPhones')(M, 'Phone number', all('businessPhones')),
    has('street')(M, 'Address', comma(text(org.street), text(org.city), `${text(org.state)} ${text(org.postalCode)}`.trim(), text(org.countryLetterCode))),
  ];
}
/** The record of a tenant. Microsoft 365 and CIPP write the same labels, so with both there is one record. */
export function tenantRecord(o: { id: string; tenant: string; name: string; domain: string; initial: string; domains: string[] | undefined; more: Device['facts'] }): Device {
  const org = encodeURIComponent(o.initial || o.domain), at = encodeURIComponent(o.domain), url = { type: 'url' as const };
  return {
    id: o.id, sourceId: o.tenant, name: `Microsoft 365 (${o.domain})`, layout: LAYOUTS.cloud, serial: '', same: { label: 'Account / Tenant ID', value: o.tenant }, names: [], importable: true,
    facts: [
      ...facts('', { Provider: M, 'Account / Tenant ID': o.tenant, 'Account Name': o.name }), ...facts(M, { 'Default domain': o.domain, 'Initial domain': o.initial }), fact(M, 'Domains', [...new Set(o.domains ?? [])].sort((a, b) => a.localeCompare(b)).join('\n'), long), ...o.more,
      fact('Admin centers', 'Microsoft 365 admin', `https://admin.cloud.microsoft/?delegatedOrg=${org}`, url), fact('Admin centers', 'Exchange admin', exchangeAdmin(o.initial || o.domain), url), fact('Admin centers', 'Entra admin', `https://entra.microsoft.com/${at}`, url),
      fact('Admin centers', 'Intune admin', `https://intune.microsoft.com/${at}`, url), fact('Admin centers', 'Security admin', `https://security.microsoft.com/?tid=${encodeURIComponent(o.tenant)}`, url),
    ],
  };
}
export const exchangeAdmin = (domain: string) => `https://admin.cloud.microsoft/exchange?delegatedOrg=${encodeURIComponent(domain)}`;

const m365: Adapter = {
  /** One connection is one tenant: itself, its people and its licenses. */
  async sync(db, row, key) {
    if (key !== 'assets') return null;
    const ctx = contextFor(row), notes: string[] = [], today = dateOf(Date.now());
    const [org = {}] = await list(ctx, '/organization', { $select: 'id,displayName,verifiedDomains,createdDateTime,onPremisesSyncEnabled,onPremisesLastSyncDateTime,technicalNotificationMails,securityComplianceNotificationMails,businessPhones,street,city,state,postalCode,countryLetterCode' });
    const skus = await list(ctx, '/subscribedSkus'), terms = await optional(notes)<Row[] | null>('renewal dates', () => list(ctx, '/directory/subscriptions'), null), tenant = String(org.id ?? 'tenant');
    // Expired licenses still work during the grace period, and then count as "warning".
    const products = new Map(skus.map((s) => { const code = text(s.skuPartNumber), name = product(code), seats = (Number(s.prepaidUnits?.enabled) || 0) + (Number(s.prepaidUnits?.warning) || 0); return [text(s.skuId), { sku: s, code, name, seats, free: isFree(name, seats) }]; }));
    const users = await list(ctx, '/users', { $select: 'id,displayName,userPrincipalName,mail,jobTitle,department,officeLocation,mobilePhone,businessPhones,userType,accountEnabled,assignedLicenses,createdDateTime', $top: '999' });
    const devices: Device[] = users.filter((u) => u.userType !== 'Guest').map((u) => {
      const licenses = [...new Set(((u.assignedLicenses ?? []) as Row[]).map((l) => products.get(text(l.skuId))).filter((p) => p && !p.free).map((p) => p!.name))].sort(), mail = text(u.mail) || text(u.userPrincipalName);
      return {
        id: `user:${u.id}`, sourceId: tenant, name: text(u.displayName) || text(u.userPrincipalName), layout: LAYOUTS.person, serial: '', same: { label: 'Email Address', value: mail }, names: [], importable: u.accountEnabled === true && licenses.length > 0, // not shared mailboxes and leavers
        facts: [
          fact('', 'Status', u.accountEnabled === false ? 'Disabled' : 'Active'), known('', 'Title', text(u.jobTitle)), known('', 'Department', text(u.department)), fact('', 'Email Address', mail), known('', 'Office Phone number (DID)', text(u.businessPhones?.[0])), known('', 'Cell Phone Number', text(u.mobilePhone)),
          fact(M, 'Sign-in name', text(u.userPrincipalName)), known(M, 'Microsoft 365 licenses', licenses.join(', ')), known(M, 'Office', text(u.officeLocation)), fact(M, 'Account created', dateOf(u.createdDateTime), { type: 'date' }),
        ],
      };
    });
    for (const [sku, { sku: s, code, name, seats, free }] of products) {
      // The day it moves to the next state unless renewed: for a trial or a suspended one that is not a renewal.
      const ends = terms?.filter((x) => text(x.skuId) === sku && x.isTrial !== true && /^enabled$/i.test(text(x.status))).map((x) => dateOf(x.nextLifecycleDateTime)).filter((d) => d >= today && d).sort()[0] ?? '';
      devices.push({ id: `sku:${sku}`, sourceId: tenant, name, layout: LAYOUTS.license, serial: '', same: { label: 'Software / Product', value: name }, names: [], importable: seats > 0 && !free, facts: [
        ...facts('', { 'Software / Product': name, 'License Type': code, 'Seats Purchased': String(seats), Vendor: 'Microsoft', 'License state': STATES[text(s.capabilityStatus).toLowerCase()] ?? '' }), fact('', 'Seats Used', text(s.consumedUnits), { volatile: true }), (terms ? known : fact)('', 'Renewal Date', ends, { type: 'date', expiry: true })] });
    }
    const domains = ((org.verifiedDomains ?? []) as Row[]), first = (flag: string) => text(domains.find((d) => d[flag] === true)?.name), main = first('isDefault') || text(domains[0]?.name);
    if (main) devices.push(tenantRecord({ id: 'tenant', tenant, name: text(org.displayName), domain: main, initial: first('isInitial'), domains: domains.map((d) => text(d.name)), more: orgFacts(org) }));
    return await finish(db, row, M, [source(tenant, org.displayName)], devices, notes);
  },
  async test(ctx) {
    await list(ctx, '/organization', { $select: 'id,displayName' });
  },
  pull: async () => [],
};
export default m365;
