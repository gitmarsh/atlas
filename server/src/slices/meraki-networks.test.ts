/* Networks, VLANs and addresses out of Meraki. The answers have the shapes of the Dashboard API v1. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PACE } from '../integrations/adapters/meraki-api.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
const O = '/api/v1/organizations', N = '/api/v1/networks';
let t: TestApp, routes: Rec, id: string;
const refused = (status: number, ...errors: string[]) => new Response(JSON.stringify({ errors }), { status });
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return r.body ? r.json() : null; };
const sync = async () => { const { runs } = await call('POST', `/api/admin/integrations/${id}/sync`, {}); return (runs as Rec[]).find((r) => r.sync === 'networks')!; };
const db = async () => (await call('GET', '/api/workspace')) as Rec;
const nets = async () => ((await db()).networks as Rec[]).filter((n) => n.details.from);
const net = async (cidr: string) => (await nets()).find((n) => n.cidr === cidr)!;
const map = (companyId: string | null, only?: string) => call('PUT', `/api/admin/integrations/${id}/sources`, { items: ['o1', 'o2'].filter((o) => !only || o === only).map((o) => ({ kind: 'organization', id: o, companyId })) });
const vlan = (n: number, name: string, more: Rec = {}) => ({ id: n, networkId: 'N1', name, applianceIp: `10.0.${n}.1`, subnet: `10.0.${n}.0/24`, fixedIpAssignments: {}, reservedIpRanges: [], dnsNameservers: 'upstream_dns', dhcpHandling: 'Run a DHCP server', dhcpLeaseTime: '1 day', ...more });
const notOn = (what = 'VLANs are not enabled for this network') => refused(400, what);

beforeEach(async () => {
  Object.assign(PACE, { perSecond: 1e6 });
  t = await makeTestApp(); await t.db.prepare('DELETE FROM networks').run();
  routes = {
    [O]: [{ id: 'o1', name: 'ExampleCo' }, { id: 'o2', name: 'Globex' }],
    [`${O}/o1/networks`]: [{ id: 'N1', name: 'HQ', url: 'https://n1.meraki.com/x', productTypes: ['appliance', 'switch'] }, { id: 'N9', name: 'Only switches', productTypes: ['switch'] }],
    [`${O}/o2/networks`]: [{ id: 'N2', name: 'Globex', productTypes: ['appliance'] }],
    [`${O}/o1/devices`]: [{ serial: 'Q1', name: 'FW-HQ', model: 'MX68', mac: 'aa:aa:aa:aa:aa:01', networkId: 'N1', productType: 'appliance' }, { serial: 'Q2', name: 'SW-1', model: 'MS120', mac: 'aa:aa:aa:aa:aa:02', networkId: 'N1', productType: 'switch', lanIp: '10.0.10.2' }],
    [`${O}/o2/devices`]: [],
    [`${N}/N1/appliance/vlans`]: [
      vlan(10, 'Data', { fixedIpAssignments: { '00:11:22:33:44:55': { ip: '10.0.10.50', name: 'Printer' } }, reservedIpRanges: [{ start: '10.0.10.1', end: '10.0.10.49', comment: 'Servers' }] }),
      vlan(20, 'Voice', { dhcpHandling: 'Relay DHCP to another server', dhcpRelayServerIps: ['10.0.10.5'], dnsNameservers: '1.1.1.1\n9.9.9.9' })],
    [`${N}/N1/appliance/staticRoutes`]: [{ id: 'r1', name: 'Plant', subnet: '10.8.0.0/24', gatewayIp: '10.0.10.9', enabled: true }, { id: 'r2', name: 'Everything', subnet: '10.0.0.0/8', gatewayIp: '10.0.10.9', enabled: true }, { id: 'r3', name: 'Off', subnet: '10.9.0.0/24', gatewayIp: '10.0.10.9', enabled: false }],
    [`${N}/N2/appliance/vlans`]: notOn(), [`${N}/N2/appliance/singleLan`]: { subnet: '192.168.5.0/24', applianceIp: '192.168.5.1', mandatoryDhcp: { enabled: false } }, [`${N}/N2/appliance/staticRoutes`]: notOn('Unsupported'),
  };
  vi.stubGlobal('fetch', async (u: URL | string) => { const a = routes[new URL(String(u)).pathname]; return a instanceof Response ? a.clone() : new Response(JSON.stringify(a ?? { errors: ['no such page'] }), { status: a === undefined ? 404 : 200 }); });
  id = (await call('POST', '/api/admin/integrations', { provider: 'meraki', name: 'Meraki', credentials: { apiKey: 'k' }, schedule: 'manual' })).id;
});
afterEach(async () => { vi.unstubAllGlobals(); Object.assign(PACE, { perSecond: 5 }); await t.close(); });
const start = async () => { await sync(); await map('exampleco'); return await sync(); };

it('fills networks and VLANs of mapped clients, and only those', async () => {
  expect(await sync()).toMatchObject({ status: 'ok', note: '4 not mapped to a client' }); expect(await nets()).toEqual([]);
  await map('exampleco', 'o1'); expect(await sync()).toMatchObject({ status: 'ok', note: '3 added, 1 not mapped to a client' });
  expect((await nets()).map((n) => [n.company, n.cidr, n.name, n.vlan, n.status])).toEqual([['exampleco', '10.0.10.0/24', 'Data', '10 Data', 'Active'], ['exampleco', '10.0.20.0/24', 'Voice', '20 Voice', 'Active'], ['exampleco', '10.8.0.0/24', 'Plant', '', 'Active']]);
  expect((await net('10.0.10.0/24')).details).toEqual({ from: 'Meraki', site: 'HQ', url: 'https://n1.meraki.com/x', gateway: '10.0.10.1', dhcp: 'Meraki gives out addresses, for 1 day', dns: 'From the internet provider', reserved: ['10.0.10.1 to 10.0.10.49 (Servers)'] });
  expect((await net('10.0.20.0/24')).details).toMatchObject({ dhcp: 'Passed on to 10.0.10.5', dns: '1.1.1.1, 9.9.9.9' });
  expect((await net('10.8.0.0/24')).details).toMatchObject({ gateway: '10.0.10.9', dhcp: '' });
  expect((await db()).vlans.map((v: Rec) => [v.company, v.tag, v.name, v.description])).toEqual([['exampleco', 10, 'Data', 'HQ'], ['exampleco', 20, 'Voice', 'HQ']]);
  expect(await sync()).toMatchObject({ upserted: 0, note: '1 not mapped to a client' });
});

it('puts the site in front when a client has several, and shares a VLAN number between them', async () => {
  routes[`${N}/N2/appliance/vlans`] = [vlan(10, 'Data', { subnet: '10.2.10.0/24', applianceIp: '10.2.10.1' })];
  await start();
  expect((await nets()).map((n) => n.name)).toEqual(['HQ: Data', 'HQ: Voice', 'Globex: Data', 'HQ: Plant']);
  expect((await db()).vlans.map((v: Rec) => [v.tag, v.description])).toEqual([[10, 'Globex, HQ'], [20, 'HQ']]);
});

it('takes the single LAN of a site without VLANs, and nothing from one in passthrough mode', async () => {
  await map('exampleco'); await start(); expect(await net('192.168.5.0/24')).toMatchObject({ name: 'Globex: LAN', vlan: '', details: { gateway: '192.168.5.1', dhcp: 'Unknown, Meraki does not tell' } });
  routes[`${N}/N2/appliance/settings`] = { deploymentMode: 'passthrough' }; routes[`${N}/N2/appliance/vpn/siteToSiteVpn`] = { mode: 'none', hubs: [], subnets: [] };
  expect(await sync()).toMatchObject({ status: 'ok', note: expect.stringContaining('1 no longer in Meraki') });
});

it('lists the gateway, the devices and the reserved addresses, with their assets', async () => {
  const pc = (await call('POST', '/api/companies/exampleco/assets', { layoutId: 'computer-assets', name: 'PRN', fields: [] })).id;
  await t.db.prepare(`INSERT INTO asset_fields (id, asset_id, position, label, value, "full") VALUES ('m1', ?, 99, 'MAC address', '00-11-22-33-44-55', 0)`).run(pc);
  await start();
  const rows = async () => { const w = await db(), a = (x: string) => (w.assets as Rec[]).find((y) => y.id === x)?.name; return ((await net('10.0.10.0/24')).addresses as Rec[]).map((x) => [x.address, x.name, x.status, a(x.asset)]); };
  expect(await rows()).toEqual([['10.0.10.1', 'Gateway', 'Active', 'FW-HQ'], ['10.0.10.2', 'SW-1', 'Active', 'SW-1'], ['10.0.10.50', 'Printer', 'Reserved', 'PRN']]);
  // A device that got another address moves; what somebody wrote on an address stays.
  const printer = ((await net('10.0.10.0/24')).addresses as Rec[])[2]!; await call('PUT', `/api/addresses/${printer.id}`, { notes: 'Lobby' });
  routes[`${O}/o1/devices`][1].lanIp = '10.0.10.3'; routes[`${N}/N1/appliance/vlans`][0].fixedIpAssignments = {}; await sync();
  expect((await rows()).map((r) => r[0])).toEqual(['10.0.10.1', '10.0.10.3', '10.0.10.50']);
});

it('keeps what somebody typed, and follows Meraki in the rest', async () => {
  await start(); const n = await net('10.0.10.0/24'); await call('PUT', `/api/networks/${n.id}`, { name: 'Office', role: 'LAN', notes: 'Ours' });
  Object.assign(routes[`${N}/N1/appliance/vlans`][0], { name: 'Staff', subnet: '10.0.10.0/23', dhcpLeaseTime: '1 week' });
  expect((await sync()).note).toMatch(/updated/);
  expect(await net('10.0.10.0/23')).toMatchObject({ id: n.id, name: 'Office', role: 'LAN', notes: 'Ours', vlan: '10 Staff', details: { dhcp: 'Meraki gives out addresses, for 1 week' } });
});

it('uses a network that is there already instead of adding a second one', async () => {
  const own = (await call('POST', '/api/companies/exampleco/networks', { cidr: '10.0.10.0/24', name: 'Mine', description: 'By hand' })).id;
  await call('POST', '/api/companies/exampleco/vlans', { name: 'By hand', tag: 10 });
  expect((await start()).note).toMatch(/1 matched/);
  expect(await net('10.0.10.0/24')).toMatchObject({ id: own, name: 'Mine', description: 'By hand', vlan: '10 Data' });
  expect((await db()).vlans.map((v: Rec) => v.name)).toEqual(['By hand', 'Voice']);
});

it('marks what is gone, deletes no network, and does not bring back what was deleted here', async () => {
  await start(); await call('DELETE', `/api/networks/${(await net('10.0.20.0/24')).id}`);
  expect((await sync()).note).toMatch(/1 skipped, deleted in Atlas/); expect(await net('10.0.20.0/24')).toBeUndefined();
  const all = routes[`${N}/N1/appliance/vlans`]; routes[`${N}/N1/appliance/vlans`] = all.slice(1);
  expect((await sync()).note).toMatch(/1 no longer in Meraki/); expect((await net('10.0.10.0/24')).status).toBe('Deprecated');
  expect((await sync()).note).not.toMatch(/no longer/);
  routes[`${N}/N1/appliance/vlans`] = all; await sync(); expect((await net('10.0.10.0/24')).status).toBe('Active');
});

it('leaves everything as it is where Meraki does not answer', async () => {
  await start(); routes[`${N}/N1/appliance/vlans`] = refused(403, 'no'); routes[`${O}/o2/networks`] = refused(403, 'not within an approved subnet');
  const r = await sync(); expect(r).toMatchObject({ status: 'ok', note: expect.stringMatching(/networks of HQ unavailable.*Globex was left out|Globex was left out.*networks of HQ unavailable/) });
  expect((await nets()).map((n) => n.status)).toEqual(['Active', 'Active', 'Active', 'Active']); expect((await db()).vlans.length).toBe(2);
});

it('does not believe an empty answer', async () => {
  await start(); routes[O] = [];
  expect(await sync()).toMatchObject({ status: 'error', error: expect.stringContaining('4 synced networks were left alone') });
  expect((await nets()).every((n) => n.status === 'Active')).toBe(true);
});

it('follows a client that is mapped anew', async () => {
  await start(); const other = (await call('POST', '/api/companies', { name: 'Initech' })).id; await map(other, 'o1'); await sync();
  expect((await nets()).map((n) => [n.cidr, n.company === other])).toEqual([['10.0.10.0/24', true], ['10.0.20.0/24', true], ['10.8.0.0/24', true], ['192.168.5.0/24', false]]);
  expect((await db()).vlans.map((v: Rec) => v.company === other)).toEqual([true, true]);
});

it('does not cut off addresses somebody listed when a range gets smaller', async () => {
  await start(); const n = await net('10.0.10.0/24'); await call('POST', `/api/networks/${n.id}/addresses`, { address: '10.0.10.200', name: 'Ours' });
  routes[`${N}/N1/appliance/vlans`][0].subnet = '10.0.10.0/25';
  expect((await sync()).note).toMatch(/1 could not get its new range/); expect(await net('10.0.10.0/24')).toBeTruthy();
});
