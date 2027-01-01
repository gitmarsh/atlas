/* NinjaOne devices as assets, against a stubbed API with the shapes of its Public API 2.0 spec. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestApp, type TestApp } from './test-helpers.js';
import { retryDelay } from '../integrations/http.js';
import { customValue } from '../integrations/adapters/ninjaone.js';
import { serial, size } from '../integrations/adapters/ninjaone-devices.js';

const GB = 1024 ** 3;
type Rec = Record<string, unknown>;
const server = (): Rec => ({
  id: 1, organizationId: 10, locationId: 100, nodeClass: 'WINDOWS_SERVER', approvalStatus: 'APPROVED', displayName: 'SRV-APP01', systemName: 'SRV-APP01', dnsName: 'srv-app01.example.local',
  created: 1767225600, lastContact: 1798540000.5, publicIP: '203.0.113.9', ipAddresses: ['10.0.0.5', 'fe80::1', '169.254.1.1'], macAddresses: ['AA:BB:CC:00:00:01'], lastLoggedInUser: 'EXAMPLE\\marsh', tags: ['prod', 'tier1'],
  os: { name: 'Windows Server 2022 Standard', architecture: '64-bit', releaseId: '21H2', buildNumber: '20348', lastBootTime: 1798000000 },
  system: { manufacturer: 'Dell Inc.', model: 'PowerEdge R750', serialNumber: 'ABC1234', domain: 'example.local', chassisType: 'SERVER', virtualMachine: false },
  memory: { capacity: 63.7 * GB }, processors: [{ name: 'Intel(R) Xeon(R)  Gold 5318Y', numCores: 24, numLogicalCores: 48 }, { name: 'Intel(R) Xeon(R) Gold 5318Y', numCores: 24, numLogicalCores: 48 }],
  volumes: [{ driveLetter: 'C:', label: 'OS', fileSystem: 'NTFS', deviceType: 'Local Disk', capacity: 500 * GB, freeSpace: 120 * GB, bitLockerStatus: { protectionStatus: 'PROTECTED' } }, { driveLetter: 'E:', deviceType: 'Removable Disk', capacity: 32 * GB }],
  nodeRoleId: 301, rolePolicyId: 401, assignedOwnerUid: 'uid-ann', references: { warranty: { startDate: 1735689600, endDate: 1893456000 } },
});
const guest = (): Rec => ({ id: 2, organizationId: 10, parentDeviceId: 1, nodeClass: 'VMWARE_VM_GUEST', approvalStatus: 'APPROVED', systemName: 'vm-web', processors: [{ name: 'vCPU', numCores: 2, numLogicalCores: 4 }] });
const phone = (): Rec => ({ id: 3, organizationId: 10, nodeClass: 'APPLE_IOS', displayName: 'Ann iPhone', system: { manufacturer: 'Apple', model: 'Apple iPhone 15', serialNumber: 'F2LXK' }, network: [{ imei: '356789', phoneNumber: '+15551234', carrier: 'T-Mobile' }] });
const wap = (): Rec => ({ id: 4, organizationId: 10, nodeClass: 'NMS_WAP', displayName: 'AP-Lobby', ipAddresses: ['10.0.0.20'], macAddresses: ['AA:BB:CC:00:00:04'] });

describe('ninjaone devices', () => {
  let t: TestApp, id: string, api: { devices: Rec[]; orgs: Rec[]; fail: Record<string, number[]>; tokens: number; valid: string; calls: URL[]; pageCap?: number; software?: Rec[]; places: Rec[] | null; expand?: 'refused' };
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.body ? r.json() : null }; };
  const sync = async () => (await call('POST', `/api/admin/integrations/${id}/sync`, { sync: 'devices' })).body.runs[0];
  const map = (o: object = { companyId: 'exampleco' }) => call('PUT', `/api/admin/integrations/${id}/sources`, { items: [{ kind: 'organization', id: '10', companyId: null, ...o }] });
  const assets = async () => ((await call('GET', '/api/workspace')).body.assets as Rec[]).filter((a) => a.synced) as { id: string; name: string; layout: string; company: string; updated: string; fields: { h?: string; l?: string; v?: string; href?: string }[] }[];
  const asset = async (name: string) => (await assets()).find((a) => a.name === name)!;
  const values = (a: { fields: { l?: string; v?: string }[] }) => Object.fromEntries(a.fields.filter((f) => f.l).map((f) => [f.l!, f.v]));
  const edit = async (assetId: string, layoutId: string, changes: Record<string, string>, name?: string) => {
    const layout = (await call('GET', '/api/asset-layouts')).body.items.find((l: Rec) => l.id === layoutId), now = values((await call('GET', `/api/assets/${assetId}`)).body);
    return await call('PUT', `/api/assets/${assetId}`, { ...(name ? { name } : {}), fields: layout.fields.map((f: { id: string; label: string }) => ({ fieldId: f.id, value: changes[f.label] ?? now[f.label] ?? '' })) });
  };

  beforeEach(async () => {
    api = { devices: [server(), guest(), phone(), wap(), { id: 5, organizationId: 10, nodeClass: 'CLOUD_MONITOR_TARGET' }, { id: 6, organizationId: 10, nodeClass: 'MAC', approvalStatus: 'PENDING', displayName: 'New Mac' }, { id: 7, organizationId: 20, nodeClass: 'MAC', displayName: 'Other Mac' }],
      orgs: [{ id: 10, name: 'ExampleCo' }, { id: 20, name: 'Globex' }], fail: {}, tokens: 0, valid: '', calls: [], places: [{ id: 100, name: 'HQ', organizationId: 10 }] };
    vi.stubGlobal('fetch', async (input: URL | string, init: { headers?: Record<string, string>; body?: string } = {}) => {
      const url = new URL(String(input)), q = url.searchParams;
      api.calls.push(url);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'retry-after': '0' } });
      const planned = api.fail[url.pathname]?.shift();
      if (planned) return json({ resultCode: 'planned' }, planned);
      if (url.pathname === '/ws/oauth/token') {
        const id2 = new URLSearchParams(init.body).get('client_id');
        if (id2 === 'elsewhere') return json({ resultCode: 'Client app not exist' }, 404);
        return json({ access_token: (api.valid = `tok-${++api.tokens}`), expires_in: 3600 });
      }
      if (init.headers?.Authorization !== `Bearer ${api.valid}`) return json({ error: 'invalid_token' }, 401);
      const page = (all: Rec[]) => json(all.filter((r) => Number(r.id) > Number(q.get('after') ?? 0)).slice(0, Number(q.get('pageSize'))));
      switch (url.pathname) {
        case '/v2/organizations': return page(api.orgs);
        case '/v2/devices-detailed': // like the real one: nothing about the warranty unless it is asked for
          if (api.expand === 'refused' && q.has('expand')) return json({ resultCode: 'bad' }, 400);
          return page(api.devices.map(({ references, ...d }) => (references && q.get('expand') === 'warranty' ? { ...d, references } : d)));
        case '/v2/roles': return json([{ id: 301, name: 'Windows Server' }]);
        case '/v2/policies': return json([{ id: 401, name: 'Servers' }]);
        case '/v2/users': return json([{ id: 5, uid: 'uid-ann', firstName: 'Ann', lastName: 'Lee', email: 'ann@example.com', userType: 'END_USER' }]);
        case '/v2/queries/windows-services': return json({ results: [] });
        case '/v2/locations': return api.places ? page(api.places) : json({ message: 'nope' }, 404);
        case '/v2/queries/antivirus-status': return json({ results: [{ deviceId: 1, productName: 'SentinelOne', version: '23.4', productState: 'ON', definitionStatus: 'UP_TO_DATE' }] });
        case '/v2/device-custom-fields': return json([{ name: 'assetTag', label: 'Asset tag', type: 'TEXT' }, { name: 'tier', label: 'Tier', type: 'DROPDOWN', content: { values: [{ id: 'guid-1', name: 'Gold' }] } }, { name: 'localAdmin', label: 'Local admin', type: 'TEXT_ENCRYPTED' }]);
        case '/v2/queries/custom-fields': return json({ results: [{ deviceId: 1, fields: { assetTag: 'A-0042', tier: 'guid-1', localAdmin: 'SECRET' } }] });
        case '/v2/queries/software': { const orgs = /^organization in \(([\d,]+)\)$/.exec(q.get('df') ?? '')?.[1]?.split(',') ?? []; return json({ results: api.software!.filter((x) => orgs.includes(String(api.devices.find((d) => d.id === x.deviceId)?.organizationId))) }); }
        default: return json({ message: 'nope' }, 404);
      }
    });
    t = await makeTestApp();
    id = (await call('POST', '/api/admin/integrations', { provider: 'ninjaone', name: 'Ninja', credentials: { clientId: `c-${Math.random()}`, clientSecret: 's' }, schedule: 'manual' })).body.id;
    return async () => { await t.close(); };
  });
  afterEach(() => vi.unstubAllGlobals());

  it('imports nothing until an organization has a client, and suggests the match', async () => {
    expect(await sync()).toMatchObject({ status: 'ok', fetched: 7, upserted: 0, note: '6 not mapped to a client' });
    expect((await call('GET', `/api/admin/integrations/${id}/sources`)).body.items).toEqual([
      { kind: 'organization', id: '10', name: 'ExampleCo', items: 5, companyId: null, suggestedCompanyId: 'exampleco' }, { kind: 'organization', id: '20', name: 'Globex', items: 1, companyId: null, suggestedCompanyId: null }]);
  });

  it('fills a computer with everything NinjaOne knows about it', async () => {
    await sync(); await map();
    expect((await sync()).note).toBe('5 added, 1 not mapped to a client');
    const a = await asset('SRV-APP01'), v = values(a);
    expect(a).toMatchObject({ layout: 'computer-assets', company: 'exampleco', synced: 'Ninja' });
    expect(v).toMatchObject({
      Model: 'Dell Inc. PowerEdge R750', 'Service tag': 'ABC1234', 'Device type': 'Windows server', Chassis: 'Server', Processor: '2 × Intel(R) Xeon(R) Gold 5318Y (24 cores, 48 threads)', Memory: '64 GB', 'Hard drive size': '500 GB',
      Disks: 'C: (OS): 500 GB, 120 GB free, NTFS, BitLocker on', 'Operating system': 'Windows Server 2022 Standard', 'OS version': '21H2, build 20348, 64-bit', 'Last boot': '2026-12-23',
      Antivirus: 'SentinelOne 23.4 (on, definitions up to date)', Hostname: 'srv-app01.example.local', Domain: 'example.local', 'IP address': '10.0.0.5', 'MAC address': 'AA:BB:CC:00:00:01', 'Public IP': '203.0.113.9',
      Location: 'HQ', 'Assigned to': 'Ann Lee', 'Last user': 'EXAMPLE\\marsh', 'Warranty Start': '2025-01-01', 'Warranty End': '2030-01-01', 'NinjaOne link': 'https://app.ninjarmm.com/#/deviceDashboard/1/overview',
      'NinjaOne role': 'Windows Server', 'NinjaOne policy': 'Servers', 'NinjaOne tags': 'prod, tier1', 'Added to NinjaOne': '2026-01-01', 'Last contact': '2026-12-29', 'NinjaOne status': 'Active',
    });
    expect(Object.keys(v).filter((k) => k.toLowerCase() === 'operating system')).toHaveLength(1); // the layout's own field, not a second one
    expect(a.fields.filter((f) => f.h).map((f) => f.h)).toEqual(['Hardware', 'Operating system details', 'Network', 'Assignment', 'Warranty', 'NinjaOne']);
    expect((await call('GET', '/api/expirations')).body.items).toContainEqual(expect.objectContaining({ asset: a.id, type: 'Warranty End', date: '2030-01-01' }));
  });

  it('links to the address people sign in at, and still asks the API at its own', async () => {
    await sync(); await map(); await sync();
    const link = async () => values(await asset('SRV-APP01'))['NinjaOne link'], put = (config: object) => call('PUT', `/api/admin/integrations/${id}`, { config });
    expect((await put({ webUrl: 'https://msp.example.com/#/login' })).status).toBe(200);
    api.calls = []; await sync();
    expect(await link()).toBe('https://msp.example.com/#/deviceDashboard/1/overview');
    expect([...new Set(api.calls.map((u) => u.host))]).toEqual(['app.ninjarmm.com']);
    for (const webUrl of ['msp.example.com', 'javascript:alert(1)', 'ftp://msp.example.com', 5]) expect((await put({ webUrl })).status).toBe(400);
    await put({}); await sync();
    expect(await link()).toBe('https://app.ninjarmm.com/#/deviceDashboard/1/overview');
  });

  it('does without the warranty when NinjaOne does not understand the question, and keeps the dates it has', async () => {
    await sync(); await map(); await sync();
    api.expand = 'refused'; expect(await sync()).toMatchObject({ status: 'ok', note: expect.stringContaining('warranty dates unavailable') });
    expect(values(await asset('SRV-APP01'))).toMatchObject({ 'Warranty End': '2030-01-01', 'Assigned to': 'Ann Lee', 'NinjaOne policy': 'Servers' });
  });

  it('puts virtual machines, phones and network gear in their own layouts, using the fields those have', async () => {
    await sync(); await map(); await sync();
    expect(await asset('vm-web')).toMatchObject({ layout: 'virtual-machines' });
    expect(values(await asset('vm-web'))).toMatchObject({ 'Host Server': 'SRV-APP01', vCPUs: '4' });
    expect(values(await asset('Ann iPhone'))).toMatchObject({ 'Make / Model': 'Apple iPhone 15', 'Serial Number': 'F2LXK', IMEI: '356789', 'Phone Number': '+15551234', Carrier: 'T-Mobile', 'MDM Enrolled': 'Yes' });
    expect(await asset('AP-Lobby')).toMatchObject({ layout: 'wireless' });
    expect(values(await asset('AP-Lobby'))).toMatchObject({ 'Device type': 'Wireless access point', 'Management IP Address/URL': '10.0.0.20' });
    expect(values(await asset('AP-Lobby'))).not.toHaveProperty('IMEI');
  });

  it('makes a record of every location, with its address in parts, and uses the one that is there already', async () => {
    api.places = [{ id: 100, name: 'HQ', organizationId: 10, address: '12 Main St, Suite 400, Austin, TX 78701, USA', description: 'Ring twice' }, { id: 101, name: 'Warehouse', organizationId: 10, address: 'Behind the station' }, { id: 200, name: 'Main Office', organizationId: 20 }];
    const own = (await call('POST', '/api/companies/exampleco/assets', { layoutId: 'locations', name: 'warehouse', fields: [] })).body.id;
    await sync(); await map();
    expect((await sync()).note).toBe('5 added, 1 matched to existing assets, 2 not mapped to a client');
    const hq = await asset('HQ'), house = (await call('GET', `/api/assets/${own}`)).body;
    expect(hq).toMatchObject({ layout: 'locations', company: 'exampleco', synced: 'Ninja' });
    expect(values(hq)).toMatchObject({ 'Address Line 1': '12 Main St', 'Address Line 2': 'Suite 400', City: 'Austin', 'State/Region/Province': 'TX', 'Postal Code': '78701', Country: 'United States', 'Special Information': 'Ring twice', 'NinjaOne status': 'Active' });
    expect([house.synced, values(house)['Address Line 1'], values(house)['City']]).toEqual(['Ninja', 'Behind the station', '']);
    expect(await asset('Main Office')).toBeUndefined();
    expect((await call('GET', `/api/admin/integrations/${id}/sources`)).body.items.map((s: Rec) => s.items)).toEqual([5, 1]); // devices only
  });

  it('a location renamed here gives its name to its devices; one that is gone is marked, one that was not read is not', async () => {
    await sync(); await map(); await sync();
    const hq = await asset('HQ');
    await edit(hq.id, 'locations', { 'Door Code': '1234' }, 'Head office');
    await sync();
    expect(values(await asset('SRV-APP01')).Location).toBe('Head office');
    expect(values(await asset('Head office'))).toMatchObject({ 'Door Code': '1234' });
    const kept = api.places; api.places = null;
    expect((await sync()).note).toContain('locations unavailable');
    expect([values(await asset('Head office'))['NinjaOne status'], values(await asset('SRV-APP01')).Location]).toEqual(['Active', 'Head office']);
    api.places = [{ id: 300, name: 'New', organizationId: 10 }]; await sync();
    expect(values(await asset('Head office'))['NinjaOne status']).toBe('Removed from NinjaOne');
    // No devices at all looks like a key that sees too little, also when the locations are there.
    api.places = kept; api.devices = [];
    expect(await sync()).toMatchObject({ status: 'error', error: expect.stringContaining('returned no devices') });
    expect(values(await asset('SRV-APP01'))['NinjaOne status']).toBe('Active');
  });

  it('follows changes, but keeps what someone typed in Atlas', async () => {
    await sync(); await map(); await sync();
    expect((await sync()).note).toBe('1 not mapped to a client'); // nothing changed, nothing written
    const a = await asset('SRV-APP01');
    expect((await edit(a.id, 'computer-assets', { Location: 'Rack 4, HQ', Notes: 'Do not reboot on Fridays' })).status).toBe(200);
    Object.assign(api.devices[0]!, { memory: { capacity: 128 * GB }, lastLoggedInUser: 'EXAMPLE\\ann', displayName: 'SRV-APP01-NEW' });
    expect((await sync()).note).toMatch(/^2 updated/); // the server, and the VM that names it as its host
    expect(values(await asset('vm-web'))['Host Server']).toBe('SRV-APP01-NEW');
    const b = await asset('SRV-APP01-NEW');
    expect(b.id).toBe(a.id);
    expect(values(b)).toMatchObject({ Memory: '128 GB', 'Last user': 'EXAMPLE\\ann', Location: 'Rack 4, HQ', Notes: 'Do not reboot on Fridays' });
    await edit(a.id, 'computer-assets', { Location: '' }, 'App server');
    await sync();
    expect(values(await asset('App server')).Location).toBe('HQ'); // cleared: NinjaOne fills it again; the typed name stays
  });

  it('leaves a typed value alone even after NinjaOne reported the same for a while', async () => {
    await sync(); await map(); await sync();
    const a = await asset('SRV-APP01');
    await edit(a.id, 'computer-assets', { Memory: '96 GB' });
    for (const gb of [64, 96, 128]) { Object.assign(api.devices[0]!, { memory: { capacity: gb * GB } }); await sync(); expect(values(await asset('SRV-APP01')).Memory).toBe('96 GB'); }
  });

  it('cuts the ties to the old client when its organization is mapped to another one', async () => {
    await sync(); await map(); await sync();
    const a = await asset('SRV-APP01'), to = (await call('POST', '/api/companies', { name: 'Globex' })).body.id;
    const p = (await call('POST', '/api/companies/exampleco/passwords', { name: 'Local admin', password: 'x', assetId: a.id })).body.id;
    await t.db.prepare("INSERT INTO portal_records (record_type, record_id) VALUES ('asset', ?)").run(a.id);
    await t.db.prepare("INSERT INTO rack_units (rack_id, unit, asset_id) VALUES ('ba17d9eddc78', 20, ?)").run(a.id);
    await map({ companyId: to }); await sync();
    expect((await asset('SRV-APP01')).company).toBe(to);
    expect((await call('GET', `/api/passwords/${p}`)).body.assetId).toBeNull();
    expect(await t.db.prepare('SELECT (SELECT COUNT(*) FROM portal_records) + (SELECT COUNT(*) FROM rack_units WHERE asset_id = ?) AS n').get(a.id)).toEqual({ n: 0 });
  });

  it('does not stamp an asset as updated for a new last user or free space', async () => {
    await sync(); await map(); await sync();
    const before = await asset('SRV-APP01');
    api.devices[0]!.lastLoggedInUser = 'EXAMPLE\\bob';
    expect((await sync()).note).toBe('1 not mapped to a client');
    const after = await asset('SRV-APP01');
    expect([values(after)['Last user'], after.updated]).toEqual(['EXAMPLE\\bob', before.updated]);
  });

  it('links assets that are already documented, by serial or by name, and never by a junk serial', async () => {
    const make = async (name: string, tag: string) => (await call('POST', '/api/companies/exampleco/assets', { layoutId: 'computer-assets', name, fields: [{ fieldId: 'fld_computer-assets_3', value: tag }, { fieldId: 'fld_computer-assets_1', value: '64 GB ECC' }] })).body.id;
    const bySerial = await make('App box', 'abc1234'), byName = await make('mac-01', ''), clash = await make('mac-02', 'REAL999'), junk = await make('Old PC', 'Default string');
    api.devices.push({ id: 30, organizationId: 10, nodeClass: 'MAC', displayName: 'MAC-01' }, { id: 31, organizationId: 10, nodeClass: 'MAC', displayName: 'MAC-02', system: { serialNumber: 'OTHER11' } }, { id: 32, organizationId: 10, nodeClass: 'WINDOWS_WORKSTATION', displayName: 'New PC', system: { serialNumber: 'Default string' } });
    await sync(); await map();
    expect((await sync()).note).toMatch(/^6 added, 2 matched to existing assets/);
    const linked = (await assets()).map((a) => a.id);
    expect(linked).toEqual(expect.arrayContaining([bySerial, byName]));
    expect(linked).not.toContain(clash);
    expect(linked).not.toContain(junk);
    expect((await assets()).find((a) => a.id === bySerial)).toMatchObject({ name: 'App box' });
    expect(values((await assets()).find((a) => a.id === bySerial)!)).toMatchObject({ Memory: '64 GB ECC', Hostname: 'srv-app01.example.local' });
  });

  it('marks a device that left NinjaOne, and does not bring back an asset deleted in Atlas', async () => {
    await sync(); await map(); await sync();
    const vm = await asset('vm-web');
    await call('DELETE', `/api/assets/${vm.id}`);
    api.devices = api.devices.filter((d) => d.id !== 3);
    expect((await sync()).note).toBe('1 no longer in NinjaOne, 1 not mapped to a client, 1 skipped (deleted in Atlas)');
    expect(values(await asset('Ann iPhone'))['NinjaOne status']).toBe('Removed from NinjaOne');
    expect(await asset('vm-web')).toBeUndefined();
    api.devices = [];
    expect(await sync()).toMatchObject({ status: 'error', error: expect.stringContaining('left alone') });
    expect(values(await asset('SRV-APP01'))['NinjaOne status']).toBe('Active');
  });

  it('leaves a field out once an admin has removed it from the layout', async () => {
    await sync(); await map(); await sync();
    const layout = (await call('GET', '/api/asset-layouts')).body.items.find((l: Rec) => l.id === 'computer-assets');
    await call('PUT', '/api/admin/asset-layouts/computer-assets', { ...layout, fields: layout.fields.filter((f: Rec) => f.label !== 'Public IP') });
    api.devices[0]!.publicIP = '203.0.113.10';
    await sync();
    const again = (await call('GET', '/api/asset-layouts')).body.items.find((l: Rec) => l.id === 'computer-assets');
    expect(again.fields.map((f: Rec) => f.label)).not.toContain('Public IP');
  });

  it('creates clients from organizations on request', async () => {
    await sync(); await map({ create: true });
    const items = (await call('GET', `/api/admin/integrations/${id}/sources`)).body.items;
    expect(items[0].companyId).toBe('exampleco'); // the client of that name, not a second one
    await call('PUT', `/api/admin/integrations/${id}/sources`, { items: [{ kind: 'organization', id: '20', companyId: null, create: true }] });
    await sync();
    const globex = (await call('GET', '/api/companies')).body.items.find((c: Rec) => c.name === 'Globex');
    expect(await asset('Other Mac')).toMatchObject({ company: globex.id });
  });

  it('copies chosen custom fields, never encrypted ones, and says what it skipped', async () => {
    await call('PUT', `/api/admin/integrations/${id}`, { config: { customFields: 'Asset tag, tier, Local admin, Nope' } });
    await sync(); await map();
    const r = await sync();
    expect(r.note).toContain('“Local admin” is encrypted');
    expect(r.note).toContain('no custom field “Nope”');
    expect(values(await asset('SRV-APP01'))).toMatchObject({ 'Asset tag': 'A-0042', Tier: 'Gold' });
    expect(JSON.stringify(await assets())).not.toContain('SECRET');
    expect(api.calls.filter((u) => u.pathname === '/v2/queries/custom-fields').every((u) => u.searchParams.get('fields') === 'assetTag,tier' && !u.searchParams.has('showSecureValues'))).toBe(true);
  });

  it('rides out rate limits, short outages and a revoked token, and survives a missing report', async () => {
    api.fail = { '/v2/organizations': [429, 503], '/v2/devices-detailed': [401], '/v2/queries/antivirus-status': [403] };
    await map().catch(() => {});
    const r = await sync();
    expect(r).toMatchObject({ status: 'ok', fetched: 7 });
    expect(r.note).toContain('antivirus status unavailable');
    expect(api.tokens).toBe(2);
    api.fail = { '/v2/devices-detailed': [503, 503, 503, 503] };
    expect(await sync()).toMatchObject({ status: 'error', error: expect.stringContaining('503') });
  });

  it('keeps the software of devices that are assets, and nothing of the others', async () => {
    const run = async () => (await call('POST', `/api/admin/integrations/${id}/sync`, { sync: 'software' })).body.runs[0], stored = async () => (await t.db.prepare('SELECT external_id AS e, company_id AS c FROM integration_objects ORDER BY external_id').all()).map((r) => Object.values(r as Rec).join(' '));
    api.software = [{ deviceId: 1, name: 'Zoom', version: '6' }, { deviceId: 1, name: 'Chrome', version: '1' }, { deviceId: 7, name: 'Zoom', version: '6' }, { deviceId: 999, name: 'Zoom' }];
    await sync(); api.calls = [];
    expect(await run()).toMatchObject({ status: 'ok', fetched: 0, upserted: 0, note: 'no device belongs to a client yet' });
    expect(api.calls.some((u) => u.pathname === '/v2/queries/software')).toBe(false);
    await map(); await sync();
    expect(await run()).toMatchObject({ status: 'ok', fetched: 2, upserted: 2, note: null });
    expect(await stored()).toEqual(['1:Chrome:1 exampleco', '1:Zoom:6 exampleco']);
    api.software = [{ deviceId: 1, name: 'Chrome', version: '2' }];
    await run();
    expect(await stored()).toEqual(['1:Chrome:2 exampleco']);
  });

  it('pages through large tenants', async () => {
    api.devices = Array.from({ length: 620 }, (_, i) => ({ id: i + 1, organizationId: 10, nodeClass: 'WINDOWS_WORKSTATION', displayName: `PC-${i + 1}` }));
    await sync(); await map();
    expect(await sync()).toMatchObject({ fetched: 621, upserted: 621 });
    expect(await assets()).toHaveLength(621);
    expect((await sync()).note).toBeNull();
  }, 30_000);

  it('explains a client ID that belongs to another region', async () => {
    const other = (await call('POST', '/api/admin/integrations', { provider: 'ninjaone', credentials: { clientId: 'elsewhere', clientSecret: 's' }, schedule: 'manual' })).body.id;
    expect((await call('POST', `/api/admin/integrations/${other}/test`)).body.message).toContain('is your NinjaOne region');
    expect((await call('POST', `/api/admin/integrations/${id}/test`)).body).toEqual({ ok: true, message: 'Connected' });
  });

  it('formats values', () => {
    expect([size(256 * GB), size(1.5 * 1024 * GB), size(0), size(undefined)]).toEqual(['256 GB', '1.5 TB', '', '']);
    expect([serial('To Be Filled By O.E.M.', '', 'XYZ-77'), serial('0000000'), serial('None')]).toEqual(['XYZ-77', '', '']);
    expect([customValue({ name: 'a', type: 'CHECKBOX' }, 'true'), customValue({ name: 'a', type: 'DATE' }, 1767225600000), customValue({ name: 'a', type: 'WYSIWYG' }, { text: 'Hi', html: '<p>Hi</p>' })]).toEqual(['Yes', '2026-01-01', 'Hi']);
    expect([retryDelay('7', 1), retryDelay(null, 3), retryDelay('9999', 1)]).toEqual([7000, 4000, 60000]);
  });
});
