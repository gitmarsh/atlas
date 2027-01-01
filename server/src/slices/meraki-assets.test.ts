/* What Atlas documents about Meraki devices besides the device itself. The answers have the shapes of the Dashboard API v1
   (OpenAPI 1.77.0), with the secrets it sends, none of which may arrive. */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PACE } from '../integrations/adapters/meraki-api.js';
import { mapSeq } from '../lib/seq.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
const O = '/api/v1/organizations/o1', N = '/api/v1/networks/N1', W = '/api/v1/networks/N2', SUBS = '/api/v1/administered/licensing/subscription/subscriptions';
let t: TestApp, routes: Rec, asked: string[], id: string;
const refused = (status = 403) => new Response(JSON.stringify({ errors: ['no access'] }), { status });
const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => (await t.asAdmin({ method, url, ...(payload ? { payload } : {}) })).json();
const sync = async () => { asked = []; return ((await call('POST', `/api/admin/integrations/${id}/sync`, { sync: 'assets' })).runs as Rec[])[0]!; };
const assets = async (): Promise<Rec[]> => ((await call('GET', '/api/workspace')).assets as Rec[]).filter((a) => a.synced).map((a): Rec => ({ id: a.id, layout: a.layout, name: a.name, ...Object.fromEntries(a.fields.filter((f: Rec) => f.l && f.v).map((f: Rec) => [f.l, f.v])) }));
const asset = async (name: string) => (await assets()).find((a) => a.name === name)!;
const SECRETS = ['wifi-secret', 'tunnel-secret', 'bgp-secret', 'Z2AA-LICENSE-KEY', '••••', 'BEGIN CERTIFICATE'];

beforeEach(async () => {
  Object.assign(PACE, { perSecond: 1e6 });
  t = await makeTestApp();
  const uplink = (serial: string, productType: string, uplinks: Rec[]) => ({ mac: 'aa', name: serial, network: { id: 'N1' }, productType, serial, tags: [], uplinks });
  const wan = (n: number, address: string, more: Rec = {}) => ({ interface: `wan${n}`, addresses: [{ protocol: 'ipv4', assignmentMode: 'static', address, gateway: '203.0.113.1', nameservers: { addresses: ['8.8.8.8', '1.1.1.1'] }, public: { address: '203.0.113.7' }, vlan: { id: null }, ...more }] });
  routes = {
    '/api/v1/organizations': [{ id: 'o1', name: 'ExampleCo', url: 'https://n1.meraki.com/o/x/manage/organization/overview', licensing: { model: 'co-term' } }, { id: 'o2', name: 'Globex' }], '/api/v1/organizations/o2/networks': [], '/api/v1/organizations/o2/devices': [], '/api/v1/organizations/o2/licenses/overview': { status: 'OK' },
    [`${O}/networks`]: [{ id: 'N1', name: 'HQ', tags: ['berlin'], productTypes: ['appliance', 'switch', 'wireless', 'sensor', 'cellularGateway'] }, { id: 'N2', name: 'Branch', tags: [], productTypes: ['appliance'] }],
    [`${O}/devices`]: [
      { serial: 'QF1', name: 'FW-1', model: 'MX85', networkId: 'N1', productType: 'appliance', lanIp: null }, { serial: 'QF2', name: 'FW-2', model: 'MX85', networkId: 'N1', productType: 'appliance', lanIp: null },
      { serial: 'QB', name: 'FW-B', model: 'MX68CW', networkId: 'N2', productType: 'appliance', lanIp: null },
      { serial: 'QS1', name: 'SW-1', model: 'MS225-24P', networkId: 'N1', productType: 'switch', lanIp: '10.0.0.2' }, { serial: 'QS2', name: 'SW-2', model: 'MS225-24P', networkId: 'N1', productType: 'switch', lanIp: '10.0.0.3' },
      { serial: 'QA1', name: 'AP-1', model: 'MR46', networkId: 'N1', productType: 'wireless', tags: ['lobby'] }, { serial: 'QA2', name: 'AP-2', model: 'MR46', networkId: 'N1', productType: 'wireless', tags: [] },
      { serial: 'QT', name: 'Freezer', model: 'MT10', networkId: 'N1', productType: 'sensor' }, { serial: 'QG', name: 'LTE', model: 'MG41', networkId: 'N1', productType: 'cellularGateway' }],
    [`${O}/devices/availabilities`]: [],
    [`${O}/licenses/overview`]: { status: 'OK', expirationDate: 'Feb 8, 2028 UTC', licensedDeviceCounts: { MS: 4, MX: 1 } },
    [`${O}/inventory/devices`]: [
      { serial: 'QF1', model: 'MX85', sku: 'MX85-HW', networkId: 'N1', orderNumber: '4C1234567', claimedAt: '2024-02-11T00:00:00.090210Z', licenseExpirationDate: null, eox: { status: null, endOfSaleAt: null, endOfSupportAt: null }, details: [] },
      { serial: 'QS1', model: 'MS225-24P', networkId: 'N1', orderNumber: null, claimedAt: '2020-02-11T00:00:00Z', eox: { status: 'endOfSale', endOfSaleAt: '2026-07-29T02:00:00Z', endOfSupportAt: '2031-07-29T02:00:00Z' }, details: [{ name: 'Catalyst serial', value: 'FOC2234432B' }] },
      { serial: 'QZ', name: null, model: 'MR34', networkId: null, claimedAt: '2018-02-11T00:00:00Z' }],
    [`${O}/devices/uplinks/addresses/byDevice`]: [uplink('QF1', 'appliance', [wan(1, '203.0.113.5'), wan(2, '192.168.100.20', { assignmentMode: 'dynamic', gateway: '192.168.100.1', public: { address: '198.51.100.9' }, vlan: { id: '30' } })]), uplink('QB', 'appliance', [wan(1, '')])],
    [`${O}/uplinks/statuses`]: [
      { networkId: 'N2', serial: 'QB', model: 'MX68CW', highAvailability: { enabled: false, role: 'primary' }, uplinks: [{ interface: 'cellular', status: 'ready', ip: null, provider: 'AT&T', iccid: '8901', apn: 'broadband', msisdn: '15125550100', signalStat: { rsrp: '-120' } }] },
      { networkId: 'N1', serial: 'QG', model: 'MG41', uplinks: [{ interface: 'cellular', status: 'active', ip: '10.64.0.9', publicIp: '198.51.100.44', provider: 'Verizon', iccid: '8902', apn: 'vzwinternet', msisdn: null }] }],
    [`${O}/appliance/devices/redundancy/byNetwork`]: [{ networkId: 'N1', enabled: true, mode: 'active-passive', designations: [{ serial: 'QF2', priority: 2 }, { serial: 'QF1', priority: 1 }], uplink: { mode: 'virtual', interfaces: [{ name: 'wan1', addresses: [{ address: '203.0.113.9', subnet: '203.0.113.0/28' }] }] } }, { networkId: 'N2', enabled: false, mode: 'disabled', designations: [], uplink: null }],
    [`${O}/appliance/vpn/thirdPartyVPNPeers`]: { peers: [
      { peerId: '1', name: 'Azure', publicIp: '198.51.100.70', secret: 'tunnel-secret', privateSubnets: ['172.16.0.0/16'], ipsecPoliciesPreset: 'azure_v2', ikeVersion: '2', networkTags: ['berlin'], ebgpNeighbor: { remoteAsNumber: 64343, authentication: { password: 'bgp-secret' } } },
      { peerId: '2', name: 'Partner', publicIp: '198.51.100.71', secret: 'tunnel-secret', privateSubnets: ['192.168.9.0/24'], networkTags: ['none'] }] },
    [`${O}/switch/ports/bySwitch`]: [{ name: 'SW-1', serial: 'QS1', network: { id: 'N1' }, ports: [
      { portId: '1', name: 'Uplink', enabled: true, poeEnabled: true, type: 'trunk', vlan: 1, allowedVlans: 'all' }, ...[2, 3, 4].map((n) => ({ portId: String(n), name: null, enabled: true, poeEnabled: true, type: 'access', vlan: 10, voiceVlan: 20, allowedVlans: 'all', accessPolicyType: 'Open' })),
      { portId: '5', name: 'Door', enabled: false, poeEnabled: false, type: 'access', vlan: 30, voiceVlan: null, accessPolicyType: 'Sticky MAC allow list', stickyMacAllowList: ['aa:bb'] }] }],
    [`${O}/admins`]: [{ id: '1', name: 'Ann Example', email: 'ann@example.com', orgAccess: 'full', accountStatus: 'ok', twoFactorAuthEnabled: true, hasApiKey: true, lastActive: '2026-12-01T00:00:00Z', tags: [], networks: [], authenticationMethod: 'Email' }, { id: '2', name: 'Bo Example', email: 'bo@example.com', orgAccess: 'none', accountStatus: 'locked', twoFactorAuthEnabled: false, hasApiKey: false, lastActive: '', tags: [{ tag: 'berlin', access: 'read-only' }], networks: [{ id: 'N2', access: 'full' }], authenticationMethod: 'Email' }],
    [`${N}/appliance/settings`]: { deploymentMode: 'routed' }, [`${W}/appliance/settings`]: { deploymentMode: 'passthrough' },
    [`${N}/appliance/firewall/portForwardingRules`]: { rules: [{ name: 'Camera', lanIp: '10.0.0.40', allowedIps: ['any'], protocol: 'tcp', publicPort: '8100', localPort: '443', uplink: 'both' }] },
    [`${N}/appliance/firewall/oneToOneNatRules`]: { rules: [{ name: 'Mail', publicIp: '203.0.113.6', lanIp: '10.0.0.41', uplink: 'internet1', allowedInbound: [{ protocol: 'tcp', destinationPorts: ['25', '443'], allowedIps: ['198.51.100.0/24'] }] }] },
    [`${N}/appliance/firewall/oneToManyNatRules`]: { rules: [{ publicIp: '203.0.113.8', uplink: 'internet2', portRules: [{ name: 'Web', protocol: 'tcp', publicPort: '80', localIp: '10.0.0.42', localPort: '8080', allowedIps: ['any'] }] }] },
    [`${N}/appliance/firewall/firewalledServices`]: [{ service: 'ICMP', access: 'unrestricted' }, { service: 'web', access: 'restricted', allowedIps: ['198.51.100.2'] }, { service: 'SNMP', access: 'blocked' }],
    [`${N}/appliance/firewall/inboundFirewallRules`]: { rules: [] }, [`${W}/appliance/firewall/firewalledServices`]: [],
    [`${W}/appliance/firewall/inboundFirewallRules`]: { rules: [{ comment: 'Web servers', policy: 'allow', protocol: 'tcp', srcPort: 'Any', srcCidr: 'GRP[9],OBJ[7]', destPort: '443', destCidr: '10.2.0.0/24' }, { comment: '', policy: 'deny', protocol: 'any', srcPort: 'Any', srcCidr: 'Any', destPort: 'Any', destCidr: 'Any' }] },
    [`${O}/policyObjects`]: [{ id: '7', name: 'Office', type: 'cidr', cidr: '198.51.100.0/24' }], [`${O}/policyObjects/groups`]: [{ id: '9', name: 'Partners', objectIds: [7] }],
    [`${N}/appliance/vpn/siteToSiteVpn`]: { mode: 'hub', hubs: [], subnets: [{ localSubnet: '10.0.0.0/24', useVpn: true }, { localSubnet: '10.0.5.0/24', useVpn: false }] },
    [`${W}/appliance/vpn/siteToSiteVpn`]: { mode: 'spoke', hubs: [{ hubId: 'N1', useDefaultRoute: true }], subnets: [{ localSubnet: '10.2.0.0/24', useVpn: true, nat: { enabled: true, remoteSubnet: '172.20.0.0/24' } }] },
    [`${N}/wireless/ssids`]: [
      { number: 0, name: 'Corp', enabled: true, authMode: '8021x-radius', encryptionMode: 'wpa-eap', wpaEncryptionMode: 'WPA2 only', radiusServers: [{ host: '10.0.0.5', port: 1812, caCertificate: '-----BEGIN CERTIFICATE-----' }], ipAssignmentMode: 'Bridge mode', useVlanTagging: true, defaultVlanId: 20, splashPage: 'None', visible: true, availableOnAllAps: true, availabilityTags: [] },
      { number: 1, name: 'Guest', enabled: true, authMode: 'psk', psk: 'wifi-secret', encryptionMode: 'wpa', wpaEncryptionMode: 'WPA3 Transition Mode', ipAssignmentMode: 'NAT mode', splashPage: 'Click-through splash page', visible: false, availableOnAllAps: false, availabilityTags: ['lobby'] },
      { number: 2, name: 'Unconfigured SSID 3', enabled: false, authMode: 'open' }],
    [`${W}/appliance/ssids`]: [{ number: 1, name: 'Shop', enabled: true, defaultVlanId: 5, authMode: 'psk', psk: '••••', encryptionMode: 'wpa', wpaEncryptionMode: 'WPA2 only', visible: true }],
    [`${N}/switch/stacks`]: [{ id: 's1', name: 'Core', serials: ['QS1', 'QS2'], members: [{ serial: 'QS1', name: 'SW-1', role: 'active' }, { serial: 'QS2', name: 'SW-2', role: 'member' }] }],
    [`${N}/firmwareUpgrades`]: { upgradeWindow: { dayOfWeek: 'sun', hourOfDay: '4:00' }, timezone: 'America/Chicago', products: { switch: { nextUpgrade: { time: '2027-01-03T10:00:00Z', toVersion: { shortName: 'MS 18.1' } } }, wireless: { nextUpgrade: { time: '', toVersion: null } } } },
    [`${W}/firmwareUpgrades`]: { upgradeWindow: { dayOfWeek: 'monday', hourOfDay: '23:00' }, timezone: 'America/Chicago', products: {} },
  };
  vi.stubGlobal('fetch', async (u: URL | string) => { const url = new URL(String(u)), a = routes[url.pathname]; asked.push(url.pathname + decodeURIComponent(url.search)); return a instanceof Response ? a.clone() : new Response(JSON.stringify(a ?? { errors: ['no such page'] }), { status: a === undefined ? 404 : 200 }); });
  asked = []; id = (await call('POST', '/api/admin/integrations', { provider: 'meraki', credentials: { apiKey: 'k' }, schedule: 'manual' })).id;
});
afterEach(async () => { vi.unstubAllGlobals(); Object.assign(PACE, { perSecond: 5 }); await t.close(); });
const start = async () => { await sync(); await call('PUT', `/api/admin/integrations/${id}/sources`, { items: [{ kind: 'organization', id: 'o1', companyId: 'exampleco' }] }); return await sync(); };

it('reads the details only for clients that are mapped, and stores no secret', async () => {
  await sync();
  expect(asked.filter((x) => /\/networks\/N|inventory|admins|uplinks/.test(x))).toEqual([]);
  expect(await start()).toMatchObject({ status: 'ok', note: '11 added' });
  const everything = JSON.stringify(await mapSeq(['assets', 'asset_fields', 'asset_links', 'integration_objects', 'integration_runs'], (x) => t.db.prepare(`SELECT * FROM ${x}`).all()));
  expect(everything).toContain('Guest'); for (const s of SECRETS) expect(everything).not.toContain(s);
  expect(await sync()).toMatchObject({ upserted: 0, note: null });
});

it('says when hardware ends, and which devices nobody uses', async () => {
  await start();
  const sw = await asset('SW-1');
  expect(sw).toMatchObject({ 'End of Sale': '2026-07-29', 'End of Support': '2031-07-29', 'Claimed in Meraki': '2020-02-11', 'Catalyst Serial Number': 'FOC2234432B' });
  expect(await asset('FW-1')).toMatchObject({ 'Order Number': '4C1234567' }); expect(await asset('FW-1')).not.toHaveProperty('End of Support');
  const ends = (await call('GET', '/api/workspace')).expirations as Rec[];
  expect(ends).toContainEqual({ asset: sw.id, type: 'End of Support', date: '2031-07-29' }); expect(ends.some((e) => e.type === 'End of Sale')).toBe(false); // nothing to do about that one
  expect(await asset('Cisco Meraki ExampleCo')).toMatchObject({ layout: 'cloud-accounts', 'Unused devices': 'MR34 (QZ)' });
  // Meraki takes the date back.
  routes[`${O}/inventory/devices`][1].eox = null; await sync(); expect(await asset('SW-1')).not.toHaveProperty('End of Support');
});

it('describes the internet connections, and manages a firewall by them', async () => {
  await start();
  expect(await asset('FW-1')).toMatchObject({ 'Management IP': '203.0.113.5', 'Public IP': '203.0.113.7, 198.51.100.9',
    'Internet connections': 'WAN 1: 203.0.113.5 (static), gateway 203.0.113.1, public address 203.0.113.7, DNS 8.8.8.8 and 1.1.1.1\nWAN 2: 192.168.100.20 (dynamic), gateway 192.168.100.1, public address 198.51.100.9, VLAN 30, DNS 8.8.8.8 and 1.1.1.1' });
  expect(await asset('FW-B')).toMatchObject({ 'Cellular connection': 'AT&T, SIM 8901, number 15125550100, APN broadband' }); expect(await asset('FW-B')).not.toHaveProperty('Internet connections');
  expect(await asset('LTE')).toMatchObject({ layout: 'cellular-backup', Carrier: 'Verizon', 'SIM Number': '8902', APN: 'vzwinternet', 'Public IP': '198.51.100.44' });
  expect(await asset('SW-1')).toMatchObject({ 'Management IP': '10.0.0.2' });
  // A firewall that is offline has no addresses to tell, so what was known stays.
  routes[`${O}/devices/uplinks/addresses/byDevice`] = []; await sync(); expect(await asset('FW-1')).toMatchObject({ 'Management IP': '203.0.113.5', 'Public IP': '203.0.113.7, 198.51.100.9' });
});

it('puts the Wi-Fi networks on the access points that send them', async () => {
  await start();
  const corp = 'Corp: sign-in over RADIUS (10.0.0.5), WPA2 only, VLAN 20', guest = 'Guest: shared password, WPA3 Transition Mode, NAT mode, Click-through splash page, hidden, only access points tagged lobby';
  expect(await asset('AP-1')).toMatchObject({ layout: 'wireless', 'Network SSID': 'Corp, Guest', 'Encryption Type': 'WPA2 only, WPA3 Transition Mode', 'Wi-Fi networks': `${corp}\n${guest}` });
  expect(await asset('AP-2')).toMatchObject({ 'Network SSID': 'Corp', 'Encryption Type': 'WPA2 only', 'Wi-Fi networks': corp });
  expect(await asset('FW-B')).toMatchObject({ 'Wi-Fi networks': 'Shop: shared password, WPA2 only, VLAN 5' });
  expect(asked.some((x) => x.includes('/N1/appliance/ssids'))).toBe(false); // an MX85 has no Wi-Fi
});

it('describes switch ports as text, and the stack', async () => {
  await start();
  expect(await asset('SW-1')).toMatchObject({ 'Port Count': '5', 'Stack Member': 'Yes', Stack: 'Core: SW-1 (active), SW-2', Ports: '1 Uplink: trunk, native VLAN 1, all VLANs\n2-4: VLAN 10, voice VLAN 20\n5 Door: VLAN 30, no PoE, sticky MAC allow list, off' });
  expect(asked.find((x) => x.includes('bySwitch'))).toContain('perPage=50');
  routes[`${N}/switch/stacks`] = []; await sync();
  const sw = await asset('SW-1'); expect(sw['Stack Member']).toBe('No'); expect(sw).not.toHaveProperty('Stack');
});

it('lists what can be reached from the internet', async () => {
  await start();
  expect(await asset('FW-1')).toMatchObject({ 'Deployment mode': 'Routed', 'Port forwarding': 'Camera: TCP 8100 to 10.0.0.40 port 443, from anywhere, on every connection',
    NAT: 'Mail: 203.0.113.6 to 10.0.0.41, on WAN 1 (TCP 25, 443 only from 198.51.100.0/24)\nWeb: 203.0.113.8 TCP 80 to 10.0.0.42 port 8080, from anywhere, on WAN 2',
    'Reachable services': 'ICMP: from anywhere\nweb: only from 198.51.100.2\nSNMP: blocked', 'Inbound rules': 'None' });
  expect((await asset('FW-2'))['Port forwarding']).toBe((await asset('FW-1'))['Port forwarding']);
  // Passthrough: there is no NAT to ask about, and the names stand for the numbers of policy objects.
  const b = await asset('FW-B'); expect(b).toMatchObject({ 'Deployment mode': 'Passthrough', 'Inbound rules': 'Allow TCP from Partners, Office (198.51.100.0/24) to 10.2.0.0/24 port 443 (Web servers)\nDeny any from any to any' }); expect(b).not.toHaveProperty('NAT');
  expect(asked.filter((x) => /N2.*(portForwarding|Nat)/.test(x))).toEqual([]);
  // Without the names the numbers would say nothing, so the rules stay as they were.
  routes[`${O}/policyObjects`] = refused(); await sync(); expect((await asset('FW-B'))['Inbound rules']).toBe(b['Inbound rules']);
});

it('describes the VPN between sites and with others', async () => {
  await start();
  expect(await asset('FW-1')).toMatchObject({ 'Site-to-site VPN': 'Hub\nNetworks: 10.0.0.0/24', 'VPN with other firewalls': 'Azure: 198.51.100.70, networks 172.16.0.0/16, IKEv2, policy azure_v2, BGP with AS 64343' });
  expect(await asset('FW-B')).toMatchObject({ 'Site-to-site VPN': 'Spoke of HQ (all traffic)\nNetworks: 10.2.0.0/24 (seen as 172.20.0.0/24)', 'VPN with other firewalls': 'None' });
});

it('knows a warm spare pair, and the firmware window', async () => {
  await start();
  expect(await asset('FW-1')).toMatchObject({ 'HA Pair': 'Yes', 'Warm spare': 'FW-1 is in charge, FW-2 takes over\nShared address WAN 1: 203.0.113.9', 'Firmware window': 'Sunday 4:00 (America/Chicago)' });
  expect(await asset('FW-B')).toMatchObject({ 'HA Pair': 'No', 'Firmware window': 'Monday 23:00 (America/Chicago)' }); expect(await asset('FW-B')).not.toHaveProperty('Warm spare');
  expect(await asset('SW-1')).toMatchObject({ 'Next firmware upgrade': 'MS 18.1 on 2027-01-03' }); expect(await asset('AP-1')).not.toHaveProperty('Next firmware upgrade');
});

it('sums up the organization and its administrators in one record', async () => {
  await start();
  expect(await asset('Cisco Meraki ExampleCo')).toMatchObject({ Provider: 'Cisco Meraki', 'Account / Tenant ID': 'o1', 'Account Name': 'ExampleCo', 'Without two-factor sign-in': '1 of 2 administrators',
    Administrators: 'Ann Example <ann@example.com>: full access, two-factor sign-in, API key, last active 2026-12-01\nBo Example <bo@example.com>: 1 site and 1 tag, no two-factor sign-in, locked' });
});

it('puts sensors with the sensors', async () => {
  await start(); expect(await asset('Freezer')).toMatchObject({ layout: 'environment-sensors', Model: 'Cisco Meraki MT10' });
});

it('knows all three kinds of licenses', async () => {
  await start(); const name = 'Cisco Meraki licensing ExampleCo';
  expect(await asset(name)).toMatchObject({ 'License Type': 'Co-termination', 'Seats Purchased': '5', 'Renewal Date': '2028-02-08', Licenses: 'MS: 4\nMX: 1' });
  routes['/api/v1/organizations'][0].licensing.model = 'per-device';
  const lic = (n: string, more: Rec) => ({ id: n, licenseType: 'ENT', licenseKey: 'Z2AA-LICENSE-KEY', deviceSerial: null, state: 'active', expirationDate: '2027-10-30T15:01:46Z', ...more });
  routes[`${O}/licenses`] = [lic('1', { deviceSerial: 'QA1' }), lic('2', { deviceSerial: 'QA2', expirationDate: '2027-05-01T00:00:00Z' }), lic('3', { state: 'unused', expirationDate: null }), lic('4', { state: 'expired', expirationDate: '2020-01-01T00:00:00Z' })];
  routes[`${O}/inventory/devices`][0].licenseExpirationDate = '2027-10-30T15:01:46Z';
  await sync();
  expect(await asset(name)).toMatchObject({ 'License Type': 'Per device', 'Seats Purchased': '3', 'Seats Used': '2', 'Renewal Date': '2027-05-01', Licenses: 'ENT: 1 until 2027-05-01\nENT: 1 until 2027-10-30\nENT: 1 unused\nENT: 1 expired 2020-01-01' });
  expect(await asset('FW-1')).toMatchObject({ 'License Expiration': '2027-10-30' });
  routes['/api/v1/organizations'][0].licensing.model = 'subscription';
  routes[SUBS] = [{ subscriptionId: '2345', name: 'Corporate', status: 'active', startDate: '2025-06-30T00:00:00Z', endDate: '2028-06-30T00:00:00Z', webOrderId: '55598764', type: 'termed', productTypes: ['wireless'], entitlements: [{ sku: 'LIC-MS-400-L-A', seats: { assigned: 10, available: 15, limit: 25 } }], counts: { seats: { assigned: 10, available: 15, limit: 25 }, organizations: 1 } }];
  await sync();
  expect(asked.find((x) => x.startsWith(SUBS))).toContain('organizationIds[]=o1');
  expect(await asset('Cisco Meraki subscription Corporate')).toMatchObject({ layout: 'licenses', 'License Type': 'Subscription', 'License status': 'Active', 'Seats Purchased': '25', 'Seats Used': '10', 'Renewal Date': '2028-06-30', 'Order Number': '55598764', Licenses: 'LIC-MS-400-L-A: 10 of 25 used' });
  expect((await asset(name))['Meraki status']).toBe('Removed from Meraki');
  expect(JSON.stringify(await assets())).not.toContain('Z2AA');
});

it('blanks and removes nothing when a question is refused', async () => {
  await start(); const before = await assets();
  for (const key of Object.keys(routes)) if (!/organizations$|o[12]\/(networks|devices)$/.test(key)) routes[key] = refused();
  const r = await sync();
  expect(r).toMatchObject({ status: 'ok', upserted: 0 }); expect(await assets()).toEqual(before);
  expect(r.note).toContain('license overview unavailable (Provider answered 403: no access)'); expect(r.note).toContain('firmware window unavailable (Provider answered 403: no access), 2 times');
  // An answer that there is none does count.
  routes[`${N}/appliance/firewall/portForwardingRules`] = { rules: [] }; await sync(); expect((await asset('FW-1'))['Port forwarding']).toBe('None');
});

it('leaves what somebody typed', async () => {
  await start(); const ap = await asset('AP-1');
  await t.db.prepare("UPDATE asset_fields SET value = 'Ours' WHERE asset_id = ? AND label = 'Wi-Fi networks'").run(ap.id);
  await sync(); expect((await asset('AP-1'))['Wi-Fi networks']).toBe('Ours');
});

it('brings sensors that came in as network devices over to the sensors', async () => {
  await start(); const freezer = await asset('Freezer'), other = await asset('LTE');
  await t.db.prepare("INSERT OR IGNORE INTO asset_layouts (id, name, icon, desc, position, list_columns, fields, category, created_at, updated_at) VALUES ('network-devices', 'Network Devices', 'network', '', 99, '[]', '[]', '', '', '')").run();
  await t.db.prepare("UPDATE assets SET layout_id = 'network-devices' WHERE id IN (?, ?)").run(freezer.id, other.id);
  await t.db.exec(readFileSync(new URL('../migrations/144_meraki_sensors.sql', import.meta.url), 'utf8'));
  expect((await asset('Freezer')).layout).toBe('environment-sensors'); expect((await asset('LTE')).layout).toBe('network-devices');
  expect(await sync()).toMatchObject({ status: 'ok' }); expect(await asset('Freezer')).toMatchObject({ Model: 'Cisco Meraki MT10', 'Serial Number': 'QT', 'Device type': 'Sensor' });
});
