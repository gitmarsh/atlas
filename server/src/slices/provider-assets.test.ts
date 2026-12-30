/* Meraki, Datto, Slide, Pax8, Microsoft 365 and Azure as assets. The answers have the shapes of the providers' own API
   descriptions (Datto: the OpenAPI file used by the community clients). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp;
beforeEach(async () => { t = await makeTestApp(); });
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });
const DAY = 86400e3, ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => (await t.asAdmin({ method, url, ...(payload ? { payload } : {}) })).json();
function answers(routes: Record<string, unknown>) {
  const seen: string[] = [];
  vi.stubGlobal('fetch', async (u: URL | string) => {
    const url = new URL(String(u)); seen.push(url.pathname + url.search);
    const a = /\/token$/.test(url.pathname) ? { access_token: 't' } : routes[url.pathname];
    if (a instanceof Response) return a.clone();
    return new Response(JSON.stringify(typeof a === 'function' ? a(url.searchParams) : a ?? { message: 'no such page' }), { status: a === undefined ? 404 : 200 });
  });
  return seen;
}
/** Connects, maps every source to ExampleCo, syncs, and returns what became of it. */
async function run(provider: string, credentials: object, mapTo: string | null = 'exampleco') {
  const { id } = await call('POST', '/api/admin/integrations', { provider, credentials, schedule: 'manual' }), sync = async () => (await call('POST', `/api/admin/integrations/${id}/sync`, {})).runs[0];
  const first = await sync(), sources = (await call('GET', `/api/admin/integrations/${id}/sources`)).items as Rec[];
  if (mapTo) await call('PUT', `/api/admin/integrations/${id}/sources`, { items: sources.map((s) => ({ kind: s.kind, id: s.id, companyId: mapTo })) });
  const result = await sync();
  const assets = async () => ((await call('GET', '/api/workspace')).assets as Rec[]).filter((a) => a.synced).map((a): Rec => ({ id: a.id, layout: a.layout, name: a.name, ...Object.fromEntries(a.fields.filter((f: Rec) => f.l && f.v).map((f: Rec) => [f.l, f.v])) })).sort((a, b) => a.name.localeCompare(b.name));
  return { first, sources: sources.map((s) => s.name), result, assets: await assets(), again: async () => ({ run: await sync(), assets: await assets() }) };
}

it('Meraki: devices land in the layout of their kind, and one organization is mapped by network', async () => {
  const routes: Rec = {
    '/api/v1/organizations': [{ id: 'o1', name: 'Our MSP' }],
    '/api/v1/organizations/o1/networks': [{ id: 'N1', name: 'ExampleCo HQ', url: 'https://n1.meraki.com/x' }],
    '/api/v1/organizations/o1/devices': [
      { serial: 'Q2MX', name: 'FW-HQ', model: 'MX68', mac: 'aa:bb', networkId: 'N1', productType: 'appliance', firmware: 'wired-18-1', address: '1 Main St\nAustin', tags: ['core'], lanIp: null },
      { serial: 'Q2SW', name: '', model: 'MS120-24P', mac: 'cc:dd', networkId: 'N1', productType: 'switch', lanIp: '10.0.0.2' }, { serial: 'Q2CAM', name: 'Lobby', model: 'MV2', networkId: 'N1', productType: 'camera' }],
    '/api/v1/organizations/o1/devices/availabilities': [{ serial: 'Q2MX', status: 'online' }],
    '/api/v1/organizations/o1/licenses/overview': { status: 'OK', expirationDate: 'Feb 8, 2028 UTC', licensedDeviceCounts: { MS: 4, MX: 1 } },
  };
  answers(routes);
  const r = await run('meraki', { apiKey: 'k' });
  expect(r.first.note).toContain('4 not mapped to a client');
  expect(r.sources).toEqual(['ExampleCo HQ', 'Our MSP']);
  expect(r.assets).toMatchObject([
    { layout: 'licenses', name: 'Cisco Meraki licensing', 'Renewal Date': '2028-02-08', 'Seats Purchased': '5' },
    { layout: 'firewalls', name: 'FW-HQ', Manufacturer: 'Cisco Meraki', Model: 'MX68', 'Serial Number': 'Q2MX', 'Firmware Version': 'wired-18-1', Location: '1 Main St, Austin', 'Meraki connection': 'online', 'Meraki link': 'https://n1.meraki.com/x' },
    { layout: 'security-cameras', name: 'Lobby', 'Manufacturer / Platform': 'Cisco Meraki MV2' }, { layout: 'switches', name: 'MS120-24P cc:dd', 'Management IP': '10.0.0.2' }]);
  expect((await call('GET', '/api/workspace')).expirations).toContainEqual({ asset: r.assets[0]!.id, type: 'Renewal Date', date: '2028-02-08' });
  // Gone from Meraki: marked, not deleted. A plan without the extras still syncs and says so.
  routes['/api/v1/organizations/o1/devices'] = routes['/api/v1/organizations/o1/devices'].slice(0, 2);
  delete routes['/api/v1/organizations/o1/devices/availabilities'];
  const later = await r.again();
  expect(later.run).toMatchObject({ status: 'ok', note: expect.stringContaining('device availability unavailable') });
  expect(later.assets.find((a) => a.name === 'Lobby')!['Meraki status']).toBe('Removed from Meraki');
});

const refused = (status: number, ...errors: string[]) => new Response(JSON.stringify({ errors }), { status });
it('Meraki: says why it was refused, and where to allow the address of the server', async () => {
  answers({ '/api/v1/organizations': refused(403, 'Your client IP address is not within an approved subnet for organization.') });
  const { id } = await call('POST', '/api/admin/integrations', { provider: 'meraki', credentials: { apiKey: 'k' }, schedule: 'manual' }), why = /^Provider answered 403: Your client IP address is not within an approved subnet for organization\. Allow the public address .* in Meraki, under Organization › Settings, or send Atlas through a proxy that is allowed \(ATLAS_PROXY\)$/;
  expect((await call('POST', `/api/admin/integrations/${id}/test`, {})).message).toMatch(why);
  expect((await call('POST', `/api/admin/integrations/${id}/sync`, {})).runs[0]).toMatchObject({ status: 'error', error: expect.stringMatching(why) });
});
it('Meraki: one organization that refuses does not stop the others, and its devices stay as they are', async () => {
  const org = (id: string, serial: string) => ({ [`/api/v1/organizations/${id}/networks`]: [{ id: `N-${id}`, name: `Site ${id}` }], [`/api/v1/organizations/${id}/devices`]: [{ serial, name: `FW-${id}`, model: 'MX68', networkId: `N-${id}`, productType: 'appliance' }] });
  const routes: Rec = { '/api/v1/organizations': [{ id: 'o1', name: 'Acme' }, { id: 'o2', name: 'Globex' }], ...org('o1', 'Q1'), ...org('o2', 'Q2') };
  answers(routes);
  const r = await run('meraki', { apiKey: 'k' }), state = (list: Rec[]) => list.map((a) => [a.name, a['Meraki status']]);
  expect(state(r.assets)).toEqual([['FW-o1', 'Active'], ['FW-o2', 'Active']]);
  routes['/api/v1/organizations/o2/networks'] = refused(403, 'Your client IP address is not within an approved subnet for organization.');
  let later = await r.again();
  expect(later.run).toMatchObject({ status: 'ok', note: expect.stringContaining('Globex was left out (Provider answered 403: Your client IP') });
  expect(state(later.assets)).toEqual([['FW-o1', 'Active'], ['FW-o2', 'Active']]);
  // Refused by all of them: that is a failure.
  routes['/api/v1/organizations/o1/networks'] = refused(403, 'no');
  later = await r.again();
  expect(later.run).toMatchObject({ status: 'error', error: expect.stringContaining('Provider answered 403') });
  expect(state(later.assets)).toEqual([['FW-o1', 'Active'], ['FW-o2', 'Active']]);
});

it('Datto: an appliance carries its machines, trouble first', async () => {
  const seconds = (days: number) => Math.floor((Date.now() - days * DAY) / 1000);
  answers({
    '/v1/bcdr/device': { pagination: { totalPages: 1 }, items: [
      { serialNumber: 'SN100', name: 'ExampleCo-SIRIS', model: 'S5-X', organizationId: 7, organizationName: 'ExampleCo', lastSeenDate: ago(0), servicePeriod: '2028-05-01T00:00:00+00:00', warrantyExpire: '2027-04-01T00:00:00+00:00', localStorageUsed: { size: 812, units: 'GB' }, localStorageAvailable: { size: 1.2, units: 'TB' }, internalIP: '10.0.0.9', alertCount: 1, remoteWebUrl: 'https://device.example/x', hidden: false },
      { serialNumber: 'OLD', name: 'Retired', hidden: true }] },
    '/v1/bcdr/device/SN100/asset': [
      { name: 'DC01', os: 'Windows Server 2022', lastSnapshot: seconds(0), lastScreenshotAttempt: seconds(0), lastScreenshotAttemptStatus: true, isPaused: false, isArchived: false },
      { name: 'SQL01', os: 'Windows Server 2019', lastSnapshot: seconds(9), lastScreenshotAttempt: seconds(9), lastScreenshotAttemptStatus: false }, { name: 'GONE', isArchived: true, lastSnapshot: 1 }],
  });
  const { assets, sources } = await run('datto-bcdr', { publicKey: 'a', secretKey: 'b' });
  expect(sources).toEqual(['ExampleCo']);
  expect(assets).toMatchObject([{ layout: 'backup', name: 'ExampleCo-SIRIS', 'Backup Technology': 'Datto BCDR', Model: 'S5-X', 'Service until': '2028-05-01', 'Warranty End': '2027-04-01', 'Backup health': '1 of 2 need attention', 'Local storage': '812 GB used, 1.2 TB free', 'Open alerts': '1' }]);
  const [worst, good] = assets[0]!['Protected systems'].split('\n');
  expect(worst).toMatch(/^SQL01, Windows Server 2019, last backup \d{4}-\d\d-\d\d, no recent backup, boot test failed$/);
  expect(good).toMatch(/^DC01, Windows Server 2022, last backup \d{4}-\d\d-\d\d, boots$/);
});

it('Slide: boxes by client, with the state of each agent', async () => {
  answers({
    '/v1/client': { data: [{ client_id: 'c1', name: 'ExampleCo' }], pagination: {} },
    '/v1/device': { data: [{ device_id: 'd1', client_id: 'c1', display_name: 'Box HQ', hostname: 'slide-1', serial_number: 'SL-1', hardware_model_name: 'Z1', ip_addresses: ['10.0.0.8'], storage_total_bytes: 2 ** 41, storage_used_bytes: 2 ** 40, storage_available_bytes: 2 ** 40, device_warranty_expiration_date: '2029-01-01T00:00:00Z', last_seen_at: ago(0) }], pagination: {} },
    '/v1/agent': { data: [{ agent_id: 'a1', device_id: 'd1', display_name: 'FS01', os: 'Windows', os_version: '2022', passphrases: [{ passphrase: 'hunter2' }], last_backup: { status: 'succeeded' }, latest_snapshot: { backup_ended_at: ago(0), verify_boot_status: 'success' } }], pagination: {} },
  });
  const { assets } = await run('slide-bcdr', { apiKey: 'k' });
  expect(assets).toMatchObject([{ layout: 'backup', name: 'Box HQ', 'Backup Technology': 'Slide BCDR', Model: 'Z1', 'Backup health': 'All 1 good', 'Local storage': '1 TB used, 1 TB free', 'Warranty End': '2029-01-01' }]);
  expect(JSON.stringify(assets)).not.toContain('hunter2');
});

it('Pax8: subscriptions become licenses with the date the commitment ends', async () => {
  answers({
    '/v1/companies': { content: [{ id: 'co1', name: 'ExampleCo' }], page: { totalPages: 1 } },
    '/v1/subscriptions': { content: [{ id: 's1', companyId: 'co1', productName: 'Microsoft 365 Business Premium', quantity: 25, price: 22, currencyCode: 'USD', billingTerm: 'Monthly', status: 'Active', startDate: '2026-02-01', commitmentTerm: { term: '1-Year', endDate: '2027-02-01' } }, { id: 's2', companyId: 'co1', productName: 'Old', status: 'Cancelled', quantity: 1 }], page: { totalPages: 1 } },
  });
  const { assets } = await run('pax8', { clientId: 'a', clientSecret: 'b' });
  expect(assets).toMatchObject([{ layout: 'licenses', name: 'Microsoft 365 Business Premium', 'Seats Purchased': '25', 'Renewal Date': '2027-02-01', Cost: '22.00 USD per seat', 'License Type': 'Monthly', Vendor: 'Pax8' }]);
});

it('Microsoft 365: licensed people and paid licenses, not shared mailboxes, guests and free add-ons', async () => {
  answers({
    '/v1.0/organization': { value: [{ id: 'ten', displayName: 'ExampleCo' }] },
    '/v1.0/subscribedSkus': { value: [{ skuId: 'k1', skuPartNumber: 'SPB', consumedUnits: 1, prepaidUnits: { enabled: 10 } }, { skuId: 'k2', skuPartNumber: 'FLOW_FREE', consumedUnits: 3, prepaidUnits: { enabled: 10000 } }] },
    '/v1.0/users': { value: [
      { id: 'u1', displayName: 'Dana Lee', userPrincipalName: 'dana@example.com', mail: 'dana@example.com', jobTitle: 'CFO', businessPhones: ['+1 555'], accountEnabled: true, userType: 'Member', assignedLicenses: [{ skuId: 'k1' }, { skuId: 'k2' }], createdDateTime: '2024-03-01T00:00:00Z' },
      { id: 'u2', displayName: 'Info', userPrincipalName: 'info@example.com', accountEnabled: false, assignedLicenses: [] }, { id: 'u3', displayName: 'Guest', userType: 'Guest', accountEnabled: true, assignedLicenses: [{ skuId: 'k1' }] }] },
  });
  const { assets } = await run('microsoft-365', { tenantId: 'ten', clientId: 'a', clientSecret: 'b' });
  expect(assets).toMatchObject([
    { layout: 'people', name: 'Dana Lee', Title: 'CFO', 'Email Address': 'dana@example.com', 'Microsoft 365 licenses': 'Microsoft 365 Business Premium', 'Office Phone number (DID)': '+1 555', Status: 'Active' },
    { layout: 'licenses', name: 'Microsoft 365 Business Premium', 'Seats Purchased': '10', 'Seats Used': '1', 'License Type': 'SPB' }]);
});

it('Azure: subscriptions and machines with their addresses', async () => {
  const sub = '/subscriptions/s-1', nic = `${sub}/resourceGroups/rg1/providers/Microsoft.Network/networkInterfaces/nic1`, ip = `${sub}/resourceGroups/rg1/providers/Microsoft.Network/publicIPAddresses/ip1`;
  answers({
    '/subscriptions': { value: [{ id: sub, subscriptionId: 's-1', displayName: 'Prod', tenantId: 'ten', state: 'Enabled' }] },
    [`${sub}/providers/Microsoft.Compute/virtualMachines`]: { value: [{ id: `${sub}/resourceGroups/RG1/providers/Microsoft.Compute/virtualMachines/web1`, name: 'web1', location: 'eastus', properties: { hardwareProfile: { vmSize: 'Standard_D2s_v5' }, storageProfile: { osDisk: { osType: 'Windows', diskSizeGB: 127 }, imageReference: { offer: 'WindowsServer', sku: '2022-datacenter' } }, osProfile: { computerName: 'WEB1' }, networkProfile: { networkInterfaces: [{ id: nic.toUpperCase() }] } } }] },
    [`${sub}/providers/Microsoft.Network/networkInterfaces`]: { value: [{ id: nic, properties: { ipConfigurations: [{ properties: { privateIPAddress: '10.1.0.4', publicIPAddress: { id: ip } } }] } }] },
    [`${sub}/providers/Microsoft.Network/publicIPAddresses`]: { value: [{ id: ip, properties: { ipAddress: '203.0.113.5' } }] },
  });
  const { assets } = await run('azure', { tenantId: 'ten', clientId: 'a', clientSecret: 'b' });
  expect(assets).toMatchObject([{ layout: 'cloud-accounts', name: 'Prod', Provider: 'Microsoft Azure', 'Account / Tenant ID': 's-1' }, { layout: 'virtual-machines', name: 'web1', 'Operating System': 'WindowsServer 2022-datacenter', 'IP Address': '10.1.0.4', 'Public IP': '203.0.113.5', 'Azure size': 'Standard_D2s_v5', 'Resource group': 'RG1' }]);
});

describe('backup verdicts', () => {
  it('knows stale, paused, failed and untested machines apart', async () => {
    const { backupFacts, dateOf } = await import('../integrations/adapters/assets.js'), now = Date.now(), m = (o: object) => ({ name: 'A', os: '', lastBackup: now, paused: false, ...o });
    const lines = (list: object[]) => backupFacts('', list.map(m) as never, now).map((f) => f.value);
    expect(lines([])).toEqual(['Nothing protected', '']);
    expect(lines([{}])[0]).toBe('All 1 good');
    expect(lines([{ paused: true, lastBackup: 0 }, { name: 'B', lastBackup: 0 }, { name: 'C', error: 'x' }])[0]).toBe('3 of 3 need attention');
    expect([dateOf('Feb 8, 2028 UTC'), dateOf(1584817262), dateOf(null), dateOf('0001-01-01T00:00:00Z'), dateOf('soon')]).toEqual(['2028-02-08', '2020-03-21', '', '', '']);
  });
});
