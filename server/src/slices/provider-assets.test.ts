/* Meraki, Datto, Slide, Pax8, Microsoft 365 and Azure as assets. The answers have the shapes of the providers' own API
   descriptions. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PACE } from '../integrations/adapters/meraki-api.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp;
beforeEach(async () => { PACE.perSecond = 1e6; t = await makeTestApp(); });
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
  expect(assets).toMatchObject([{ layout: 'backup', name: 'ExampleCo-SIRIS', 'Backup Technology': 'Datto BCDR', Model: 'S5-X', 'Service until': '2028-05-01', 'Warranty End': '2027-04-01', 'Backup health': '1 of 2 need attention', 'Local storage': '812 GB used, 1.2 TB free', 'Alerts in the last 24 hours': '1' }]);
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

const lines = (v: string | undefined) => (v ?? '').split('\n');
it('Datto: everything else the API knows about an appliance and its systems', async () => {
  const seconds = (days: number) => Math.floor((Date.now() - days * DAY) / 1000), day = (days: number) => ago(days).slice(0, 10);
  const routes: Rec = {
    '/v1/bcdr/device': { pagination: { totalPages: 1 }, items: [{ serialNumber: 'SN100', name: 'SIRIS', model: 'S5-X', organizationId: 7, organizationName: 'ExampleCo', lastSeenDate: ago(0), registrationDate: '2024-02-03T00:00:00+00:00', region: { location: 'Pennsylvania', provider: 'azure' },
      offsiteStorageUsed: { size: 3, units: 'TB' }, protectedSpace: { size: 900, units: 'GB' }, alertCount: 1, activeTickets: 2, uptime: 3 * 86400 }] },
    '/v1/bcdr/device/SN100/asset': [
      { name: 'DC01', assetId: 1, type: 'agent', os: 'Windows Server 2022', localIp: '10.0.0.5', agentVersion: '3.0.1', lastSnapshot: seconds(0), latestOffsite: seconds(1), localSnapshots: 45, protectedVolumeNames: ['C:\\'], unprotectedVolumeNames: ['E:\\'], lastScreenshotAttempt: seconds(0), lastScreenshotAttemptStatus: true,
        lastScreenshotUrl: 'https://device.dattobackup.com/x?cb=signed', protectedMachine: { mac: 'ab12', serial: '9720' },
        backups: [{ timestamp: ago(2), backup: { status: 'success' } }, { timestamp: ago(0), backup: { status: 'failure', errorMessage: 'VSS writer\n timed out' }, localVerification: { status: 'error', errors: [{ errorMessage: 'Missing volume' }] }, advancedVerification: { screenshotVerification: { status: 'success' } } }] },
      { name: 'Files', assetId: 2, type: 'share', lastSnapshot: seconds(0), lastScreenshotAttempt: 0 }, { name: 'GONE', isArchived: true, lastSnapshot: seconds(400) }],
    '/v1/bcdr/device/SN100/alert': { pagination: { totalPages: 1 }, items: [{ type: 'Backup Failure Alert', threshold: 60, unit: 'Minutes', dateTriggered: ago(1) }] },
    '/v1/bcdr/device/SN100/vm-restores': { pagination: { totalPages: 1 }, items: [{ restoreId: 5, assetId: 1, cpuCount: 2, ramSize: 4096, networkName: 'br0' }] },
  };
  answers(routes);
  const r = await run('datto-bcdr', { publicKey: 'a', secretKey: 'b' }), a = r.assets[0]!;
  expect(a).toMatchObject({ 'Backup Type': 'Image', 'Offsite Provider': 'Datto Cloud', 'Offsite location': 'Pennsylvania', 'In service since': '2024-02-03', 'Protected data': '900 GB', 'Running since': day(3), 'Open tickets': '2',
    Alerts: `Backup Failure Alert, since ${day(1)}`, 'Running restores': 'DC01, 2 CPUs, 4 GB memory, network br0', 'Archived systems': `GONE, last backup ${day(400)}` });
  expect(lines(a['Protected systems'])).toEqual([`DC01, Windows Server 2022, last backup ${day(0)}, boots, last backup failed (VSS writer timed out), check failed (Missing volume)`, `Files, share, last backup ${day(0)}`]);
  expect(lines(a['System details'])).toEqual([`DC01: 10.0.0.5, backs up C:\\, not backed up E:\\, 45 local backups, offsite ${day(1)}, agent 3.0.1, MAC ab12`]);
  expect(JSON.stringify(a)).not.toContain('signed');
  // One list that does not answer must not claim that nothing is protected, and what is over is over.
  delete routes['/v1/bcdr/device/SN100/asset'];
  routes['/v1/bcdr/device'].items[0].alertCount = 0; routes['/v1/bcdr/device/SN100/alert'].items = []; routes['/v1/bcdr/device/SN100/vm-restores'].items = [];
  const later = await r.again();
  expect(later.run).toMatchObject({ status: 'ok', note: expect.stringContaining('protected systems of SIRIS unavailable') });
  expect(later.assets[0]).toMatchObject({ 'Backup health': '1 of 2 need attention', 'Protected systems': a['Protected systems'], Alerts: 'None', 'Running restores': 'None' });
});

it('Datto: SaaS Protection and cloud agents become records of their own, and stay when they do not answer', async () => {
  const sec = Math.floor(Date.now() / 1000), routes: Rec = {
    '/v1/bcdr/device': { pagination: { totalPages: 1 }, items: [{ serialNumber: 'SN1', name: 'SIRIS', organizationId: 7, organizationName: 'ExampleCo' }] }, '/v1/bcdr/device/SN1/asset': [], '/v1/bcdr/device/SN1/vm-restores': { items: [] },
    '/v1/saas/domains': [{ domain: 'example.com', saasCustomerId: 53, saasCustomerName: 'ExampleCo', organizationId: 7, organizationName: 'ExampleCo', seatsUsed: 15, productType: 'Office365', retentionType: 'ICR', backupStats: { activeServicesCount: 89, activeServicesWithRecentBackupCount: 71 } }],
    '/v1/saas/53/seats': [{ mainId: 'jo@example.com', seatType: 'User', seatState: 'Active' }, { mainId: 'al@example.com', seatType: 'User', seatState: 'Active' }, { mainId: 'x', seatType: 'Site', seatState: 'Active' }, { mainId: 'y', seatType: 'User', seatState: 'Paused' }],
    '/v1/saas/53/applications': [{ pagination: { totalPages: 1 }, items: [{ customerId: 53, suites: [{ suiteType: 'Office365', appTypes: [{ appType: 'Exchange', backupHistory: [{ endTime: sec - 90000, activeServiceCount: 9, activeServiceWithBackupCount: 1 }, { endTime: sec, activeServiceCount: 40, activeServiceWithBackupCount: 38 }] }] }] }] }],
    '/v1/dtc/assets': [{ assetUuid: 'u1', name: 'LT-JO', hostname: 'LT-JO', organizationId: 7, organizationName: 'ExampleCo', lastBackup: sec, screenshotSuccess: true, smbiosVendor: 'Dell', smbiosName: 'XPS', externalIp: '198.51.100.4', macAddress: 'aa', last10Backups: [{ timestamp: sec, backupStatus: true }] }],
    '/v1/bcdr/agent': { pagination: { totalPages: 1 }, clients: [] },
  };
  answers(routes);
  const r = await run('datto-bcdr', { publicKey: 'a', secretKey: 'b' });
  expect(r.sources).toEqual(['ExampleCo']);
  expect(r.assets).toMatchObject([
    { layout: 'backup', name: 'Datto Endpoint Backup', 'Backup Technology': 'Datto Endpoint Backup', 'Offsite Provider': 'Datto Cloud', 'Backup health': 'All 1 good', 'System details': 'LT-JO: Dell XPS, 198.51.100.4, MAC aa' },
    { layout: 'backup', name: 'SaaS Protection example.com', 'Backup Type': 'Microsoft 365', 'Backup Technology': 'Datto SaaS Protection', Retention: 'Infinite Cloud Retention', Seats: '15 used', 'Backup health': '71 of 89 services backed up in 24 hours', 'Protected items': 'Site: 1\nUser: 2, 1 Paused', Workloads: 'Exchange: 38 of 40 backed up' },
    { layout: 'backup', name: 'SIRIS', 'Backup health': 'Nothing protected' }]);
  expect(JSON.stringify(r.assets)).not.toContain('jo@example.com');
  delete routes['/v1/saas/domains']; delete routes['/v1/dtc/assets'];
  const later = await r.again();
  expect(later.run.note).toContain('SaaS Protection unavailable');
  expect(later.assets.map((a) => a['Datto status'])).toEqual(['Active', 'Active', 'Active']);
  routes['/v1/saas/domains'] = [];
  expect((await r.again()).assets.map((a) => a['Datto status'])).toEqual(['Active', 'Removed from Datto', 'Active']);
});

it('Datto: a SaaS customer without a domain goes by the name of the customer', async () => {
  const customer = (id: number, name: string) => ({ domain: '', saasCustomerId: id, saasCustomerName: name, organizationId: id, organizationName: name, productType: 'Office365' });
  answers({ '/v1/bcdr/device': { items: [] }, '/v1/saas/domains': [customer(1, 'ExampleCo'), customer(2, 'Globex')], '/v1/saas/1/applications': [{ items: [{ suites: [{ appTypes: [{ appType: 'Office365SharePoint', backupHistory: [{ endTime: 1, activeServiceCount: 3, activeServiceWithBackupCount: 3 }] }] }] }] }] });
  const { assets } = await run('datto-bcdr', { publicKey: 'a', secretKey: 'b' });
  expect(assets.map((a) => [a.name, a.Workloads])).toEqual([['SaaS Protection ExampleCo', 'SharePoint: 3 of 3 backed up'], ['SaaS Protection Globex', undefined]]);
});

it('Slide: schedule, retention, network, alerts, recovery and Microsoft 365, without a single key', async () => {
  const day = (days: number) => ago(days).slice(0, 10), policy = { backup_schedule: { days: [1, 2, 3, 4, 5], start_hour: 8, end_hour: 18, interval_in_minutes: 60 }, local_retention_policy: { retention_policy_name: 'balanced', retention_policy_max_age_months: 12 } };
  const routes: Rec = {
    '/v1/client': { data: [{ client_id: 'c1', name: 'ExampleCo' }], pagination: {} },
    '/v1/device': { data: [{ device_id: 'd1', client_id: 'c1', display_name: 'Box HQ', hostname: 'slide-1', serial_number: 'SL-1', addresses: [{ mac: 'aa:bb', ips: ['10.0.0.8'] }], ip_addresses: ['192.0.2.1'], public_ip_address: '198.51.100.7', timezone: 'America/Chicago', image_version: '1.4', package_version: '9.2', up_to_date: false, online: true, storage_health: 'warning',
      cloud_agent_storage_used_bytes: 2 ** 40, total_agent_included_volume_used_bytes: 2 ** 39, resources: { cpu_count: 8, memory_total_bytes: 2 ** 35 }, remote_backup_mode: 'fallback', unresolved_alert_count: 1, booted_at: ago(3) }], pagination: {} },
    '/v1/agent': { data: [
      { agent_id: 'a1', device_id: 'd1', client_id: 'c1', display_name: 'FS01', os: 'Windows', os_version: '2022', agent_type: 'windows', agent_version: '1.2', addresses: [{ mac: 'cc', ips: ['10.0.0.5', 'fe80::1'] }], ...policy, encryption_algorithm: 'aes-256', local_storage_used_bytes: 2 ** 38, volumes: [{ include: true, mount_points: ['C:'] }, { include: false, mount_points: ['E:'] }],
        passphrases: [{ passphrase: 'hunter2' }], comments: 'Front desk', last_backup: { status: 'failed', error_message: 'VSS timeout' }, latest_snapshot: { backup_ended_at: ago(0), verify_boot_status: 'success', verify_fs_status: 'error', verify_service_status: 'success', verify_boot_screenshot_url: 'https://x/signed' }, latest_cloud_snapshot: { backup_ended_at: ago(1) }, replication_behind: true },
      { agent_id: 'a2', device_id: 'd1', client_id: 'c1', display_name: 'OLD', agent_type: 'windows', ...policy, sealed: true, latest_snapshot: { backup_ended_at: ago(0) } }], pagination: {} },
    '/v1/device/d1/network': { network_mode: 'static', network_address: '10.0.0.8/24', network_gateway: '10.0.0.1', dns_server_primary: '10.0.0.5' },
    '/v1/device/d1/vlan': { data: [{ vlan_id: 'v', vlan_tag: 20, name: 'Servers', network_mode: 'static', ip_address: '10.0.20.8/24' }] },
    '/v1/alert': (q: URLSearchParams) => ({ data: q.get('resolved') === 'false' ? [{ alert_id: 'x', alert_type: 'agent_backup_failed', priority: 'high', agent_id: 'a1', device_id: 'd1', created_at: ago(1) }] : [{}, {}], pagination: {} }),
    '/v1/network': { data: [{ network_id: 'n1', client_id: 'c1', name: 'DR LAN', router_prefix: '10.9.0.1/24', dhcp: true, dhcp_range_start: '10.9.0.50', dhcp_range_end: '10.9.0.99', internet: true, wg: true, wg_peers: [{ wg_private_key: 'topsecret' }], ipsec_conns: [{ name: 'HQ', psk: 'topsecret', local_addrs: ['198.51.100.4'], local_id: 'a_slide', local_networks: ['10.9.0.0/24'], remote_addrs: ['203.0.113.9'], remote_id: 'a_partner', remote_networks: ['10.0.0.0/24'] }], port_forwards: [{ proto: 'tcp', port: 443, dest: '10.9.0.5:443' }] }], pagination: {} },
    '/v1/hypervisor': { data: [{ hypervisor_id: 'h1', device_id: 'd1', display_name: 'HV01', hypervisor_type: 'hyperv', protected_guest_count: 4, unprotected_guest_count: 2 }], pagination: {} },
    '/v1/restore/virt': { data: [{ virt_id: 'v1', agent_id: 'a1', device_id: 'd1', state: 'running', cpu_count: 2, memory_in_mb: 4096, vnc_password: 'topsecret' }], pagination: {} },
    '/v1/saas/tenant': { tenants: [{ tenant_id: 't1', client_id: 'c1', display_name: 'ExampleCo', primary_domain: 'example.com', platform: 'microsoft', status: 'protected' }] },
    '/v1/saas/tenant/t1': { tenant_id: 't1', retention_years: 7, auto_protection_enabled: true, auto_protect_types: ['user'] },
    '/v1/saas/application': { applications: [{ application_id: 'p1', tenant_id: 't1', type: 'exchange', status: 'protected', last_backup_at: ago(0) }, { application_id: 'p2', tenant_id: 't1', type: 'exchange', status: 'unprotected' }, { application_id: 'p3', tenant_id: 't1', type: 'onedrive', status: 'protected', last_backup_at: ago(9) }] },
  };
  const seen = answers(routes), r = await run('slide-bcdr', { apiKey: 'k' }), [box, saas, nets] = r.assets;
  expect(box).toMatchObject({ name: 'Box HQ', 'Backup Type': 'Image', 'Backup Window': 'Mon to Fri, 08:00 to 18:00', 'Backup Frequency': 'Every hour', 'Local Retention Policy': 'Balanced, 12 months', 'Offsite Provider': 'Slide Cloud', 'IP address': '10.0.0.8', 'Public IP address': '198.51.100.7', 'Time zone': 'America/Chicago', Hostname: 'slide-1',
    'Network settings': 'Static 10.0.0.8/24, gateway 10.0.0.1, DNS 10.0.0.5', VLANs: '20 Servers, 10.0.20.8/24', Hardware: '8 CPUs, 32 GB memory', 'Software version': '1.4, package 9.2, update available', 'Storage health': 'Warning', Connection: 'Online', 'Running since': day(3), 'Protected data': '512 GB', 'Remote backup': 'Over the internet when the local network is out of reach',
    'Backup health': '2 of 2 need attention', Alerts: `Agent backup failed, FS01, high, since ${day(1)}`, Hypervisors: 'HV01 (Hyper-V), 4 protected, 2 not protected', 'Running restores': 'FS01, running, 2 CPUs, 4 GB memory' });
  expect(nets).toMatchObject({ name: 'Slide recovery networks', 'Recovery networks': 'DR LAN: 10.9.0.1/24, DHCP 10.9.0.50 to 10.9.0.99, internet, WireGuard, tcp 443 to 10.9.0.5:443' });
  expect(lines(box!['Protected systems'])).toEqual([`FS01, Windows 2022, last backup ${day(0)}, boots, last backup failed (VSS timeout), file system check failed, cloud copy behind`, `OLD, last backup ${day(0)}, encryption key locked`]);
  expect(lines(box!['System details'])[0]).toBe(`FS01: 10.0.0.5, backs up C:, not backed up E:, 256 GB local, offsite ${day(1)}, encrypted aes-256, agent 1.2, Front desk`);
  expect(saas).toMatchObject({ layout: 'backup', name: 'Microsoft 365 backup example.com', 'Backup Type': 'Microsoft 365', 'Backup Technology': 'Slide SaaS', Retention: '7 years', 'Offsite Provider': 'Slide Cloud', Service: 'Protected', 'Auto-protect': 'user', 'Backup health': '1 of 2 need attention', Workloads: `Exchange: 1 protected, 1 not protected, last backup ${day(0)}\nOnedrive: 1 protected, last backup ${day(9)}, 1 without a recent backup` });
  expect(JSON.stringify(r.assets)).not.toMatch(/hunter2|topsecret|signed/);
  expect(seen.some((u) => u.startsWith('/v1/alert?') && u.includes('resolved=false'))).toBe(true);
  // A key that may not see the extras still imports the box, and the Microsoft 365 record is not called removed.
  for (const p of ['/v1/alert', '/v1/network', '/v1/saas/tenant', '/v1/device/d1/network']) delete routes[p];
  const later = await r.again();
  expect(later.run).toMatchObject({ status: 'ok', note: expect.stringContaining('alerts unavailable') });
  expect(later.assets.map((a) => a['Slide status'])).toEqual(['Active', 'Active', 'Active']);
});

it('Slide: a box shared by several clients shows each client only its own systems', async () => {
  const agent = (id: string, client: string, name: string) => ({ agent_id: id, device_id: 'd1', client_id: client, display_name: name, latest_snapshot: { backup_ended_at: ago(0) } });
  answers({
    '/v1/client': { data: [{ client_id: 'c1', name: 'ExampleCo' }, { client_id: 'c2', name: 'Globex' }], pagination: {} },
    '/v1/device': { data: [{ device_id: 'd1', client_id: 'c1', display_name: 'Shared Box', serial_number: 'SL-1', multi_tenant: true }], pagination: {} },
    '/v1/agent': { data: [agent('a1', 'c1', 'FS01'), agent('a2', 'c2', 'GLOBEX-DC')], pagination: {} },
    '/v1/alert': { data: [{ alert_type: 'agent_not_backing_up', agent_id: 'a2', device_id: 'd1', created_at: ago(1) }], pagination: {} },
    '/v1/restore/virt': { data: [{ agent_id: 'a2', device_id: 'd1', state: 'running' }], pagination: {} },
  });
  const { assets } = await run('slide-bcdr', { apiKey: 'k' }), of = (n: string) => assets.find((a) => a.name === n)!;
  expect(assets.map((a) => a.name)).toEqual(['Shared Box', 'Slide backup']);
  expect(JSON.stringify(of('Shared Box'))).not.toContain('GLOBEX');
  expect(of('Slide backup')['Protected systems']).toMatch(/^GLOBEX-DC/);
  expect(of('Slide backup').Alerts).toContain('GLOBEX-DC');
});

it('Pax8: subscriptions become licenses with the date the commitment ends', async () => {
  answers({
    '/v1/companies': { content: [{ id: 'co1', name: 'ExampleCo' }], page: { totalPages: 1 } },
    '/v1/subscriptions': { content: [{ id: 's1', companyId: 'co1', productName: 'Microsoft 365 Business Premium', quantity: 25, price: 22, currencyCode: 'USD', billingTerm: 'Monthly', status: 'Active', startDate: '2026-02-01', commitmentTerm: { term: '1-Year', endDate: '2027-02-01' } }, { id: 's2', companyId: 'co1', productName: 'Old', status: 'Cancelled', quantity: 1 }], page: { totalPages: 1 } },
  });
  const { assets } = await run('pax8', { clientId: 'a', clientSecret: 'b' });
  expect(assets).toMatchObject([{ layout: 'licenses', name: 'Microsoft 365 Business Premium', 'Seats Purchased': '25', 'Renewal Date': '2027-02-01', 'Client price': '22.00 USD, billed monthly', 'License Type': '1-Year, billed monthly', 'Bought through': 'Pax8' }]);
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
  expect(assets).toMatchObject([{ layout: 'cloud-accounts', name: 'Prod', Provider: 'Microsoft Azure', 'Account / Tenant ID': 's-1' }, { layout: 'virtual-machines', name: 'web1', 'Operating System': 'Windows, made from WindowsServer 2022-datacenter', 'IP Address': '10.1.0.4', 'Public IP': '203.0.113.5', 'Azure size': 'Standard_D2s_v5', 'Resource group': 'RG1' }]);
});

describe('backup verdicts', () => {
  it('knows stale, paused, failed and untested machines apart', async () => {
    const { backupFacts, dateOf } = await import('../integrations/adapters/assets.js'), now = Date.now(), m = (o: object) => ({ name: 'A', os: '', lastBackup: now, paused: false, ...o });
    const lines = (list: object[]) => backupFacts('', list.map(m) as never, now).map((f) => f.value);
    expect(lines([])).toEqual(['Nothing protected', '', '']);
    expect(lines([{}])[0]).toBe('All 1 good');
    expect(lines([{ paused: true, lastBackup: 0 }, { name: 'B', lastBackup: 0 }, { name: 'C', error: 'x' }])[0]).toBe('3 of 3 need attention');
    expect([dateOf('Feb 8, 2028 UTC'), dateOf(1584817262), dateOf(null), dateOf('0001-01-01T00:00:00Z'), dateOf('soon')]).toEqual(['2028-02-08', '2020-03-21', '', '', '']);
  });
});
