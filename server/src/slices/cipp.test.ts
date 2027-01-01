/* CIPP against made-up answers. Endpoints, fields and habits follow CIPP's own API description (Config/openapi.json):
   lists come bare or as {Results}, a list of one may be the thing itself, and errors are text in a list. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { retryDelay } from '../integrations/http.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
const DAY = 86400e3, ago = (days: number) => new Date(Date.now() - days * DAY).toISOString(), ahead = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const T1 = '11111111-aaaa-4aaa-8aaa-111111111111', T2 = '22222222-bbbb-4bbb-8bbb-222222222222', BP = 'cbdc14ab-d96c-4c30-b9f4-6ada7cdc1d46', FREE = 'f30db892-07e9-47e9-837c-80727f46fd3d';
const user = (id: string, name: string, o: Rec = {}): Rec => ({ id, displayName: name, userPrincipalName: `${id}@example.com`, mail: `${id}@example.com`, userType: 'Member', accountEnabled: true, assignedLicenses: [{ skuId: BP }], businessPhones: [], createdDateTime: '2024-02-01T08:00:00Z', ...o });

let t: TestApp, seen: { path: string; q: URLSearchParams; auth: string | null }[], cipp: Rec, tokens: URLSearchParams[], refuse: (path: string, q: URLSearchParams) => Response | undefined;
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.body ? r.json() : null }; };

beforeEach(async () => {
  t = await makeTestApp(); await t.db.prepare("DELETE FROM assets WHERE layout_id = 'email'").run(); seen = []; tokens = []; refuse = () => undefined;
  const one = {
    Users: [
      user('ada', 'Ada Lovelace', { jobTitle: 'Engineer', department: 'Research', mobilePhone: '+1 555 0100', businessPhones: ['+1 555 0101'], officeLocation: 'HQ', manager: { displayName: 'Grace Hopper' }, assignedLicenses: [{ skuId: BP }, { skuId: FREE }] }),
      user('grace', 'Grace Hopper', { assignedLicenses: { skuId: BP } }), user('left', 'Left Last Year', { accountEnabled: false }), user('info', 'Info mailbox', { assignedLicenses: [] }), user('free', 'Only Free', { assignedLicenses: [{ skuId: FREE }] }), user('guest', 'A Guest', { userType: 'Guest' })],
    LicenseOverview: [
      { License: 'Microsoft 365 Business Premium', skuId: BP.toUpperCase(), CountUsed: '2', TotalLicenses: '5', TermInfo: [{ Status: 'Enabled', Term: 'Yearly', NextLifecycle: ahead(200) }, { Status: 'Enabled', Term: 'Monthly', NextLifecycle: ahead(20) }, { Status: 'Deleted', Term: 'Trial', NextLifecycle: ahead(2) }] },
      { License: 'Microsoft Power Automate Free', skuId: FREE, CountUsed: '3', TotalLicenses: '10000', TermInfo: [] }],
    ManagedDevices: [
      { id: 'd1', deviceName: 'LAPTOP-ADA', operatingSystem: 'Windows', osVersion: '10.0.26100.1', serialNumber: 'PF3ABCDE', manufacturer: 'LENOVO', model: '21HM', userDisplayName: 'Ada Lovelace', complianceState: 'noncompliant', isEncrypted: true, managedDeviceOwnerType: 'company', enrolledDateTime: '2025-03-01T00:00:00Z', lastSyncDateTime: ago(1), wiFiMacAddress: 'AABBCCDDEEFF', totalStorageSpaceInBytes: 512 * 1024 ** 3, activationLockBypassCode: 'never-this' },
      { id: 'd2', deviceName: 'iPhone of Grace', operatingSystem: 'iOS', serialNumber: 'F2LXXXX1', manufacturer: 'Apple', model: 'iPhone 15', managedDeviceOwnerType: 'company', imei: '35000000', lastSyncDateTime: ago(2) },
      { id: 'd3', deviceName: 'Private phone', operatingSystem: 'Android', managedDeviceOwnerType: 'personal', lastSyncDateTime: ago(1) }, { id: 'd4', deviceName: 'OLD-PC', operatingSystem: 'Windows', serialNumber: 'OLD12345', lastSyncDateTime: ago(400) }],
    MFAState: [
      { UPN: 'Ada@example.com', DisplayName: 'Ada Lovelace', AccountEnabled: true, isLicensed: true, MFARegistration: true, MFAMethods: ['microsoftAuthenticatorPush', 'mobilePhone'], CoveredByCA: 'Enforced - All Apps', CoveredBySD: false, PerUser: 'disabled', IsAdmin: false },
      { UPN: 'grace@example.com', DisplayName: 'Grace Hopper', AccountEnabled: true, isLicensed: true, MFARegistration: false, MFAMethods: [], CoveredByCA: 'Not Enforced', CoveredBySD: false, PerUser: 'disabled', IsAdmin: true }],
    Domains: [{ id: 'example.com' }, { id: 'example.onmicrosoft.com' }], Organization: { id: T1, createdDateTime: '2019-05-05T00:00:00Z', onPremisesSyncEnabled: true, onPremisesLastSyncDateTime: ago(0) },
    Mailboxes: [{ displayName: 'Info', primarySmtpAddress: 'info@example.com', recipientTypeDetails: 'SharedMailbox' }, { displayName: 'Ada', primarySmtpAddress: 'ada@example.com', recipientTypeDetails: 'UserMailbox' }], SecureScore: [{ currentScore: 60, maxScore: 80 }],
    // Read as well, and tested in msft.test.ts.
    Roles: [{ displayName: 'Global Administrator', roleTemplateId: 'ga', members: [{ id: 'grace', displayName: 'Grace Hopper', userPrincipalName: 'grace@example.com' }] }], SecurityDefaults: { isEnabled: false }, ConditionalAccessPolicies: [], Apps: [], ServicePrincipals: [], ExoAcceptedDomains: [], ExoInboundConnector: [], ExoOutboundConnector: [], ExoTransportRules: [],
  };
  cipp = {
    tenants: [{ customerId: T1, defaultDomainName: 'example.com', initialDomainName: 'example.onmicrosoft.com', displayName: 'ExampleCo' }, { customerId: T2, defaultDomainName: 'other.net', initialDomainName: 'other.onmicrosoft.com', displayName: 'Other Ltd' }, { customerId: 'AllTenants', defaultDomainName: 'AllTenants' }],
    db: { 'example.com': one, 'other.net': { Users: [user('bob', 'Bob')], LicenseOverview: [one.LicenseOverview[0]], ManagedDevices: [] } } as Rec, at: ago(0.5), live: {} as Rec,
    collected() { cipp.at = new Date(Date.parse(cipp.at) + 60_000).toISOString(); }, // the next night
  };
  vi.stubGlobal('fetch', async (u: URL | string, o: RequestInit = {}) => {
    const url = new URL(String(u)), json = (x: unknown, status = 200, headers = {}) => new Response(typeof x === 'string' ? x : JSON.stringify(x), { status, headers });
    if (url.host === 'login.microsoftonline.com') { tokens.push(new URLSearchParams(String(o.body))); return json({ access_token: 'cipp-token', expires_in: 3600 }); }
    const path = url.pathname.replace('/api/', ''), q = url.searchParams;
    seen.push({ path, q, auth: new Headers(o.headers).get('authorization') });
    const no = refuse(path, q); if (no) return no;
    if (path === 'ListTenants') return json(cipp.tenants);
    if (path === 'ListDBCache') {
      if (!cipp.db) return json('', 404);
      if (q.get('countsOnly')) return json({ Results: Object.entries(cipp.db as Rec).flatMap(([Tenant, types]) => Object.entries(types as Rec).map(([Type, rows]) => ({ Tenant, Type, Count: Array.isArray(rows) ? rows.length : 1, LastRefresh: cipp.at }))) });
      return json({ Results: cipp.db[q.get('tenantFilter')!]?.[q.get('type')!] ?? null });
    }
    if (path === 'ListDomainAnalyser' || path === 'ListGDAPRelationships') return json([]);
    const live = cipp.live[path]?.[q.get('tenantFilter')!];
    return live ? json(live) : json(['Request not applicable to target tenant.'], 500);
  });
  return async () => { vi.unstubAllGlobals(); await t.close(); };
});
afterEach(() => { vi.useRealTimers(); });

const CREDS = { tenantId: 'our-tenant', clientId: 'app-1', clientSecret: 'cipp-secret' };
const connect = async (o: object = {}) => (await call('POST', '/api/admin/integrations', { provider: 'cipp', config: { baseUrl: 'https://cipp.example.com/' }, credentials: CREDS, schedule: 'manual', ...o })).body.id as string;
const sync = async (id: string) => (await call('POST', `/api/admin/integrations/${id}/sync`, {})).body.runs[0] as Rec;
const map = (id: string, m: Record<string, string | null>) => call('PUT', `/api/admin/integrations/${id}/sources`, { items: Object.entries(m).map(([k, v]) => ({ kind: 'organization', id: k, companyId: v })) });
const assets = async () => ((await call('GET', '/api/workspace')).body.assets as Rec[]).filter((a) => a.synced).map((a): Rec => ({ id: a.id, by: a.synced, company: a.company, layout: a.layout, name: a.name, ...Object.fromEntries(a.fields.filter((f: Rec) => f.l && f.v).map((f: Rec) => [f.l, f.v])) }));
const named = async (name: string) => (await assets()).find((a) => a.name === name)!;
async function ready() { const id = await connect(); await sync(id); await map(id, { [T1]: 'exampleco' }); return { id, run: await sync(id) }; }

it('reads nothing of a tenant until it has a client, then everything from the nightly collection', async () => {
  const id = await connect();
  expect((await call('POST', `/api/admin/integrations/${id}/test`)).body).toMatchObject({ ok: true });
  expect(await sync(id)).toMatchObject({ status: 'ok', note: '2 tenants not mapped to a client' });
  expect(seen.every((s) => s.path === 'ListTenants' || s.q.get('countsOnly') === 'true')).toBe(true);
  expect((await call('GET', `/api/admin/integrations/${id}/sources`)).body.items).toMatchObject([{ name: 'ExampleCo', items: 12, suggestedCompanyId: 'exampleco' }, { name: 'Other Ltd', items: 2 }]);
  await map(id, { [T1]: 'exampleco' }); seen = [];
  expect(await sync(id)).toMatchObject({ status: 'ok', note: expect.stringMatching(/^7 added, 1 tenant not mapped to a client$/) });
  expect(seen.filter((s) => !['ListTenants', 'ListDomainAnalyser', 'ListGDAPRelationships'].includes(s.path)).every((s) => s.path === 'ListDBCache' && s.q.get('tenantFilter') !== 'other.net')).toBe(true);
  expect(seen.every((s) => s.auth === 'Bearer cipp-token')).toBe(true);
  expect(Object.fromEntries(tokens[0]!)).toMatchObject({ client_id: 'app-1', client_secret: 'cipp-secret', scope: 'api://app-1/.default', grant_type: 'client_credentials' });
});

it('documents people, licenses, devices and the tenant', async () => {
  await ready();
  expect((await assets()).map((a) => a.name).sort()).toEqual(['Ada Lovelace', 'Grace Hopper', 'LAPTOP-ADA', 'Microsoft 365 (example.com)', 'Microsoft 365 Business Premium', 'Microsoft 365 email (example.com)', 'iPhone of Grace']);
  expect(await named('Ada Lovelace')).toMatchObject({ layout: 'people', Title: 'Engineer', Department: 'Research', 'Email Address': 'ada@example.com', 'Office Phone number (DID)': '+1 555 0101', 'Cell Phone Number': '+1 555 0100', Manager: 'Grace Hopper',
    'Microsoft 365 licenses': 'Microsoft 365 Business Premium', 'Multi-factor sign-in': 'Registered: Authenticator app, Phone', 'Multi-factor required by': 'Conditional Access', Administrator: 'No', 'Account created': '2024-02-01', 'CIPP status': 'Active' });
  expect(await named('Grace Hopper')).toMatchObject({ 'Multi-factor sign-in': 'Not registered', 'Multi-factor required by': 'Nothing', Administrator: 'Global Administrator' });
  expect(await named('Microsoft 365 Business Premium')).toMatchObject({ layout: 'licenses', 'Seats Purchased': '5', 'Seats Used': '2', 'License Type': 'Yearly, Monthly', 'Renewal Date': ahead(20).slice(0, 10) });
  expect(await named('LAPTOP-ADA')).toMatchObject({ layout: 'computer-assets', Model: 'LENOVO 21HM', 'Service tag': 'PF3ABCDE', 'Operating system': 'Windows', 'Hard drive size': '512 GB', 'MAC address': 'AA:BB:CC:DD:EE:FF', 'Assigned to': 'Ada Lovelace', 'Intune compliance': 'Not compliant', 'Disk encryption': 'On', Ownership: 'Company' });
  expect(await named('iPhone of Grace')).toMatchObject({ layout: 'mobile-devices', 'Make / Model': 'Apple iPhone 15', IMEI: '35000000' });
  expect(await named('Microsoft 365 (example.com)')).toMatchObject({ layout: 'cloud-accounts', 'Account / Tenant ID': T1, 'Account Name': 'ExampleCo', 'MFA Enabled': 'No', Domains: 'example.com\nexample.onmicrosoft.com', 'Tenant created': '2019-05-05', 'Shared mailboxes': 'Info <info@example.com>',
    Administrators: 'Grace Hopper (grace@example.com): Global Administrator, no multi-factor', 'Multi-factor registered': '1 of 2 licensed people', 'Secure Score': '75%', 'Directory sync': expect.stringContaining('From Active Directory'), 'Entra admin': 'https://entra.microsoft.com/example.com' });
  expect((await t.asAdmin({ method: 'GET', url: '/api/workspace' })).body).not.toMatch(/never-this|cipp-secret|cipp-token/);
  expect((await call('GET', '/api/workspace')).body.expirations).toContainEqual(expect.objectContaining({ type: 'Renewal Date', date: ahead(20).slice(0, 10) }));
});

it('asks live when the collection is missing or old', async () => {
  const one = cipp.db['example.com'];
  cipp.live = { ListUsers: { 'example.com': one.Users }, ListLicenses: { 'example.com': one.LicenseOverview }, ListDevices: { 'example.com': one.ManagedDevices }, ListMFAUsers: { 'example.com': one.MFAState }, ListDomains: { 'example.com': one.Domains[0] }, ListTenantDetails: { 'example.com': one.Organization }, ListMailboxes: { 'example.com': one.Mailboxes }, ListSecureScore: { 'example.com': one.SecureScore } };
  cipp.db = null;
  const { id } = await ready();
  expect((await assets())).toHaveLength(7);
  expect(await named('Microsoft 365 (example.com)')).toMatchObject({ Domains: 'example.com', 'Multi-factor registered': '1 of 2 licensed people' });
  cipp.db = { 'example.com': one }; cipp.at = ago(9); seen = [];
  await sync(id);
  expect(new Set(seen.map((s) => s.path))).toEqual(new Set(['ListTenants', 'ListDBCache', 'ListUsers', 'ListLicenses', 'ListDevices', 'ListMFAUsers', 'ListDomains', 'ListTenantDetails', 'ListMailboxes', 'ListSecureScore', 'ListDomainAnalyser', 'ListGDAPRelationships']));
  expect(seen.filter((s) => s.path === 'ListDBCache')).toHaveLength(1);
});

it('says in plain words that Microsoft refused the devices', async () => {
  const { id } = await ready(); delete cipp.db['example.com'].ManagedDevices;
  refuse = (path) => (path === 'ListDevices' ? new Response(JSON.stringify('{"ErrorCode":"Forbidden","Message":"{\\r\\n  \\"_version\\": 3}"}'), { status: 500 }) : undefined);
  const run = await sync(id);
  expect(run).toMatchObject({ status: 'ok', note: expect.stringContaining('devices unavailable for ExampleCo (Microsoft refused: this tenant has no Intune license, or CIPP lacks the Intune rights there)') });
  expect(run.note).not.toContain('_version');
  expect(await named('Ada Lovelace')).toBeTruthy();
});

it('follows changes, marks what is gone, and leaves a tenant alone that does not answer', async () => {
  const { id } = await ready(); await map(id, { [T2]: 'exampleco' }); await sync(id);
  expect(await named('Bob')).toBeTruthy();
  const one = cipp.db['example.com'];
  cipp.collected(); one.Users[0].jobTitle = 'Lead'; one.Users[1].accountEnabled = false; one.ManagedDevices.splice(1, 1);
  refuse = (path, q) => (q.get('tenantFilter') === 'other.net' ? new Response(JSON.stringify({ Results: 'Token expired for this tenant' }), { status: 500 }) : undefined);
  const run = await sync(id);
  expect(run).toMatchObject({ status: 'ok', note: expect.stringMatching(/people unavailable for Other Ltd \(.*Token expired for this tenant\)/) });
  expect(await named('Ada Lovelace')).toMatchObject({ Title: 'Lead' });
  expect(await named('Grace Hopper')).toMatchObject({ Status: 'Disabled' });
  expect(await named('iPhone of Grace')).toMatchObject({ 'CIPP status': 'Removed from CIPP' });
  expect(await named('Bob')).toMatchObject({ 'CIPP status': 'Active' });
  // No client any more: nothing changes. Gone from CIPP: marked.
  refuse = () => undefined; await map(id, { [T2]: null }); await sync(id);
  expect(await named('Bob')).toMatchObject({ 'CIPP status': 'Active' });
  await map(id, { [T2]: 'exampleco' }); cipp.tenants.splice(1, 1); await sync(id);
  expect(await named('Bob')).toMatchObject({ 'CIPP status': 'Removed from CIPP' });
});

it('shares a device with the connection that already has it, and neither overwrites the other', async () => {
  const at = new Date().toISOString();
  await t.db.prepare("INSERT INTO integrations (id, name, provider, status, config, credentials, schedule, created_at) VALUES ('rmm', 'Our RMM', 'ninjaone', 'active', '{}', '', 'manual', ?)").run(at);
  const made = (await call('POST', '/api/companies/exampleco/assets', { layoutId: 'computer-assets', name: 'ADA-LT', fields: [] })).body.id as string;
  const layout = (await call('GET', '/api/asset-layouts')).body.items.find((l: Rec) => l.id === 'computer-assets'), field = (label: string) => layout.fields.find((f: Rec) => f.label === label).id;
  await call('PUT', `/api/assets/${made}`, { fields: [{ fieldId: field('Service tag'), value: 'pf3abcde' }, { fieldId: field('Operating system'), value: 'Windows 11 Pro' }] });
  await t.db.prepare("INSERT INTO asset_links (integration_id, external_id, source_id, asset_id, synced) VALUES ('rmm', '7', '1', ?, ?)").run(made, JSON.stringify({ '': 'ADA-LT', 'service tag': 'pf3abcde', 'operating system': 'Windows 11 Pro' }));
  const { id, run } = await ready();
  expect(run.note).toMatch(/6 added, 1 matched to existing assets/);
  const both = (await assets()).filter((a) => a['Service tag']);
  expect(both).toHaveLength(1);
  expect(both[0]).toMatchObject({ id: made, name: 'ADA-LT', by: 'CIPP and Our RMM', 'Operating system': 'Windows 11 Pro', 'Service tag': 'pf3abcde', 'Intune compliance': 'Not compliant', 'Assigned to': 'Ada Lovelace' });
  cipp.db['example.com'].ManagedDevices[0].complianceState = 'compliant'; cipp.db['example.com'].ManagedDevices[0].deviceName = 'RENAMED'; cipp.collected(); await sync(id);
  expect((await assets()).find((a) => a.id === made)).toMatchObject({ name: 'ADA-LT', 'Operating system': 'Windows 11 Pro', 'Intune compliance': 'Compliant' });
  // The same person and license from a Microsoft 365 or Pax8 connection are not made twice either: matched by email and product.
  expect((await assets()).filter((a) => a['Email Address'] === 'ada@example.com')).toHaveLength(1);
});

it('says in plain words what is wrong', async () => {
  expect((await call('POST', '/api/admin/integrations', { provider: 'cipp', credentials: CREDS })).body.error.details).toEqual({ baseUrl: expect.stringContaining('address') });
  const id = await connect(), test = async () => (await call('POST', `/api/admin/integrations/${id}/test`)).body.message as string;
  refuse = () => new Response('', { status: 401 }); expect(await test()).toContain('Save to Azure');
  refuse = () => new Response('<!doctype html><title>CIPP</title>', { status: 200 }); expect(await test()).toContain('web page');
  refuse = (p) => (p === 'ListTenants' ? new Response('[]') : undefined); expect(await test()).toContain('sees no tenants');
  refuse = () => new Response(JSON.stringify({ error: 'egress_quota_exceeded' }), { status: 429, headers: { 'retry-after': '54000' } }); expect(await test()).toContain('daily amount');
  expect(seen.filter((s) => s.path === 'ListTenants')).toHaveLength(4); // a daily limit is not tried again
  expect(retryDelay('5', 1)).toBe(5000);
  await call('PUT', `/api/admin/integrations/${id}`, { config: { baseUrl: 'http://cipp.example.com' } }); expect(await test()).toContain('https://');
  // One endpoint the role does not allow costs only that part.
  await call('PUT', `/api/admin/integrations/${id}`, { config: { baseUrl: 'https://cipp.example.com/api' } }); refuse = () => undefined; await sync(id); await map(id, { [T1]: 'exampleco' });
  refuse = (p, q) => (q.get('type') === 'MFAState' ? new Response('', { status: 403 }) : undefined);
  expect(await sync(id)).toMatchObject({ status: 'ok', note: expect.stringContaining('multi-factor state unavailable for ExampleCo (The role of this API client') });
  expect(await named('Ada Lovelace')).toMatchObject({ Title: 'Engineer' });
});
