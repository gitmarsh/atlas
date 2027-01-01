/* What CIPP, Microsoft 365 and Azure tell beyond people and machines, against made-up answers. The shapes follow the vendors:
   CIPP's API description (Config/openapi.json), Microsoft Graph v1.0 and the Azure REST specifications. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
const DAY = 86400e3, ago = (days: number) => new Date(Date.now() - days * DAY).toISOString(), ahead = (days: number) => new Date(Date.now() + days * DAY).toISOString(), day = (days: number) => ahead(days).slice(0, 10);
let t: TestApp, id: string, seen: URL[], answer: (url: URL) => unknown;
beforeEach(async () => {
  t = await makeTestApp(); seen = [];
  vi.stubGlobal('fetch', async (u: URL | string) => {
    const url = new URL(String(u)); seen.push(url);
    if (/\/token$/.test(url.pathname)) return new Response(JSON.stringify({ access_token: 't' }));
    const a = answer(url);
    return a instanceof Response ? a.clone() : new Response(JSON.stringify(a ?? { error: { code: 'NotFound', message: 'no such page' } }), { status: a === undefined ? 404 : 200 });
  });
});
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });
const no = (status: number, message = 'refused') => new Response(JSON.stringify({ error: { code: 'AuthorizationFailed', message } }), { status });
const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => (await t.asAdmin({ method, url, ...(payload ? { payload } : {}) })).json() as Rec;
const connect = async (provider: string, config: object = {}) => { id = (await call('POST', '/api/admin/integrations', { provider, config, credentials: { tenantId: 'our', clientId: 'app', clientSecret: 'never-this' }, schedule: 'manual' })).id; };
const sync = async (key = 'assets') => ((await call('POST', `/api/admin/integrations/${id}/sync`, {})).runs as Rec[]).find((r) => r.sync === key)!;
const mapAll = async () => call('PUT', `/api/admin/integrations/${id}/sources`, { items: ((await call('GET', `/api/admin/integrations/${id}/sources`)).items as Rec[]).map((s) => ({ kind: s.kind, id: s.id, companyId: 'exampleco' })) });
const start = async (provider: string, config?: object) => { await connect(provider, config); await sync(); await mapAll(); seen = []; return await sync(); };
const assets = async () => ((await call('GET', '/api/workspace')).assets as Rec[]).filter((a) => a.synced).map((a): Rec => ({ id: a.id, layout: a.layout, name: a.name, ...Object.fromEntries(a.fields.filter((f: Rec) => f.l && f.v).map((f: Rec) => [f.l, f.v])) }));
const named = async (name: string) => (await assets()).find((a) => a.name === name)!;
const asked = (part: string) => seen.filter((u) => decodeURIComponent(u.href).includes(part)).length;

describe('CIPP', () => {
  const T = '11111111-aaaa-4aaa-8aaa-111111111111', SKU = 'cbdc14ab-d96c-4c30-b9f4-6ada7cdc1d46', GA = '62e90394-69f5-4237-9190-012177145e10';
  let db: Rec, at: Rec, live: Rec;
  beforeEach(async () => {
    const person = (key: string, name: string, more: Rec = {}) => ({ id: key, displayName: name, userPrincipalName: `${key}@example.com`, mail: `${key}@example.com`, userType: 'Member', accountEnabled: true, assignedLicenses: [{ skuId: SKU }], jobTitle: 'Engineer', ...more });
    await t.db.prepare("DELETE FROM assets WHERE layout_id = 'email' AND company_id = 'exampleco'").run();
    at = { all: ago(0.4) }; live = { ListDomainAnalyser: [], ListGDAPRelationships: [] };
    db = {
      Users: [person('ada', 'Ada Lovelace', { manager: { displayName: 'Grace Hopper' } }), person('grace', 'Grace Hopper'), person('glass', 'Break Glass', { assignedLicenses: [] })],
      LicenseOverview: [{ License: 'Microsoft 365 Business Premium', skuId: SKU, CountUsed: '2', TotalLicenses: '5', TermInfo: [{ Status: 'Enabled', Term: 'Yearly', NextLifecycle: ahead(200), IsTrial: false }, { Status: 'Enabled', NextLifecycle: ahead(9), IsTrial: true }, { Status: 'LockedOut', NextLifecycle: ahead(3) }] }],
      ManagedDevices: [], MFAState: [{ UPN: 'grace@example.com', DisplayName: 'Grace Hopper', AccountEnabled: true, isLicensed: true, MFARegistration: false, IsAdmin: true }, { UPN: 'ada@example.com', DisplayName: 'Ada Lovelace', AccountEnabled: true, isLicensed: true, MFARegistration: true, IsAdmin: false }],
      Domains: [{ id: 'example.com' }, { id: 'example.onmicrosoft.com' }],
      Organization: { id: T, createdDateTime: '2019-05-05T00:00:00Z', technicalNotificationMails: 'it@example.com', securityComplianceNotificationMails: [], businessPhones: ['+1 555 0100'], street: '1 Main St', city: 'Austin', state: 'TX', postalCode: '78701', countryLetterCode: 'US' },
      Mailboxes: [
        { displayName: 'Ada', UPN: 'ada@example.com', primarySmtpAddress: 'ada@example.com', recipientTypeDetails: 'UserMailbox', ForwardingSmtpAddress: 'smtp:ada.private@mail.test', LitigationHoldEnabled: true, ArchiveEnabled: true },
        { displayName: 'Grace', primarySmtpAddress: 'grace@example.com', recipientTypeDetails: 'UserMailbox', ForwardingSmtpAddress: 'smtp:ada@example.com', LitigationHoldEnabled: false, ArchiveEnabled: false },
        { displayName: 'Info', primarySmtpAddress: 'info@example.com', recipientTypeDetails: 'SharedMailbox' }, { displayName: 'Discovery Search', primarySmtpAddress: 'd@example.onmicrosoft.com', recipientTypeDetails: 'DiscoveryMailbox' }],
      SecureScore: [{ currentScore: 60, maxScore: 80 }],
      Roles: [
        { displayName: 'Global Administrator', roleTemplateId: GA, members: [{ '@odata.type': '#microsoft.graph.user', id: 'grace', displayName: 'Grace Hopper', userPrincipalName: 'grace@example.com' }, { '@odata.type': '#microsoft.graph.servicePrincipal', id: 'sp', displayName: 'Backup tool' }] },
        { displayName: 'User Administrator', roleTemplateId: 'ua', members: { id: 'grace', displayName: 'Grace Hopper', userPrincipalName: 'grace@example.com' } }, { displayName: 'Reports Reader', roleTemplateId: 'rr', members: [] }],
      Apps: [
        { appId: 'a1', displayName: 'Scanner relay', owners: [{ displayName: 'Ada Lovelace' }], passwordCredentials: [{ keyId: 'k1', displayName: 'relay', hint: 'xYz', secretText: 'never-this-either', endDateTime: ahead(40) }, { keyId: 'k2', displayName: 'old relay', endDateTime: ago(5) }], keyCredentials: [{ keyId: 'k3', displayName: 'CN=relay', key: 'never-this-key', endDateTime: ahead(400) }] },
        { appId: 'a2', displayName: 'No secrets', passwordCredentials: [], keyCredentials: [] }, { appId: 'a3', displayName: 'Dead for years', passwordCredentials: [{ keyId: 'k4', endDateTime: ago(900) }], keyCredentials: [] }],
      ServicePrincipals: [
        { appId: 's1', displayName: 'Payroll', preferredSingleSignOnMode: 'saml', notificationEmailAddresses: ['it@example.com'], keyCredentials: [{ keyId: 'c1', displayName: 'CN=Microsoft Azure Federated SSO Certificate', usage: 'Sign', endDateTime: ahead(70) }, { keyId: 'c2', displayName: 'CN=Microsoft Azure Federated SSO Certificate', usage: 'Verify', endDateTime: ahead(70) }] },
        { appId: 's2', displayName: 'Some other', keyCredentials: [{ endDateTime: ahead(3) }] }],
      ConditionalAccessPolicies: [
        { displayName: 'Require MFA', state: 'enabled', conditions: { users: { includeUsers: ['All'], excludeUsers: ['glass', 'unknown-id'], excludeGroups: ['g1'] }, applications: { includeApplications: ['All'] }, clientAppTypes: ['all'] }, grantControls: { operator: 'OR', builtInControls: ['mfa'] } },
        { displayName: 'Admins', state: 'enabledForReportingButNotEnforced', conditions: { users: { includeUsers: [], includeRoles: [GA] }, applications: { includeApplications: ['MicrosoftAdminPortals'] }, locations: { includeLocations: ['All'], excludeLocations: ['AllTrusted'] } }, grantControls: { operator: 'AND', builtInControls: ['mfa', 'compliantDevice'] } },
        { displayName: 'No legacy sign-in', state: 'disabled', conditions: { users: { includeUsers: ['All'] }, applications: { includeApplications: 'All' }, clientAppTypes: ['exchangeActiveSync', 'other'] }, grantControls: { operator: 'OR', builtInControls: ['block'] } }],
      SecurityDefaults: { id: '00000000-0000-0000-0000-000000000005', isEnabled: false },
      ExoAcceptedDomains: [{ DomainName: 'example.com', DomainType: 'Authoritative', Default: true }, { DomainName: 'relay.example.net', DomainType: 'InternalRelay', Default: false }],
      ExoInboundConnector: [{ Name: 'From the filter', Enabled: true, SenderIPAddresses: ['203.0.113.0/24'], TlsSenderCertificateName: '*.mimecast.com' }, { Name: 'Old scanner', Enabled: false, SenderIPAddresses: '198.51.100.7' }],
      ExoOutboundConnector: { Name: 'To the filter', Enabled: true, SmartHosts: ['smtp.mimecast.com'], TlsSettings: 'CertificateValidation' },
      ExoTransportRules: [{ Name: 'Disclaimer', State: 'Enabled', Mode: 'Enforce', Priority: 1 }, { Name: 'Mark outside mail', State: 'Disabled', Mode: 'Enforce', Priority: 0 }, { Name: 'Block macros', State: 'Enabled', Mode: 'Audit', Priority: 2 }],
    };
    answer = (url) => {
      const path = url.pathname.replace('/api/', ''), q = url.searchParams;
      if (path === 'ListTenants') return [{ customerId: T, defaultDomainName: 'example.com', initialDomainName: 'example.onmicrosoft.com', displayName: 'ExampleCo' }];
      if (path !== 'ListDBCache') return live[path] ?? no(500, 'Request not applicable to target tenant.');
      if (q.get('countsOnly')) return { Results: Object.entries(db).map(([Type, rows]) => ({ Tenant: 'example.com', Type, Count: Array.isArray(rows) ? rows.length : 1, LastRefresh: at[Type] ?? at.all })) };
      return { Results: db[q.get('type')!] };
    };
  });
  const go = () => start('cipp', { baseUrl: 'https://cipp.example.com' });
  const newNight = () => { at.all = new Date(Date.parse(at.all) + 60_000).toISOString(); };

  it('app secrets and certificates become API Secrets with the date the next one ends, names and dates only', async () => {
    await go();
    expect(await named('Scanner relay')).toMatchObject({ layout: 'api-secrets', 'Service Name': 'Scanner relay', 'Key Name': 'relay', 'Expiration Date': day(40), Owner: 'Ada Lovelace', 'Application ID': 'a1', 'Secrets and certificates': `Secret “old relay”, ended ${day(-5)}\nSecret “relay”, ends ${day(40)}\nCertificate “CN=relay”, ends ${day(400)}` });
    expect(await named('Payroll (single sign-on)')).toMatchObject({ layout: 'api-secrets', 'Expiration Date': day(70), 'Secrets and certificates': `Certificate “CN=Microsoft Azure Federated SSO Certificate”, ends ${day(70)}`, 'Told before it ends': 'it@example.com' });
    expect((await assets()).filter((a) => a.layout === 'api-secrets')).toHaveLength(2);
    expect((await call('GET', '/api/workspace')).expirations).toContainEqual(expect.objectContaining({ type: 'Expiration Date', date: day(40) }));
    expect((await t.asAdmin({ method: 'GET', url: '/api/workspace' })).body).not.toMatch(/never-this|xYz/);
    // Renewed: the same record goes on with the new date. None left: the date goes away.
    db.Apps[0].passwordCredentials = [{ keyId: 'k9', displayName: 'new relay', endDateTime: ahead(700) }]; db.Apps[0].keyCredentials = []; newNight(); await sync();
    expect(await named('Scanner relay')).toMatchObject({ 'Key Name': 'new relay', 'Expiration Date': day(700), 'Secrets and certificates': `Secret “new relay”, ends ${day(700)}` });
    db.Apps[0].passwordCredentials = []; newNight(); await sync();
    const none = await named('Scanner relay'); expect(none).toMatchObject({ 'Secrets and certificates': 'None', 'CIPP status': 'Active' }); expect(none['Expiration Date']).toBeUndefined();
  });

  it('the tenant record tells roles, sign-in rules, contacts and when the access of the partner ends', async () => {
    live.ListGDAPRelationships = { Results: [
      { displayName: 'Support', status: 'active', customer: { tenantId: T, displayName: 'ExampleCo' }, endDateTime: ahead(50), autoExtendDuration: 'PT0S' }, { displayName: 'Everything', status: 'active', customer: { tenantId: T.toUpperCase() }, endDateTime: ahead(20), autoExtendDuration: 'P180D' },
      { displayName: 'Old', status: 'expired', customer: { tenantId: T }, endDateTime: ago(20), autoExtendDuration: 'PT0S' }, { displayName: 'Not ours', status: 'active', customer: { tenantId: 'other' }, endDateTime: ahead(1), autoExtendDuration: 'PT0S' }] };
    expect((await go()).note).not.toMatch(/unavailable|collected/);
    expect(await named('Microsoft 365 (example.com)')).toMatchObject({
      Administrators: 'Backup tool (app): Global Administrator\nGrace Hopper (grace@example.com): Global Administrator, User Administrator, no multi-factor',
      'Security defaults': 'Off', 'Technical contact': 'it@example.com', 'Phone number': '+1 555 0100', Address: '1 Main St, Austin, TX 78701, US',
      'Conditional Access': 'Admins (report only): Global Administrator; admin portals; outside trusted locations; requires multi-factor and compliant device\nNo legacy sign-in (off): everyone; all apps; old mail programs; block\nRequire MFA (on): everyone, except Break Glass, 1 more person, 1 group; all apps; requires multi-factor',
      'Partner access': `Everything: until ${day(20)}, renews by itself\nSupport: until ${day(50)}`, 'Partner access ends': day(50), 'Shared mailboxes': 'Info <info@example.com>',
    });
    expect(await named('Grace Hopper')).toMatchObject({ Administrator: 'Global Administrator, User Administrator' });
    expect(await named('Ada Lovelace')).toMatchObject({ Administrator: 'No' });
    expect((await call('GET', '/api/workspace')).expirations).toContainEqual(expect.objectContaining({ type: 'Partner access ends', date: day(50) }));
    // Nobody may ask for the relationships: everything else arrives, and what was known stays.
    live.ListGDAPRelationships = no(403); expect(await sync()).toMatchObject({ status: 'ok', note: expect.stringContaining('partner access unavailable') });
    expect(await named('Microsoft 365 (example.com)')).toMatchObject({ 'Partner access ends': day(50) });
  });

  it('everything about mail is one Email record', async () => {
    live.ListDomainAnalyser = [{ Domain: 'example.com', MailProvider: 'Mimecast', SPFPassAll: true, DMARCPresent: true, DMARCActionPolicy: 'Quarantine', DMARCPercentagePass: true, DKIMEnabled: false, DNSSECPresent: false, MTASTS: 'Not configured' }, { Domain: 'example.onmicrosoft.com', MailProvider: 'Microsoft' }, { Domain: 'elsewhere.test', MailProvider: 'Google' }];
    await go();
    expect(await named('Microsoft 365 email (example.com)')).toMatchObject({
      layout: 'email', 'Email Host': 'Microsoft 365', 'Anti-Spam Solution': 'Mimecast', 'Webmail URL': 'https://outlook.office.com/mail/', 'Admin Portal URL': 'https://admin.cloud.microsoft/exchange?delegatedOrg=example.onmicrosoft.com',
      Mailboxes: '2 people, 1 shared', 'Mail domains': 'example.com (default)\nrelay.example.net (internal relay)', 'Shared mailboxes': 'Info <info@example.com>', 'Forwarding to outside': 'Ada <ada@example.com> to ada.private@mail.test', 'Online archive': '1 of 3 mailboxes', 'Litigation hold': 'Ada <ada@example.com>',
      'Mail connectors': 'In: From the filter, from 203.0.113.0/24, certificate *.mimecast.com\nIn: Old scanner, from 198.51.100.7, off\nOut: To the filter, to smtp.mimecast.com, TLS CertificateValidation',
      'Transport rules': 'Mark outside mail (off)\nDisclaimer\nBlock macros (test only)', 'Mail security': 'example.com: mail goes to Mimecast, SPF passes, DKIM off, DMARC quarantine, DNSSEC off',
    });
    // The forwarding is gone, and so is what stood here. A collection that failed says nothing.
    db.Mailboxes[0].ForwardingSmtpAddress = null; delete db.ExoTransportRules; newNight(); const run = await sync();
    expect(run.note).toContain('not collected by CIPP lately: transport rules (ExampleCo)');
    expect(await named('Microsoft 365 email (example.com)')).toMatchObject({ 'Forwarding to outside': 'None', 'Transport rules': expect.stringContaining('Disclaimer') });
  });

  it('uses the Email record the client has, and leaves what was typed', async () => {
    const made = (await call('POST', '/api/companies/exampleco/assets', { layoutId: 'email', name: 'Company mail', fields: [] })).id as string, layout = (await call('GET', '/api/asset-layouts')).items.find((l: Rec) => l.id === 'email');
    await call('PUT', `/api/assets/${made}`, { fields: [{ fieldId: layout.fields.find((f: Rec) => f.label === 'Anti-Spam Solution').id, value: 'Barracuda' }] });
    await go();
    expect((await assets()).filter((a) => a.layout === 'email')).toEqual([expect.objectContaining({ id: made, name: 'Company mail', 'Email Host': 'Microsoft 365', 'Anti-Spam Solution': 'Barracuda' })]);
  });

  it('a tenant without mailboxes gets no Email record, and nobody asks for its connectors', async () => {
    db.Mailboxes = []; await go();
    expect((await assets()).filter((a) => a.layout === 'email')).toEqual([]);
    expect(asked('type=Exo')).toBe(0);
  });

  it('reads a collection again only when CIPP has collected it anew', async () => {
    await go(); expect(asked('type=Users')).toBe(1);
    seen = []; await sync();
    expect(seen.filter((u) => u.host === 'cipp.example.com').map((u) => u.pathname.slice(5)).sort()).toEqual(['ListDBCache', 'ListDomainAnalyser', 'ListGDAPRelationships', 'ListTenants']);
    at.Users = ago(0.1); db.Users[0].jobTitle = 'Lead'; seen = []; await sync();
    expect(seen.filter((u) => u.searchParams.get('type')).map((u) => u.searchParams.get('type'))).toEqual(['Users']);
    expect(await named('Ada Lovelace')).toMatchObject({ Title: 'Lead' });
  });

  it('what is gone goes away: licenses, manager, title, shared mailboxes, renewal date', async () => {
    await go();
    expect(await named('Microsoft 365 Business Premium')).toMatchObject({ 'Renewal Date': day(200) }); // not the trial, not the cancelled one
    Object.assign(db.Users[0], { assignedLicenses: [], jobTitle: null }); delete db.Users[0].manager; db.Users[1].manager = { displayName: 'The Board' };
    db.LicenseOverview[0].TermInfo = []; db.Mailboxes.splice(2, 1); newNight(); await sync();
    const ada = await named('Ada Lovelace'); for (const l of ['Microsoft 365 licenses', 'Title', 'Manager']) expect(ada[l]).toBeUndefined();
    expect((await named('Microsoft 365 Business Premium'))['Renewal Date']).toBeUndefined();
    expect(await named('Microsoft 365 (example.com)')).toMatchObject({ 'Shared mailboxes': 'None' });
  });

  it('asks live for mailboxes and the score when the collection is old, and does not call an unread list empty', async () => {
    await go(); at.Mailboxes = at.SecureScore = ago(9);
    live.ListMailboxes = [{ displayName: 'Desk', primarySmtpAddress: 'desk@example.com', recipientTypeDetails: 'SharedMailbox' }]; live.ListSecureScore = { Results: [{ currentScore: 40, maxScore: 80 }] }; await sync();
    expect(await named('Microsoft 365 (example.com)')).toMatchObject({ 'Shared mailboxes': 'Desk <desk@example.com>', 'Secure Score': '50%' });
    live.ListMailboxes = no(500); expect((await sync()).note).toContain('mailboxes unavailable for ExampleCo');
    expect(await named('Microsoft 365 (example.com)')).toMatchObject({ 'Shared mailboxes': 'Desk <desk@example.com>' });
    expect(await named('Microsoft 365 email (example.com)')).toMatchObject({ 'Email Host': 'Microsoft 365', 'CIPP status': 'Active' });
  });
});

describe('Microsoft 365', () => {
  let graph: Rec;
  beforeEach(() => {
    graph = {
      organization: [{ id: 'ten', displayName: 'ExampleCo', createdDateTime: '2019-05-05T00:00:00Z', onPremisesSyncEnabled: null, technicalNotificationMails: ['it@example.com'], securityComplianceNotificationMails: ['sec@example.com'], businessPhones: [], street: '1 Main St', city: 'Austin', state: 'TX', postalCode: '78701', countryLetterCode: 'US',
        verifiedDomains: [{ name: 'example.com', isDefault: true, isInitial: false, type: 'Managed' }, { name: 'example.onmicrosoft.com', isDefault: false, isInitial: true, type: 'Managed' }] }],
      subscribedSkus: [
        { skuId: 'k1', skuPartNumber: 'SPB', capabilityStatus: 'Warning', consumedUnits: 1, prepaidUnits: { enabled: 0, warning: 10, suspended: 0, lockedOut: 0 } }, { skuId: 'k2', skuPartNumber: 'VISIOCLIENT', capabilityStatus: 'Enabled', consumedUnits: 1, prepaidUnits: { enabled: 3, warning: 0 } },
        { skuId: 'k3', skuPartNumber: 'POWERAPPS_DEV', capabilityStatus: 'Enabled', consumedUnits: 4, prepaidUnits: { enabled: 10000 } }, { skuId: 'k4', skuPartNumber: 'BRAND_NEW_CODE', capabilityStatus: 'Enabled', consumedUnits: 1, prepaidUnits: { enabled: 2 } }],
      'directory/subscriptions': [
        { skuId: 'k2', skuPartNumber: 'VISIOCLIENT', status: 'Enabled', isTrial: false, totalLicenses: 3, nextLifecycleDateTime: ahead(90) }, { skuId: 'k2', status: 'Enabled', isTrial: true, nextLifecycleDateTime: ahead(5) }, { skuId: 'k2', status: 'Suspended', isTrial: false, nextLifecycleDateTime: ahead(2) }],
      users: [{ id: 'u1', displayName: 'Dana Lee', userPrincipalName: 'dana@example.com', mail: 'dana@example.com', jobTitle: 'CFO', accountEnabled: true, userType: 'Member', assignedLicenses: [{ skuId: 'k1' }, { skuId: 'k3' }], businessPhones: [] }],
    };
    answer = (url) => { const a = graph[url.pathname.replace('/v1.0/', '')]; return a instanceof Response || a === undefined ? a : { value: a }; };
  });

  it('licenses with their renewal date and state, by the name Microsoft uses, without the free ones', async () => {
    await start('microsoft-365');
    const licenses = (await assets()).filter((a) => a.layout === 'licenses').sort((a, b) => a.name.localeCompare(b.name));
    expect(licenses).toMatchObject([{ name: 'BRAND NEW CODE', 'License state': 'Active' }, { name: 'Microsoft 365 Business Premium', 'Seats Purchased': '10', 'License state': 'In the grace period, not renewed' }, { name: 'Visio Plan 2', 'Seats Purchased': '3', 'Renewal Date': day(90), 'License state': 'Active' }]);
    expect(await named('Dana Lee')).toMatchObject({ 'Microsoft 365 licenses': 'Microsoft 365 Business Premium' });
    // No license any more, and a refused list of subscriptions.
    graph.users[0].assignedLicenses = []; graph.users[0].jobTitle = null; graph['directory/subscriptions'] = no(403, 'Insufficient privileges');
    expect(await sync()).toMatchObject({ status: 'ok', note: expect.stringContaining('renewal dates unavailable') });
    const dana = await named('Dana Lee'); expect(dana['Microsoft 365 licenses']).toBeUndefined(); expect(dana.Title).toBeUndefined();
    expect(await named('Visio Plan 2')).toMatchObject({ 'Renewal Date': day(90) });
  });

  it('has a tenant record with the labels CIPP uses', async () => {
    await start('microsoft-365');
    expect(await named('Microsoft 365 (example.com)')).toMatchObject({ layout: 'cloud-accounts', Provider: 'Microsoft 365', 'Account / Tenant ID': 'ten', 'Account Name': 'ExampleCo', 'Default domain': 'example.com', 'Initial domain': 'example.onmicrosoft.com', Domains: 'example.com\nexample.onmicrosoft.com',
      'Directory sync': 'Cloud only', 'Tenant created': '2019-05-05', 'Technical contact': 'it@example.com', 'Security contact': 'sec@example.com', Address: '1 Main St, Austin, TX 78701, US' });
  });

  it('signs in where the cloud of the address does', async () => {
    const scopes: string[] = [], fetched = globalThis.fetch;
    vi.stubGlobal('fetch', (u: URL | string, o: RequestInit = {}) => { if (/\/token$/.test(String(u))) scopes.push(`${new URL(String(u)).host} ${new URLSearchParams(String(o.body)).get('scope')}`); return fetched(u, o); });
    answer = () => ({ value: [] });
    for (const [provider, baseUrl] of [['microsoft-365', 'https://graph.microsoft.us/v1.0'], ['azure', 'https://management.usgovcloudapi.net'], ['microsoft-365', 'https://microsoftgraph.chinacloudapi.cn/v1.0'], ['azure', undefined]] as const) { await connect(provider, baseUrl ? { baseUrl } : {}); await call('POST', `/api/admin/integrations/${id}/test`); }
    expect(scopes).toEqual(['login.microsoftonline.us https://graph.microsoft.us/.default', 'login.microsoftonline.us https://management.usgovcloudapi.net/.default', 'login.chinacloudapi.cn https://microsoftgraph.chinacloudapi.cn/.default', 'login.microsoftonline.com https://management.azure.com/.default']);
  });
});

describe('Azure', () => {
  const S1 = '/subscriptions/s-1', S2 = '/subscriptions/s-2', rg = `${S1}/resourceGroups/rg1/providers`, net = `${rg}/Microsoft.Network`, vault = `${rg}/Microsoft.RecoveryServices/vaults/vault1`, vnet = `${net}/virtualNetworks/hub`, web = `${S1}/resourceGroups/RG1/providers/Microsoft.Compute/virtualMachines/web1`;
  let arm: Rec;
  const vm = (at: string, name: string, more: Rec = {}) => ({ id: at, name, location: 'eastus', tags: { env: 'prod', apiKey: 'never-this' }, zones: ['1'], properties: {
    hardwareProfile: { vmSize: 'Standard_D2s_v5' }, timeCreated: '2024-01-02T00:00:00Z', licenseType: 'Windows_Server', storageProfile: { osDisk: { osType: 'Windows', diskSizeGB: 127 }, dataDisks: [{ lun: 0, diskSizeGB: 4096 }], imageReference: { offer: 'WindowsServer', sku: '2022-datacenter' } },
    osProfile: { computerName: name.toUpperCase(), adminUsername: 'azadmin', customData: 'never-this' }, userData: 'never-this', networkProfile: { networkInterfaces: [{ id: `${net}/networkInterfaces/nic1`.toUpperCase() }] }, ...more } });
  beforeEach(() => {
    arm = {
      '/subscriptions': [{ id: S1, subscriptionId: 's-1', displayName: 'Prod', tenantId: 'ten', state: 'Enabled' }, { id: S2, subscriptionId: 's-2', displayName: 'Old', tenantId: 'ten', state: 'Disabled' }],
      [`${S1}/providers/Microsoft.Compute/virtualMachines`]: [vm(web, 'web1')], [`${S2}/providers/Microsoft.Compute/virtualMachines`]: [vm(`${S2}/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/old1`, 'old1', { networkProfile: {} })],
      [`${S1}/providers/Microsoft.Compute/skus`]: [{ resourceType: 'virtualMachines', name: 'Standard_D2s_v5', locations: ['eastus'], capabilities: [{ name: 'vCPUs', value: '2' }, { name: 'MemoryGB', value: '8' }] }, { resourceType: 'disks', name: 'Premium_LRS' }],
      [`${S1}/providers/Microsoft.Network/networkInterfaces`]: [{ id: `${net}/networkInterfaces/nic1`, name: 'nic1', properties: { macAddress: '00-0D-3A-11-22-33', virtualMachine: { id: web.replace('RG1', 'rg1') }, ipConfigurations: [{ properties: { privateIPAddress: '10.1.0.4', subnet: { id: `${vnet}/subnets/servers` }, publicIPAddress: { id: `${net}/publicIPAddresses/ip1` } } }] } }],
      [`${S1}/providers/Microsoft.Network/publicIPAddresses`]: [{ id: `${net}/publicIPAddresses/ip1`, properties: { ipAddress: '203.0.113.5' } }, { id: `${net}/publicIPAddresses/ipgw`, properties: { ipAddress: '203.0.113.9' } }],
      [`${S1}/providers/Microsoft.Network/virtualNetworks`]: [{ id: vnet, name: 'hub', location: 'eastus', properties: { addressSpace: { addressPrefixes: ['10.1.0.0/16', 'fd00::/48'] }, dhcpOptions: { dnsServers: ['10.1.0.10'] }, virtualNetworkPeerings: [{ name: 'to-spoke', properties: { peeringState: 'Connected', remoteVirtualNetwork: { id: `${net}/virtualNetworks/spoke` } } }],
        subnets: [{ id: `${vnet}/subnets/servers`, name: 'servers', properties: { addressPrefix: '10.1.0.0/24' } }, { id: `${vnet}/subnets/both`, name: 'both', properties: { addressPrefixes: ['10.1.2.0/24', 'fd00:0:0:2::/64'] } }] } }],
      ...Object.fromEntries(['Network/virtualNetworks', 'Network/networkInterfaces', 'Network/publicIPAddresses', 'RecoveryServices/vaults'].map((x) => [`${S2}/providers/Microsoft.${x}`, []])), [`${S2}/resources`]: [],
      [`${S1}/resources`]: (q: URLSearchParams) => { const type = /'Microsoft\.Network\/(\w+)'/.exec(q.get('$filter') ?? '')![1]!; return [{ id: `${net}/${type}/x`, name: 'x' }]; },
      [`${net}/virtualNetworkGateways`]: [{ id: `${net}/virtualNetworkGateways/gw1`, name: 'gw1', location: 'eastus', properties: { gatewayType: 'Vpn', vpnType: 'RouteBased', activeActive: false, sku: { name: 'VpnGw1' }, ipConfigurations: [{ properties: { publicIPAddress: { id: `${net}/publicIPAddresses/ipgw` } } }], vpnClientConfiguration: { vpnClientAddressPool: { addressPrefixes: ['172.16.0.0/24'] }, vpnClientProtocols: ['OpenVPN'], radiusServerSecret: 'never-this' } } }],
      [`${net}/connections`]: [{ id: `${net}/connections/hq`, name: 'hq', properties: { connectionType: 'IPsec', connectionProtocol: 'IKEv2', sharedKey: 'never-this', authorizationKey: 'never-this', virtualNetworkGateway1: { id: `${net}/virtualNetworkGateways/GW1` }, localNetworkGateway2: { id: `${net}/localNetworkGateways/hq-fw` }, ipsecPolicies: [{ ikeEncryption: 'AES256', ikeIntegrity: 'SHA256', dhGroup: 'DHGroup14', ipsecEncryption: 'AES256', ipsecIntegrity: 'SHA256', pfsGroup: 'None' }] } }],
      [`${net}/localNetworkGateways`]: [{ id: `${net}/localNetworkGateways/hq-fw`, name: 'hq-fw', properties: { gatewayIpAddress: '198.51.100.1', localNetworkAddressSpace: { addressPrefixes: ['192.168.1.0/24'] } } }],
      [`${S1}/providers/Microsoft.RecoveryServices/vaults`]: [{ id: vault, name: 'vault1', location: 'eastus' }],
      [`${vault}/backupProtectedItems`]: [
        { id: `${vault}/x/VM;web1`, name: 'VM;web1', properties: { protectedItemType: 'Microsoft.Compute/virtualMachines', friendlyName: 'web1', virtualMachineId: web, sourceResourceId: web, protectionState: 'Protected', lastBackupStatus: 'Completed', lastBackupTime: ago(5), policyId: `${vault}/backupPolicies/weekly` } },
        { id: `${vault}/x/VM;gone`, name: 'VM;gone', properties: { friendlyName: 'gone', protectionState: 'ProtectionStopped', lastBackupStatus: 'Completed', lastBackupTime: ago(300), policyId: `${vault}/backupPolicies/daily` } }],
      [`${vault}/backupPolicies`]: [
        { id: `${vault}/backupPolicies/weekly`, name: 'weekly', properties: { backupManagementType: 'AzureIaasVM', schedulePolicy: { schedulePolicyType: 'SimpleSchedulePolicy', scheduleRunFrequency: 'Weekly', scheduleRunDays: ['Sunday'], scheduleRunTimes: ['2018-01-24T22:00:00Z'] }, retentionPolicy: { retentionPolicyType: 'LongTermRetentionPolicy', weeklySchedule: { retentionDuration: { count: 12, durationType: 'Weeks' } } }, timeZone: 'UTC' } },
        { id: `${vault}/backupPolicies/daily`, name: 'daily', properties: { policyType: 'V2', schedulePolicy: { schedulePolicyType: 'SimpleSchedulePolicyV2', scheduleRunFrequency: 'Daily', dailySchedule: { scheduleRunTimes: ['2026-01-24T19:30:00Z'] } }, retentionPolicy: { dailySchedule: { retentionDuration: { count: 30, durationType: 'Days' } } }, timeZone: 'UTC' } },
        { id: `${vault}/backupPolicies/unused`, name: 'unused', properties: {} }],
    };
    answer = (url) => { const a = arm[url.pathname]; if (a === undefined || a instanceof Response) return a; return { value: typeof a === 'function' ? a(url.searchParams) : a }; };
  });

  it('machines with all disks, size, image, tags and backup, and never a secret', async () => {
    await start('azure');
    expect(await named('web1')).toMatchObject({ layout: 'virtual-machines', 'Operating System': 'Windows, made from WindowsServer 2022-datacenter', Storage: '127 GB + 4096 GB', vCPUs: '2', RAM: '8 GB', 'IP Address': '10.1.0.4', 'Public IP': '203.0.113.5', 'Admin user': 'azadmin', 'License brought along': 'Windows Server', 'Azure tags': 'env: prod', 'Availability zone': '1', Created: '2024-01-02', 'Azure Backup': 'vault1, policy weekly' });
    expect(await named('old1')).toMatchObject({ 'Azure Backup': 'Not protected' });
    expect(await named('Prod')).toMatchObject({ layout: 'cloud-accounts', 'Virtual networks': 'hub (eastus): 10.1.0.0/16, fd00::/48, DNS 10.1.0.10, peered with spoke' });
    expect((await t.asAdmin({ method: 'GET', url: '/api/workspace' })).body).not.toMatch(/never-this/);
    arm[`${S1}/providers/Microsoft.Network/networkInterfaces`][0].properties.ipConfigurations[0].properties.publicIPAddress = undefined; seen = []; await sync();
    expect((await named('web1'))['Public IP']).toBeUndefined();
    expect(asked('/skus')).toBe(0); // once a day per region
  });

  it('VPN gateways with both ends of each tunnel, without the keys', async () => {
    await start('azure');
    expect(await named('gw1')).toMatchObject({ layout: 'network-devices', 'Device type': 'VPN gateway', Model: 'VpnGw1', 'VPN type': 'RouteBased', 'VPN for people': '172.16.0.0/24, OpenVPN', 'VPN connections': 'hq: IPsec with hq-fw (198.51.100.1), networks 192.168.1.0/24, IKEv2, IKE AES256/SHA256/DHGroup14, IPsec AES256/SHA256/no PFS' });
    expect(Object.values(await named('gw1'))).toContain('203.0.113.9');
    expect(seen.some((u) => /sharedkey/i.test(u.pathname))).toBe(false);
  });

  it('a vault is a Backup record, and a weekly backup is not called late', async () => {
    await start('azure');
    expect(await named('vault1')).toMatchObject({ layout: 'backup', 'Backup Technology': 'Azure Backup', 'Backup health': '1 of 2 need attention', 'Protected systems': `gone, last backup ${day(-300)}, paused\nweb1, last backup ${day(-5)}`, 'Backup schedule': 'daily: every day at 19:30 UTC, kept 30 days\nweekly: every week on Sunday at 22:00 UTC, kept 12 weeks' });
  });

  it('one subscription that refuses does not stop the others, and nothing of it counts as removed', async () => {
    await start('azure'); arm[`${S2}/providers/Microsoft.Compute/virtualMachines`] = no(403); arm[`${vault}/backupProtectedItems`] = no(403); arm[`${S1}/resources`] = no(403);
    expect(await sync()).toMatchObject({ status: 'ok', note: expect.stringContaining('machines of Old unavailable') });
    for (const name of ['old1', 'web1', 'vault1', 'gw1']) expect(await named(name)).toMatchObject({ 'Azure status': 'Active' });
    expect(await named('web1')).toMatchObject({ 'Azure Backup': 'vault1, policy weekly' });
    arm[`${S1}/providers/Microsoft.Compute/virtualMachines`] = []; await sync(); expect(await named('web1')).toMatchObject({ 'Azure status': 'Removed from Azure' });
  });

  it('subnets become networks with the machines in them', async () => {
    await t.db.prepare('DELETE FROM networks').run(); await start('azure');
    const own = async () => ((await call('GET', '/api/workspace')).networks as Rec[]).filter((n) => n.details.from).sort((a, b) => a.cidr.localeCompare(b.cidr));
    expect(await own()).toMatchObject([
      { company: 'exampleco', name: 'servers', cidr: '10.1.0.0/24', status: 'Active', details: { from: 'Azure', site: 'hub', gateway: '10.1.0.1', dhcp: 'Azure gives out addresses', dns: '10.1.0.10', reserved: ['10.1.0.1 to 10.1.0.3 (Azure)'] } }, { name: 'both', cidr: '10.1.2.0/24' }]);
    expect(await t.db.prepare("SELECT i.name, i.mac, a.name AS asset FROM ip_addresses i JOIN assets a ON a.id = i.asset_id WHERE i.address = '10.1.0.4'").get()).toMatchObject({ name: 'web1', mac: '00:0d:3a:11:22:33', asset: 'web1' });
    // Refused is not gone.
    arm[`${S1}/providers/Microsoft.Network/virtualNetworks`] = no(403); expect(await sync('networks')).toMatchObject({ status: 'ok', note: expect.stringContaining('networks of Prod unavailable') });
    expect((await own()).map((n) => n.status)).toEqual(['Active', 'Active']);
  });

  it('follows pages and refuses one on another host', async () => {
    let next = 'https://management.azure.com/page2';
    answer = (url) => (url.pathname === '/subscriptions' ? { value: [{ id: S1, subscriptionId: 's-1', displayName: 'Prod' }], nextLink: next } : url.pathname === '/page2' ? { value: [{ id: S2, subscriptionId: 's-2', displayName: 'Old' }] } : { value: [] });
    await connect('azure'); await sync();
    expect((await call('GET', `/api/admin/integrations/${id}/sources`)).items).toHaveLength(2);
    next = 'https://evil.example/page2'; expect(await sync()).toMatchObject({ status: 'error', error: expect.stringContaining('another host') });
    expect(seen.some((u) => u.host === 'evil.example')).toBe(false);
  });
});
