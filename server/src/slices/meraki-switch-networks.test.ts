/* The subnets of Meraki sites whose appliance is in passthrough mode: they come from the switches. Shapes of the Dashboard API v1. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PACE } from '../integrations/adapters/meraki-api.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
const O = '/api/v1/organizations/o1', N = '/api/v1/networks/N1', D = '/api/v1/devices';
let t: TestApp, routes: Rec, id: string, asked: string[];
const refused = (status: number, ...errors: string[]) => new Response(JSON.stringify({ errors }), { status });
const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => (await t.asAdmin({ method, url, ...(payload ? { payload } : {}) })).json();
const sync = async (key = 'networks') => { asked = []; return ((await call('POST', `/api/admin/integrations/${id}/sync`, { sync: key })).runs as Rec[])[0]!; };
const db = async () => (await call('GET', '/api/workspace')) as Rec;
const nets = async () => ((await db()).networks as Rec[]).filter((n) => n.details.from);
const net = async (cidr: string) => (await nets()).find((n) => n.cidr === cidr)!;
const face = (vlanId: number, more: Rec = {}) => ({ interfaceId: `i${vlanId}`, name: `Net ${vlanId}`, mode: 'vlan', subnet: `10.1.${vlanId}.0/24`, interfaceIp: `10.1.${vlanId}.1`, vlanId, uplinkV4: false, ...more });
const server = (vlan: number, subnet: string | null, more: Rec = {}) => ({ mac: '00:11:22:33:44:55', vlan, isAllowed: true, type: 'discovered', device: null, ipv4: { address: `10.1.${vlan}.5`, subnet, gateway: `10.1.${vlan}.254` }, isConfigured: false, ...more });

beforeEach(async () => {
  Object.assign(PACE, { perSecond: 1e6 });
  t = await makeTestApp(); await t.db.prepare('DELETE FROM networks').run();
  routes = {
    '/api/v1/organizations': [{ id: 'o1', name: 'ExampleCo' }, { id: 'o2', name: 'Globex' }], '/api/v1/organizations/o2/networks': [], '/api/v1/organizations/o2/devices': [],
    [`${O}/networks`]: [{ id: 'N1', name: 'Plant', productTypes: ['appliance', 'switch'] }],
    [`${O}/devices`]: [{ serial: 'QF', name: 'FW', model: 'MX68', networkId: 'N1', productType: 'appliance' },
      { serial: 'QC', name: 'CORE', model: 'MS225-24P', mac: 'aa:aa:aa:aa:aa:02', networkId: 'N1', productType: 'switch', lanIp: '10.1.10.2' }, { serial: 'QE', name: 'EDGE', model: 'MS120-8LP', networkId: 'N1', productType: 'switch' }],
    [`${N}/appliance/settings`]: { clientTrackingMethod: 'MAC address', deploymentMode: 'passthrough' },
    [`${N}/appliance/vlans`]: refused(400, 'VLANs are not enabled for this network'),
    [`${N}/switch/stacks`]: [], [`${D}/QC/switch/routing/interfaces`]: [face(10)], [`${N}/switch/dhcp/v4/servers/seen`]: [server(20, '10.1.20.0/24')],
    [`${N}/appliance/vpn/siteToSiteVpn`]: { mode: 'hub', hubs: [], subnets: [{ localSubnet: '10.1.30.0/24', useVpn: true }, { localSubnet: '10.0.0.0/8', useVpn: true }] },
  };
  vi.stubGlobal('fetch', async (u: URL | string) => { const url = new URL(String(u)), a = routes[url.pathname]; asked.push(url.pathname + url.search); return a instanceof Response ? a.clone() : new Response(JSON.stringify(a ?? { errors: ['no such page'] }), { status: a === undefined ? 404 : 200 }); });
  asked = []; id = (await call('POST', '/api/admin/integrations', { provider: 'meraki', credentials: { apiKey: 'k' }, schedule: 'manual' })).id;
});
afterEach(async () => { vi.unstubAllGlobals(); Object.assign(PACE, { perSecond: 5 }); await t.close(); });
const start = async () => { await sync('assets'); await call('PUT', `/api/admin/integrations/${id}/sources`, { items: [{ kind: 'organization', id: 'o1', companyId: 'exampleco' }] }); await sync('assets'); return await sync(); };

it('takes them from what the switches route, the DHCP servers they saw, and the VPN', async () => {
  expect(await start()).toMatchObject({ status: 'ok', note: '3 added' });
  expect((await nets()).map((n) => [n.cidr, n.name, n.vlan, n.details.gateway, n.details.dhcp])).toEqual([
    ['10.1.10.0/24', 'Net 10', '10 Net 10', '10.1.10.1', ''], ['10.1.20.0/24', 'VLAN 20', '20 VLAN 20', '10.1.20.254', 'Given out by 10.1.20.5'], ['10.1.30.0/24', '10.1.30.0/24', '', '', '']]);
  const a = (await db()).assets as Rec[], at = async (cidr: string) => ((await net(cidr)).addresses as Rec[]).map((x) => [x.address, x.name, a.find((y) => y.id === x.asset)?.name]);
  expect(await at('10.1.10.0/24')).toEqual([['10.1.10.1', 'Gateway', 'CORE'], ['10.1.10.2', 'CORE', 'CORE']]);
  expect(await at('10.1.20.0/24')).toEqual([['10.1.20.5', 'DHCP server', undefined], ['10.1.20.254', 'Gateway', undefined]]);
  // Not asked: what an appliance in this mode does not have, and a switch that cannot route.
  expect(asked.filter((x) => /vlans|singleLan|staticRoutes|QE/.test(x))).toEqual([]);
  expect(asked.find((x) => x.includes('servers/seen'))).toContain('timespan=2678400');
  expect(await sync()).toMatchObject({ upserted: 0 });
});

it('knows one subnet from several places as one network', async () => {
  routes[`${N}/switch/dhcp/v4/servers/seen`] = [server(10, '10.1.10.0/24', { ipv4: { address: '10.1.10.5/24', subnet: '10.1.10.0/24', gateway: '10.1.10.1' } }), server(10, '10.1.10.0/24', { mac: '00:11:22:33:44:66', type: 'device', device: { serial: 'QC', name: 'CORE' }, ipv4: { address: '10.1.10.1', subnet: '10.1.10.0/24', gateway: '10.1.10.1' } })];
  routes[`${N}/appliance/vpn/siteToSiteVpn`].subnets = [{ localSubnet: '10.1.10.0/24', useVpn: true }];
  await start();
  expect((await nets()).map((n) => [n.cidr, n.name, n.details.gateway, n.details.dhcp])).toEqual([['10.1.10.0/24', 'Net 10', '10.1.10.1', 'Given out by 10.1.10.5 and CORE']]);
});

it('never makes up a mask, and leaves out a blocked server, a loopback and a point', async () => {
  routes[`${N}/switch/dhcp/v4/servers/seen`] = [server(20, null), server(21, '10.1.21.0'), server(22, '10.1.22.0/24', { isAllowed: false }), server(23, '10.1.23.4/32'), server(24, '0.0.0.0/0')];
  routes[`${D}/QC/switch/routing/interfaces`] = [face(10), face(11, { mode: 'loopback' }), face(12, { subnet: null, ipv6: { prefix: '2001:db8::/64' } })];
  await start();
  expect((await nets()).map((n) => n.cidr)).toEqual(['10.1.10.0/24', '10.1.30.0/24']);
});

it('asks a stack once instead of each of its switches', async () => {
  routes[`${O}/devices`][2].model = 'MS225-48LP';
  routes[`${N}/switch/stacks`] = [{ id: 's1', name: 'Core', serials: ['QC', 'QE'], members: [] }]; routes[`${N}/switch/stacks/s1/routing/interfaces`] = [face(40)];
  await start();
  expect((await nets()).map((n) => n.cidr)).toEqual(['10.1.20.0/24', '10.1.30.0/24', '10.1.40.0/24']);
  expect(asked.filter((x) => x.includes('/routing/interfaces'))).toEqual([`${N}/switch/stacks/s1/routing/interfaces`]);
});

it('keeps what it had where one of the places does not answer, and still takes the rest', async () => {
  await start();
  routes[`${N}/switch/dhcp/v4/servers/seen`] = refused(403, 'no'); routes[`${D}/QC/switch/routing/interfaces`] = [face(10), face(11)];
  expect(await sync()).toMatchObject({ status: 'ok', note: expect.stringMatching(/^1 added, networks of Plant partly unavailable \(DHCP servers seen by the switches: Provider answered 403: no\)$/) });
  expect((await nets()).map((n) => [n.cidr, n.status])).toEqual([['10.1.10.0/24', 'Active'], ['10.1.11.0/24', 'Active'], ['10.1.20.0/24', 'Active'], ['10.1.30.0/24', 'Active']]);
  // An answer without it does count.
  routes[`${N}/switch/dhcp/v4/servers/seen`] = [];
  expect((await sync()).note).toBe('1 no longer in Meraki'); expect((await net('10.1.20.0/24')).status).toBe('Deprecated');
});

it('takes nothing off a network when one of the places that describe it does not answer', async () => {
  routes[`${D}/QC/switch/routing/interfaces`] = [face(20)]; await start();
  const now = async () => { const n = await net('10.1.20.0/24'); return [n.name, n.vlan, n.details.gateway, n.details.dhcp, n.addresses.length]; }, was = await now();
  expect(was).toEqual(['Net 20', '20 Net 20', '10.1.20.1', 'Given out by 10.1.20.5', 2]);
  const { [`${D}/QC/switch/routing/interfaces`]: faces, [`${N}/switch/dhcp/v4/servers/seen`]: seen } = routes;
  routes[`${D}/QC/switch/routing/interfaces`] = refused(403, 'no'); await sync(); expect(await now()).toEqual(was);
  Object.assign(routes, { [`${D}/QC/switch/routing/interfaces`]: faces, [`${N}/switch/dhcp/v4/servers/seen`]: refused(403, 'no') }); await sync(); expect(await now()).toEqual(was);
  routes[`${N}/switch/dhcp/v4/servers/seen`] = seen; expect(await sync()).toMatchObject({ upserted: 0, note: null });
});

it('does not guess when Meraki neither tells the mode nor the subnets', async () => {
  routes[`${N}/appliance/settings`] = { deploymentMode: 'routed' }; routes[`${N}/appliance/vlans`] = [{ id: 10, name: 'Data', subnet: '10.1.10.0/24', applianceIp: '10.1.10.1' }]; routes[`${N}/appliance/staticRoutes`] = [];
  await start(); expect((await nets()).map((n) => n.status)).toEqual(['Active']);
  routes[`${N}/appliance/settings`] = refused(403, 'no'); routes[`${N}/appliance/vlans`] = refused(400, 'something else'); routes[`${N}/appliance/singleLan`] = refused(400, 'something else');
  expect((await sync()).note).toMatch(/networks of Plant unavailable/); expect((await nets()).map((n) => n.status)).toEqual(['Active']);
  routes[`${N}/appliance/vlans`] = []; expect((await sync()).note).toMatch(/networks of Plant unavailable/); expect((await nets()).map((n) => n.status)).toEqual(['Active']);
});

it('gives the gateway of a warm spare pair to the primary, and takes it from nobody when Meraki does not tell', async () => {
  routes[`${O}/devices`].push({ serial: 'QF2', name: 'FW-2', model: 'MX68', networkId: 'N1', productType: 'appliance' });
  routes[`${N}/appliance/settings`] = { deploymentMode: 'routed' }; routes[`${N}/appliance/vlans`] = [{ id: 10, name: 'Data', subnet: '10.1.10.0/24', applianceIp: '10.1.10.1' }]; routes[`${N}/appliance/staticRoutes`] = [];
  const pair = [{ networkId: 'N1', name: 'Plant', enabled: true, mode: 'active-passive', designations: [{ serial: 'QF2', priority: 1 }, { serial: 'QF', priority: 2 }], uplink: { mode: 'public', interfaces: [] } }];
  routes[`${O}/appliance/devices/redundancy/byNetwork`] = pair[0]; // the documentation shows one object, the list comes with pages
  await start();
  const gateway = async () => { const w = await db(), x = ((await net('10.1.10.0/24')).addresses as Rec[]).find((a) => a.name === 'Gateway')!; return (w.assets as Rec[]).find((a) => a.id === x.asset)?.name; };
  expect(await gateway()).toBe('FW-2'); routes[`${O}/appliance/devices/redundancy/byNetwork`] = pair; expect(await sync()).toMatchObject({ upserted: 0 });
  routes[`${O}/appliance/devices/redundancy/byNetwork`] = refused(403, 'no'); await sync(); expect(await gateway()).toBe('FW-2');
});
