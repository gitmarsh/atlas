/* Datto and Slide: whose data goes on which record, what is said about it, and the relations to the protected systems.
   The answers have the shapes of the two OpenAPI files (api.datto.com/v1/api/spec/raw, api.slide.tech/openapi.json). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backupFacts } from '../integrations/adapters/assets.js';
import { eachSeq, mapSeq } from '../lib/seq.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp, routes: Rec, seen: string[], id: string;
const DAY = 86400e3, ago = (days: number) => new Date(Date.now() - days * DAY).toISOString(), sec = (days: number) => Math.floor((Date.now() - days * DAY) / 1000), day = (days: number) => ago(days).slice(0, 10);
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return r.body ? r.json() : null; };
const refused = (status: number, message = 'insufficient permissions') => new Response(JSON.stringify({ message }), { status });
beforeEach(async () => {
  t = await makeTestApp(); routes = {}; seen = [];
  vi.stubGlobal('fetch', async (u: URL | string) => {
    const url = new URL(String(u)), a = routes[url.pathname]; seen.push(url.pathname + url.search);
    if (a instanceof Response) return a.clone();
    return new Response(JSON.stringify(typeof a === 'function' ? a(url.searchParams) : a ?? { message: 'no such page' }), { status: a === undefined ? 404 : 200 });
  });
});
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });

const sync = async () => (await call('POST', `/api/admin/integrations/${id}/sync`, {})).runs[0] as Rec;
/** Connects and gives every source a client of its own; ExampleCo is there already. */
async function connect(provider: 'datto-bcdr' | 'slide-bcdr') {
  id = (await call('POST', '/api/admin/integrations', { provider, credentials: provider === 'datto-bcdr' ? { publicKey: 'a', secretKey: 'b' } : { apiKey: 'k' }, schedule: 'manual' })).id;
  await sync();
  const { items } = await call('GET', `/api/admin/integrations/${id}/sources`);
  await call('PUT', `/api/admin/integrations/${id}/sources`, { items: (items as Rec[]).map((s) => ({ kind: s.kind, id: s.id, ...(s.name === 'ExampleCo' ? { companyId: 'exampleco' } : { companyId: null, create: true }) })) });
  seen = [];
  return await sync();
}
/** The record the connection made for something, by its id there. */
async function record(external: string): Promise<Rec> {
  const a = await t.db.prepare('SELECT a.id, a.name, c.name AS client FROM asset_links l JOIN assets a ON a.id = l.asset_id JOIN companies c ON c.id = a.company_id WHERE l.integration_id = ? AND l.external_id = ?').get(id, external) as Rec;
  if (!a) return {};
  return { ...a, ...Object.fromEntries((await t.db.prepare("SELECT label, value FROM asset_fields WHERE asset_id = ? AND label IS NOT NULL AND value <> ''").all(a.id) as Rec[]).map((f) => [f.label, f.value])) };
}
const lines = (v: string | undefined) => (v ?? '').split('\n');
const stored = async () => JSON.stringify(await mapSeq(['asset_fields', 'assets', 'asset_links', 'integration_objects', 'integration_runs'], (x) => t.db.prepare(`SELECT * FROM ${x}`).all()));
const page = (...data: Rec[]) => ({ data, pagination: {} });

describe('Slide', () => {
  const agent = (n: string, client: string | undefined, name: string, more: Rec = {}): Rec => ({ agent_id: n, device_id: 'd1', client_id: client, display_name: name, hostname: name, os: 'windows', agent_type: 'windows', agent_mode: 'server', passphrases: [], alert_configs: [], latest_snapshot: { backup_ended_at: ago(0) }, ...more });
  const box = (more: Rec = {}): Rec => ({ device_id: 'd1', client_id: 'c1', display_name: 'Box', hostname: 'slide-1', serial_number: 'SL-1', multi_tenant: false, service_status: 'active', ...more });
  const host = (n: string, on: string, name: string, more: Rec = {}): Rec => ({ hypervisor_id: n, agent_id: on, device_id: 'd1', display_name: name, hypervisor_type: 'hyperv', protected_guest_count: 1, unprotected_guest_count: 0, ...more });
  beforeEach(() => {
    routes = {
      '/v1/client': page({ client_id: 'c1', name: 'ExampleCo' }, { client_id: 'c2', name: 'Globex' }), '/v1/device': page(box()), '/v1/agent': page(agent('a1', 'c1', 'FS01')),
      '/v1/device/d1/network': { network_mode: 'dhcp' }, '/v1/device/d1/vlan': { data: [] }, '/v1/alert': page(), '/v1/network': page(), '/v1/hypervisor': page(), '/v1/restore/virt': page(), '/v1/billing/subscription': page(), '/v1/saas/tenant': { tenants: [] },
    };
  });

  it('a shared box says nothing about the other clients on it', async () => {
    Object.assign(routes, {
      '/v1/device': page(box({ multi_tenant: true, unresolved_alert_count: 5, total_agent_included_volume_used_bytes: 2 ** 41, cloud_agent_storage_used_bytes: 2 ** 41 })),
      '/v1/agent': page(agent('a1', 'c1', 'HV-HOME', { cloud_storage_used_bytes: 2 ** 30 }), agent('a2', 'c2', 'HV-GLOBEX'), agent('a3', undefined, 'NOBODY')),
      '/v1/device/d1/vlan': { data: [{ vlan_id: 'v', vlan_tag: 30, name: 'Globex servers', network_mode: 'dhcp' }] },
      '/v1/hypervisor': page(host('h1', 'a1', 'Home cluster', { protected_guest_count: 4 }), host('h2', 'a2', 'Globex cluster', { unprotected_guest_count: 1 }), host('h3', 'a9', 'Unknown cluster')),
      '/v1/hypervisor/h2/vm': page({ vm_id: 'x', display_name: 'GLOBEX-VM', protected: false, power_state: 'running' }),
      '/v1/alert': page(
        { alert_type: 'agent_not_backing_up', agent_id: 'a2', device_id: 'd1', client_id: 'c2', created_at: ago(1) }, { alert_type: 'hypervisor_not_checking_in', hypervisor_id: 'h2', created_at: ago(1) },
        { alert_type: 'hypervisor_guest_discovered', hypervisor_id: 'h3', device_id: 'd1', created_at: ago(1) }, { alert_type: 'agent_duplicate_connection', device_id: 'd1', created_at: ago(1) }, { alert_type: 'device_storage_space_low', device_id: 'd1', priority: 'low', created_at: ago(1) }),
      '/v1/network': page({ network_id: 'n1', client_id: 'c2', name: 'Globex DR', router_prefix: '10.2.0.1/24', type: 'standard' }),
      '/v1/restore/virt': page({ virt_id: 'r', agent_id: 'a2', device_id: 'd1', state: 'running' }),
    });
    const run = await connect('slide-bcdr'), home = await record('d1'), other = await record('d1:c2');
    expect(home).toMatchObject({ client: 'ExampleCo', Hypervisors: 'Home cluster (Hyper-V), 4 protected', Alerts: `Device storage space low, low, since ${day(1)}`, 'Open alerts': '1', 'Offsite storage': '1 GB', 'Running restores': 'None' });
    expect(JSON.stringify(home)).not.toMatch(/globex|unknown|nobody/i);
    expect(home['Protected data']).toBeUndefined(); expect(home.VLANs).toBeUndefined();
    expect(other).toMatchObject({ client: 'Globex', Hypervisors: 'Globex cluster (Hyper-V), 1 protected, 1 not protected', 'Not protected': 'GLOBEX-VM: running, on Globex cluster', 'Open alerts': '2' });
    expect(JSON.stringify(other)).not.toMatch(/home|nobody|unknown/i);
    expect(await record('nets:c2')).toMatchObject({ client: 'Globex', name: 'Slide recovery networks' });
    expect(lines((await record('d1:none'))['Protected systems'])[0]).toMatch(/^NOBODY/);
    expect(run.note).toContain('1 hypervisor left out');
  });

  it('what an earlier sync put on the wrong record goes away', async () => {
    routes['/v1/hypervisor'] = page(host('h1', 'a1', 'HV01')); routes['/v1/device/d1/vlan'] = { data: [{ vlan_tag: 30, name: 'Servers', network_mode: 'dhcp' }] };
    await connect('slide-bcdr'); expect(await record('d1')).toMatchObject({ Hypervisors: 'HV01 (Hyper-V), 1 protected', VLANs: '30 Servers, DHCP' });
    routes['/v1/device'] = page(box({ multi_tenant: true })); routes['/v1/agent'] = page(agent('a1', 'c2', 'FS01'));
    await sync(); expect((await record('d1')).Hypervisors).toBeUndefined(); expect((await record('d1')).VLANs).toBeUndefined(); expect((await record('d1'))['Protected systems']).toBeUndefined(); expect((await record('d1'))['Backup health']).toBe('Nothing protected');
  });

  it('a host that several clients share names no unprotected machines', async () => {
    Object.assign(routes, { '/v1/agent': page(agent('a1', 'c1', 'HV-HOME'), agent('a2', 'c2', 'GUEST', { hypervisor: 'h1' })), '/v1/hypervisor': page(host('h1', 'a1', 'HV01', { unprotected_guest_count: 2 })), '/v1/hypervisor/h1/vm': page({ vm_id: 'x', display_name: 'GLOBEX-VM', protected: false }) });
    await connect('slide-bcdr'); expect((await record('d1'))['Not protected']).toBe('2 virtual machines on HV01, which clients share'); expect(await stored()).not.toContain('GLOBEX-VM');
  });

  it('knows late backups by the schedule, the kind of machine and the alert', async () => {
    const weekdays = { days: [1, 2, 3, 4, 5], start_hour: 8, end_hour: 18, interval_in_minutes: 60 }, at = (days: number) => ({ latest_snapshot: { backup_ended_at: ago(days) } });
    routes['/v1/agent'] = page(agent('a1', 'c1', 'WEEKEND', { backup_schedule: weekdays, ...at(3) }), agent('a2', 'c1', 'LATE', { backup_schedule: weekdays, ...at(4) }), agent('a3', 'c1', 'DAILY', { backup_schedule: { ...weekdays, days: [0, 1, 2, 3, 4, 5, 6] }, ...at(2.5) }),
      agent('a4', 'c1', 'LAPTOP', { agent_mode: 'workstation', alert_not_backing_up_minutes: 0, ...at(6) }), agent('a5', 'c1', 'LAPTOP-OLD', { agent_mode: 'workstation', alert_not_backing_up_minutes: 4320, ...at(4) }), agent('a6', 'c1', 'ALERTED', { backup_schedule: weekdays, ...at(1) }));
    routes['/v1/alert'] = page({ alert_type: 'agent_not_backing_up', agent_id: 'a6', device_id: 'd1', created_at: ago(0) });
    await connect('slide-bcdr'); const late = lines((await record('d1'))['Protected systems']).filter((l) => l.includes('no recent backup')).map((l) => l.split(',')[0]);
    expect(late).toEqual(['ALERTED', 'DAILY', 'LAPTOP-OLD', 'LATE']); expect((await record('d1'))['Backup health']).toBe('4 of 6 need attention');
  });

  it('who holds the encryption key, recovery settings and muted alerts, without a passphrase', async () => {
    routes['/v1/agent'] = page(
      agent('a1', 'c1', 'FS01', { passphrases: [{ agent_passphrase_id: 'p', name: 'Main key', passphrase: 'hunter2-hunter2' }], firmware_type: 'UEFI', default_restore_settings: { cpu_count: 4, memory_mb: 8192, disk_bus: 'virtio', network_model: 'hypervisor_default' },
        alert_configs: [{ alert_type: 'agent_not_backing_up', alert_paused_indefinite: true }, { alert_type: 'agent_backup_failed', paused_until: '2099-01-02T00:00:00Z' }, { alert_type: 'agent_boot_verification_failed', paused_until: ago(3) }] }),
      agent('a2', 'c1', 'SQL01', { passphrases: [{ name: 'it is topsecret99', passphrase: 'topsecret99' }] }), agent('a3', 'c1', 'DC01'));
    await connect('slide-bcdr'); const r = await record('d1');
    expect(lines(r['Encryption key'])).toEqual(['Ours, and Slide cannot recover it: FS01 (Main key), SQL01', 'Managed by Slide: DC01']);
    expect(r['Recovery settings']).toBe('FS01: 4 CPUs, 8 GB memory, virtio disk, UEFI');
    expect(r['Muted alerts']).toBe('FS01: Agent not backing up (for good), Agent backup failed (until 2099-01-02)');
    expect(await stored()).not.toMatch(/hunter2|topsecret/);
    routes['/v1/agent'] = page(agent('a3', 'c1', 'DC01'));
    await sync(); expect(await record('d1')).toMatchObject({ 'Encryption key': 'Managed by Slide', 'Muted alerts': 'None' }); expect((await record('d1'))['Recovery settings']).toBeUndefined();
  });

  it('names the virtual machines without a backup', async () => {
    routes['/v1/hypervisor'] = page(host('h1', 'a1', 'HV01', { unprotected_guest_count: 1 }), host('h2', 'a1', 'HV02'));
    routes['/v1/hypervisor/h1/vm'] = page({ vm_id: '1', display_name: 'WEB02', protected: false, power_state: 'stopped', cpu_count: 2, memory_bytes: 2 ** 32, disks: [{ disk_size_bytes: 2 ** 36 }, { disk_size_bytes: 2 ** 36 }], guest_os_info: { os_name: 'Windows Server 2022' } }, { vm_id: '2', display_name: 'FS01', protected: true });
    await connect('slide-bcdr');
    expect((await record('d1'))['Not protected']).toBe('WEB02: stopped, Windows Server 2022, 2 CPUs, 4 GB memory, 128 GB disk, on HV01');
    expect(seen.some((u) => u.startsWith('/v1/hypervisor/h2/'))).toBe(false);
    // Another permission: without it the old list stays, and the run says so.
    routes['/v1/hypervisor/h1/vm'] = refused(403); expect((await sync()).note).toContain('virtual machines without a backup unavailable'); expect((await record('d1'))['Not protected']).toMatch(/^WEB02/);
    routes['/v1/hypervisor'] = page(host('h1', 'a1', 'HV01')); await sync(); expect((await record('d1'))['Not protected']).toBe('None');
  });

  it('recovery networks once per client, also without a box, with what the firewall needs and no key', async () => {
    const net = { network_id: 'n1', client_id: 'c1', name: 'DR LAN', type: 'standard', router_prefix: '10.9.0.1/24', dhcp: true, dhcp_range_start: '10.9.0.50', dhcp_range_end: '10.9.0.99', nameservers: ['1.1.1.1', '9.9.9.9'], internet: true, wg: true, wg_prefix: '192.168.178.1/24', wg_peers: [{ peer_name: 'Pat', wg_private_key: 'topsecret' }],
      ipsec_conns: [{ ipsec_id: 'i', name: 'HQ', psk: 'topsecret', local_addrs: ['198.51.100.4'], local_id: 'ipsec_1_slide', local_networks: ['10.9.0.0/24'], remote_addrs: ['203.0.113.9'], remote_id: 'ipsec_1_partner', remote_networks: ['10.0.0.0/24'] }], port_forwards: [{ proto: 'tcp', port: 25881, dest: '10.9.0.5:443', endpoint: 'gw.example:25881' }] };
    routes['/v1/device'] = page(box(), box({ device_id: 'd2', display_name: 'Box 2', serial_number: 'SL-2' }));
    routes['/v1/network'] = page(net, { network_id: 'n2', client_id: 'c1', name: 'Bridge', type: 'bridge-lan', bridge_device_id: 'd2', vlan_tag: 20 }, { network_id: 'n3', client_id: 'c2', name: 'Theirs', type: 'bridge-lan', bridge_device_id: 'd1' });
    await connect('slide-bcdr'); const r = await record('nets:c1');
    expect(r).toMatchObject({ client: 'ExampleCo', name: 'Slide recovery networks', 'Backup Technology': 'Slide BCDR' });
    expect(lines(r['Recovery networks'])).toEqual(['DR LAN: 10.9.0.1/24, DHCP 10.9.0.50 to 10.9.0.99, DNS 1.1.1.1 9.9.9.9, internet, WireGuard 192.168.178.1/24, tcp gw.example:25881 to 10.9.0.5:443', 'Bridge: bridged to Box 2, VLAN 20']);
    expect(r['Site-to-site VPN']).toBe('DR LAN, HQ: Slide 198.51.100.4 (ID ipsec_1_slide, networks 10.9.0.0/24) to 203.0.113.9 (ID ipsec_1_partner, networks 10.0.0.0/24)');
    expect(await record('nets:c2')).toMatchObject({ client: 'Globex', 'Recovery networks': 'Theirs: bridged to a shared box' });
    expect((await record('d1'))['Recovery networks']).toBeUndefined(); expect(await stored()).not.toContain('topsecret');
    routes['/v1/network'] = refused(403); await sync(); expect((await record('nets:c1'))['Slide status']).toBe('Active');
    routes['/v1/network'] = page(); await sync(); expect((await record('nets:c1'))['Slide status']).toBe('Removed from Slide');
  });

  it('the subscription of the box, and when it ends', async () => {
    const plan = { subscription_id: 's', sku: 'sm_1', device_id: 'd1', status: 'active', billing_interval: 'month', activated_at: '2026-01-05T00:00:00Z', unit_amount: 5000, fto: { applied_months: 7, required_months: 36, status: 'active' } };
    routes['/v1/device'] = page(box({ service_status: 'pending_activation' }));
    routes['/v1/billing/subscription'] = page({ ...plan, subscription_id: 'old', status: 'canceled', cancel_at: '2025-01-01T00:00:00Z' }, { ...plan, cancel_at: '2027-03-31T00:00:00Z' });
    await connect('slide-bcdr'); expect(await record('d1')).toMatchObject({ Service: 'Pending activation', Subscription: 'Active, billed monthly, Free to Own 7 of 36 months', 'In service since': '2026-01-05', 'Service until': '2027-03-31' });
    expect((await call('GET', '/api/workspace')).expirations).toContainEqual({ asset: (await record('d1')).id, type: 'Service until', date: '2027-03-31' });
    routes['/v1/billing/subscription'] = refused(403); expect((await sync()).note).toContain('subscriptions unavailable'); expect((await record('d1'))['Service until']).toBe('2027-03-31');
    routes['/v1/billing/subscription'] = page(plan); await sync(); expect((await record('d1'))['Service until']).toBeUndefined(); expect((await record('d1')).Subscription).toContain('Active');
  });

  it('Microsoft 365: set-up, protected people and alerts', async () => {
    const app = (n: string, kind: string, type: string, status = 'protected') => ({ application_id: `${n}-${type}`, tenant_id: 't1', resource_id: n, resource_type: kind, resource_display_name: 'Dana Lee', type, status, last_backup_at: ago(0) });
    // Both the list and the single answer have these.
    const both = { tenant_id: 't1', external_id: '11111111-2222', paused_until: '2099-05-01T00:00:00Z', last_discovery_at: ago(1), discovery_attempts: [{ status: 'failed', error: 'consent of dana@example.com is gone', created_at: ago(0) }, { status: 'completed', error: '', created_at: ago(1) }] };
    Object.assign(routes, {
      '/v1/saas/tenant': { tenants: [{ ...both, client_id: 'c1', display_name: 'ExampleCo', primary_domain: 'example.com', platform: 'm365', status: 'paused' }] },
      '/v1/saas/tenant/t1': { ...both, timezone: 'America/Chicago', backup_schedule: '0 9,12,15,18 * * 1,2,3,4,5', retention_years: 7, auto_protection_enabled: true, auto_protect_types: ['user'] },
      '/v1/saas/application': { applications: [app('r1', 'user', 'exchange'), app('r1', 'user', 'onedrive'), app('r2', 'user', 'exchange', 'paused'), app('r3', 'shared_mailbox', 'exchange'), app('r4', 'user', 'exchange', 'unprotected')] },
      '/v1/alert': page({ alert_type: 'saas_connection_failed', tenant_id: 't1', client_id: 'c1', priority: 'high', created_at: ago(1) }, { alert_type: 'saas_backup_failed', tenant_id: 't9', created_at: ago(1) }),
    });
    await connect('slide-bcdr'); const r = await record('saas:t1');
    expect(r).toMatchObject({ 'Tenant ID': '11111111-2222', 'Backup Window': 'Mon to Fri, 09:00 to 18:00', 'Backup Frequency': 'Every 3 hours', 'Time zone': 'America/Chicago', 'Paused until': '2099-05-01', 'Protected items': 'Shared mailbox: 1\nUser: 2', Alerts: `Saas connection failed, high, since ${day(1)}`, 'Open alerts': '1' });
    expect(r.Discovery).toBe(`Last ${day(1)}, then failed (consent of … is gone)`);
    expect(await stored()).not.toMatch(/dana/i);
    // Past midnight, and once a day.
    routes['/v1/saas/tenant/t1'].backup_schedule = '0 22,0,2,4 * * *'; await sync(); expect(await record('saas:t1')).toMatchObject({ 'Backup Window': 'Every day, 22:00 to 04:00', 'Backup Frequency': 'Every 2 hours' });
    routes['/v1/saas/tenant/t1'].backup_schedule = '0 3 * * *'; await sync(); expect(await record('saas:t1')).toMatchObject({ 'Backup Window': 'Every day, 03:00', 'Backup Frequency': 'Every 24 hours' });
    routes['/v1/saas/tenant/t1'] = refused(403); await sync(); expect(await record('saas:t1')).toMatchObject({ 'Tenant ID': '11111111-2222', Retention: '7 years' });
  });
});

describe('Datto', () => {
  const box = (more: Rec = {}): Rec => ({ serialNumber: 'SN1', name: 'SIRIS', organizationId: 7, organizationName: 'ExampleCo', alertCount: 0, ...more }), sys = (name: string, more: Rec = {}): Rec => ({ name, volume: `v-${name}`, type: 'agent', os: 'Windows Server 2022', lastSnapshot: sec(0), ...more });
  const items = (...list: Rec[]) => ({ pagination: { totalPages: 1 }, items: list });
  beforeEach(() => { routes = { '/v1/bcdr/device': items(box()), '/v1/bcdr/device/SN1/asset': [sys('DC01')], '/v1/bcdr/device/SN1/alert': items(), '/v1/bcdr/device/SN1/vm-restores': items(), '/v1/saas/domains': [], '/v1/dtc/assets': items(), '/v1/bcdr/agent': { clients: [] } }; });

  it('an older alert still counts when the last day was quiet', async () => {
    routes['/v1/bcdr/device/SN1/alert'] = items({ type: 'Device Not Seen Alert', threshold: 60, unit: 'Minutes', dateTriggered: ago(3) });
    await connect('datto-bcdr'); expect(await record('SN1')).toMatchObject({ Alerts: `Device Not Seen Alert, since ${day(3)}`, 'Alerts in the last 24 hours': '0' }); expect((await record('SN1'))['Open alerts']).toBeUndefined();
    routes['/v1/bcdr/device/SN1/alert'] = refused(500); await sync(); expect((await record('SN1')).Alerts).toContain('Not Seen');
  });

  it('gives a weekend and a laptop their time', async () => {
    routes['/v1/bcdr/device/SN1/asset'] = [sys('MONDAY', { lastSnapshot: sec(2.7) }), sys('LATE', { lastSnapshot: sec(4) }), sys('PC', { os: 'Windows 11 Pro', lastSnapshot: sec(6) }), sys('PC-OLD', { os: 'Windows 10', lastSnapshot: sec(8) })];
    await connect('datto-bcdr'); expect(lines((await record('SN1'))['Protected systems']).filter((l) => l.includes('no recent')).map((l) => l.split(',')[0])).toEqual(['LATE', 'PC-OLD']);
  });

  it('reads on after a full page, stops when the same one comes again, and takes a single system', async () => {
    const hundred = Array.from({ length: 100 }, (_, i) => sys(`S${i}`)), at = '/v1/bcdr/device/SN1/asset';
    routes[at] = (q: URLSearchParams) => (q.get('_page') === '1' ? hundred : [sys('LAST')]);
    await connect('datto-bcdr'); expect((await record('SN1'))['Backup health']).toBe('All 101 good');
    routes[at] = (q: URLSearchParams) => hundred.map((s) => ({ ...s, lastScreenshotUrl: `https://x/?cb=${q.get('_page')}` })); await sync(); expect((await record('SN1'))['Backup health']).toBe('All 100 good');
    routes[at] = { pagination: { totalPages: 1 }, items: sys('ONLY') }; await sync(); expect((await record('SN1'))['Protected systems']).toMatch(/^ONLY/);
    routes[at] = []; await sync(); expect((await record('SN1'))['Backup health']).toBe('Nothing protected'); expect((await record('SN1'))['Protected systems']).toBeUndefined();
  });

  it('a customer with Microsoft and Google gets each on its own record, and says what is about the whole customer', async () => {
    const domain = (productType: string, more: Rec = {}) => ({ domain: 'example.com', saasCustomerId: 5, saasCustomerName: 'ExampleCo', organizationId: 7, organizationName: 'ExampleCo', seatsUsed: 3, productType, externalSubscriptionId: `Classic:${productType}:1`, retentionType: 'TBR', ...more });
    const kind = (suiteType: string, appType: string) => ({ suiteType, appTypes: [{ appType, backupHistory: [{ endTime: sec(0), activeServiceCount: 4, activeServiceWithBackupCount: 4 }] }] });
    routes['/v1/saas/domains'] = [domain('GoogleApps'), domain('Office365')];
    routes['/v1/saas/5/seats'] = [{ mainId: 'jo@example.com', seatType: 'User', seatState: 'Active', billable: '1' }, { mainId: 'x', seatType: 'SharedMailbox', seatState: 'Active', billable: '0' }];
    routes['/v1/saas/5/applications'] = [{ pagination: { totalPages: 1 }, items: [{ customerId: 5, usedBytes: 2 ** 40, suites: [kind('Office365', 'Office365Exchange'), kind('GoogleApps', 'GoogleAppsGmail')] }] }];
    await connect('datto-bcdr'); const ms = await record('saas:5:example.com'), google = await record('saas:5:example.com:google');
    expect(ms).toMatchObject({ 'Backup Type': 'Microsoft 365', Workloads: 'Exchange: 4 of 4 backed up', 'Subscription ID': 'Classic:Office365:1', 'Billable seats': '1 (whole customer)', 'Cloud storage used': '1 TB (whole customer)', 'Protected items': 'Whole customer, 2 domains\nSharedMailbox: 1\nUser: 1' });
    expect(google).toMatchObject({ 'Backup Type': 'Google Workspace', Workloads: 'Gmail: 4 of 4 backed up', 'Subscription ID': 'Classic:GoogleApps:1' });
    const count = async () => (await t.db.prepare("SELECT COUNT(*) AS n FROM assets WHERE name ILIKE 'SaaS Protection%'").get() as Rec).n; await sync(); expect(await count()).toBe(2);
    routes['/v1/saas/domains'] = [domain('Office365')]; await sync(); expect(await record('saas:5:example.com')).toMatchObject({ 'Billable seats': '1', 'Cloud storage used': '1 TB' }); expect(await stored()).not.toContain('jo@');
  });

  it('direct-to-cloud systems by product, with status and size', async () => {
    const pc = (hostname: string, type: string, more: Rec = {}) => ({ assetUuid: hostname, hostname, name: hostname, type, status: 'active', organizationId: 7, organizationName: 'ExampleCo', lastBackup: sec(0), agentCode: 'PAIRING-CODE', ...more });
    routes['/v1/dtc/assets'] = items(pc('LT1', 'Endpoint Backup for PCs', { protectedVolume: 2 ** 38, lastBackup: sec(5) }), pc('AZ1', 'azure', { protectedVolume: 256, status: 'paused' }));
    await connect('datto-bcdr'); const r = await record('dtc:7');
    expect(r).toMatchObject({ name: 'Datto direct-to-cloud backup', 'Backup Technology': 'Datto Backup for Microsoft Azure / Datto Endpoint Backup for PCs', 'Backup health': '1 of 2 need attention' });
    expect(lines(r['System details'])).toEqual(['AZ1: Datto Backup for Microsoft Azure, status paused', 'LT1: Datto Endpoint Backup for PCs, status active, 256 GB protected']); expect(await stored()).not.toContain('PAIRING');
  });
});

describe('relations to the protected systems', () => {
  const add = async (name: string, fields: Record<string, string> = {}, layoutId = 'computer-assets', companyId = 'exampleco') => {
    const a = `t-${name}-${layoutId}-${companyId}`, now = ago(0); await t.db.prepare('INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(a, companyId, layoutId, name, now, now);
    await eachSeq(Object.entries(fields), async ([l, v], i) => await t.db.prepare('INSERT INTO asset_fields (id, asset_id, position, label, value) VALUES (?, ?, ?, ?, ?)').run(`${a}-${i}`, a, i, l, v)); return a;
  };
  const globex = async () => (await call('POST', '/api/companies', { name: 'Globex' })).id as string;
  const related = async (external = 'SN1') => ((await call('GET', `/api/relations/asset/${(await record(external)).id}`)).items as Rec[]).map((r) => r.name).sort();
  const sys = (name: string, mac: string | null = null, serial: string | null = null, more: Rec = {}) => ({ name, volume: name, type: 'agent', fqdn: `${name.toLowerCase()}.example.local`, lastSnapshot: sec(0), protectedMachine: { mac, serial }, ...more });
  beforeEach(async () => {
    await t.db.prepare("DELETE FROM assets WHERE company_id = 'exampleco'").run(); await t.db.prepare('DELETE FROM relations').run();
    routes = { '/v1/bcdr/device': { items: [{ serialNumber: 'SN1', name: 'SIRIS', organizationId: 7, organizationName: 'ExampleCo' }] }, '/v1/bcdr/device/SN1/alert': { items: [] }, '/v1/bcdr/device/SN1/vm-restores': { items: [] }, '/v1/bcdr/device/SN1/asset': [] };
  });

  it('by serial number, then MAC address, then a name there is once', async () => {
    await add('Renamed', { 'Service tag': '9720-1807-8521' }); await add('Other name', { 'MAC address': '00:11:22:33:44:55, 00:11:22:33:44:56' }, 'virtual-machines'); await add('FS01.example.local'); await add('TWICE'); await add('TWICE', {}, 'virtual-machines');
    await add('Person', {}, 'people'); await add('Files'); await add('Gone'); await add('ELSEWHERE', { 'Serial Number': 'ZZ-12345' }, 'computer-assets', await globex());
    routes['/v1/bcdr/device/SN1/asset'] = [sys('SQL01', null, '9720 1807 8521'), sys('WEB01', '001122334456'), sys('FS01'), sys('TWICE'), sys('Person'), sys('Files', null, null, { type: 'share' }), sys('Gone', null, null, { isArchived: true }), sys('ELSEWHERE', null, 'ZZ-12345')];
    const run = await connect('datto-bcdr'); expect(await related()).toEqual(['FS01.example.local', 'Other name', 'Renamed']); expect((await record('SN1'))['System details']).toContain('MAC 001122334456');
    expect(run.note).toContain('3 related to their records'); expect((await sync()).note ?? '').not.toContain('related'); expect(await related()).toHaveLength(3);
  });

  it('an address or number that several systems share says nothing', async () => {
    await add('A', { 'MAC address': '02:00:4c:4f:4f:50', 'Serial number': 'To be filled by O.E.M.' });
    routes['/v1/bcdr/device/SN1/asset'] = [sys('B', '02004c4f4f50', 'To be filled by O.E.M.'), sys('C', '02004c4f4f50')]; await connect('datto-bcdr'); expect(await related()).toEqual([]);
  });

  it('takes back only its own, does not repeat what a person undid, and waits when there was no answer', async () => {
    const mine = await add('FS01'), theirs = await add('DC01'), undone = await add('SQL01');
    await connect('datto-bcdr'); await call('POST', '/api/relations', { a: { type: 'asset', id: theirs }, b: { type: 'asset', id: (await record('SN1')).id } });
    routes['/v1/bcdr/device/SN1/asset'] = [sys('FS01'), sys('DC01'), sys('SQL01')]; await sync(); expect(await related()).toEqual(['DC01', 'FS01', 'SQL01']); expect(await t.db.prepare('SELECT COUNT(*) AS n FROM relations').get()).toEqual({ n: 3 });
    const rel = await t.db.prepare('SELECT id FROM relations WHERE b_id = ?').get(undone) as Rec; await call('DELETE', `/api/relations/${rel.id}`);
    await sync(); expect(await related()).toEqual(['DC01', 'FS01']);
    routes['/v1/bcdr/device/SN1/asset'] = refused(500); await sync(); expect(await related()).toEqual(['DC01', 'FS01']);
    routes['/v1/bcdr/device/SN1/asset'] = [sys('NEW')]; await sync(); expect(await related()).toEqual(['DC01']);
    routes['/v1/bcdr/device/SN1/asset'] = [sys('FS01')]; await sync(); expect(await related()).toEqual(['DC01', 'FS01']);
    // At another client it is not the same client's system any more.
    await t.db.prepare('UPDATE assets SET company_id = ? WHERE id = ?').run(await globex(), mine); await sync(); expect(await related()).toEqual(['DC01']);
  });

  it('Slide: by any of its MAC addresses, at the client the system belongs to', async () => {
    await add('Server room box', { 'MAC address': '62:BB:D3:0D:DB:7D' }); await add('GLOBEX-DC');
    const agent = (n: string, client: string, hostname: string, mac: string) => ({ agent_id: n, device_id: 'd1', client_id: client, hostname, display_name: hostname, addresses: [{ mac: '62:bb:d3:0d:db:00', ips: [] }, { mac, ips: [] }], latest_snapshot: { backup_ended_at: ago(0) } });
    routes = { '/v1/client': page({ client_id: 'c1', name: 'ExampleCo' }, { client_id: 'c2', name: 'Globex' }), '/v1/device': page({ device_id: 'd1', client_id: 'c1', display_name: 'Box', serial_number: 'SL-1', multi_tenant: true }), '/v1/agent': page(agent('a1', 'c1', 'FS01', '62:bb:d3:0d:db:7d'), agent('a2', 'c2', 'GLOBEX-DC', '62:bb:d3:0d:db:01')) };
    await connect('slide-bcdr'); expect(await related('d1')).toEqual(['Server room box']); expect(await related('d1:c2')).toEqual([]);
  });
});

it('a verdict waits three days when nothing says how often', () => {
  const now = Date.now(), of = (hours: number, more: object = {}) => backupFacts('', [{ name: 'A', os: '', lastBackup: now - hours * 3600e3, paused: false, ...more }], now)[0]!.value;
  expect([of(70), of(74), of(74, { hours: 168 }), of(1, { overdue: true })]).toEqual(['All 1 good', '1 of 1 need attention', 'All 1 good', '1 of 1 need attention']);
});
