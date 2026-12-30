/* What else NinjaOne knows: virtual hosts, server roles, equipment written down by hand. The answers have
   the shape of its Public API 2.0 description. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { customValue } from '../integrations/adapters/ninjaone.js';
import { report } from '../integrations/adapters/ninjaone-api.js';
import { serverFacts } from '../integrations/adapters/ninjaone-servers.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
const GB = 1024 ** 3;
let t: TestApp, id: string, api: { devices: Rec[]; places: Rec[]; services: Rec[]; software: Rec[]; contacts: Rec[]; related: Rec[]; docs: Rec[]; roles: Rec[]; policies: Rec[]; users: Rec[]; most: number; no: string[] }, calls: URL[];
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.body ? r.json() : null }; };
const sync = async (key = 'devices') => (await call('POST', `/api/admin/integrations/${id}/sync`, { sync: key })).body.runs?.[0] as Rec;
const map = (org = '10', companyId: string | null = 'exampleco') => call('PUT', `/api/admin/integrations/${id}/sources`, { items: [{ kind: 'organization', id: org, companyId }] });
const set = (config: Rec) => call('PUT', `/api/admin/integrations/${id}`, { config });
const named = (name: string) => t.db.prepare('SELECT a.id, a.layout_id AS layout FROM assets a WHERE a.name = ?').all(name) as { id: string; layout: string }[];
const fieldsOf = (assetId: string) => Object.fromEntries((t.db.prepare('SELECT label, value FROM asset_fields WHERE asset_id = ? AND label IS NOT NULL').all(assetId) as { label: string; value: string }[]).map((f) => [f.label, f.value]));
const values = (name: string) => fieldsOf(named(name)[0]!.id);
const asked = (path: string) => calls.filter((u) => u.pathname === path);
const pc = (n: number, more: Rec = {}) => ({ id: n, organizationId: 10, nodeClass: 'WINDOWS_WORKSTATION', deviceType: 'AgentDevice', approvalStatus: 'APPROVED', displayName: `PC-${n}`, ...more });
const srv = (n: number, more: Rec = {}) => pc(n, { nodeClass: 'WINDOWS_SERVER', displayName: `SRV-${n}`, ...more });
const service = (deviceId: number, name: string, displayName: string, userName = 'LocalSystem', startType = 'AUTO_START') => ({ deviceId, name, displayName, description: 'x', startType, userName, state: 'RUNNING' });

beforeEach(async () => {
  calls = [];
  api = { devices: [pc(1)], places: [], services: [], software: [], contacts: [], related: [], docs: [], roles: [], policies: [], users: [], most: 1000, no: [] };
  vi.stubGlobal('fetch', async (input: URL | string) => {
    const url = new URL(String(input)), q = url.searchParams, json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    calls.push(url);
    if (api.no.includes(url.pathname)) return json({ resultCode: 'FAILURE', errorMessage: 'insufficient scope' }, 403);
    // However many are asked for, never more than the server likes.
    const size = Math.min(Number(q.get('pageSize') ?? 1000), api.most), page = (all: Rec[]) => json(all.filter((r) => r.id > Number(q.get('after') ?? 0)).slice(0, size));
    const cursor = (all: Rec[]) => { const at = Number(q.get('cursor') ?? 0), results = all.slice(at, at + size); return json({ cursor: { name: String(at + results.length), offset: at, count: all.length }, results }); };
    const orgs = /organization in \(([\d,]+)\)/.exec(q.get('df') ?? '')?.[1]?.split(','), within = (r: Rec) => !orgs || orgs.includes(String(api.devices.find((d) => d.id === r.deviceId)?.organizationId));
    switch (url.pathname) {
      case '/ws/oauth/token': return json({ access_token: 'x', expires_in: 3600 });
      case '/v2/organizations': return page([{ id: 10, name: 'ExampleCo' }, { id: 20, name: 'Globex' }]);
      case '/v2/devices-detailed': return page(api.devices);
      case '/v2/locations': return page(api.places);
      case '/v2/roles': return json(api.roles);
      case '/v2/policies': return json(api.policies);
      case '/v2/users': return json(api.users);
      case '/v2/queries/antivirus-status': return cursor([]);
      case '/v2/queries/windows-services': return cursor(api.services.filter(within));
      case '/v2/queries/software': return cursor(api.software.filter(within));
      case '/v2/device-custom-fields': return json([]);
      case '/v2/contacts': return json(api.contacts);
      case '/v2/related-items': return json(api.related);
      case '/v2/document-templates': return json([{ id: 7, name: 'Firewall', fields: [{ fieldName: 'model', fieldLabel: 'Model', fieldType: 'TEXT' }] }]);
      case '/v2/organization/documents': return json(api.docs);
      case '/v2/knowledgebase/organization/articles': case '/v2/knowledgebase/global/articles': return json([]);
    }
    return json({ message: 'nope' }, 404);
  });
  t = await makeTestApp();
  id = (await call('POST', '/api/admin/integrations', { provider: 'ninjaone', name: 'Ninja', credentials: { clientId: `c-${Math.random()}`, clientSecret: 's' }, schedule: 'manual' })).body.id;
  await sync(); await map();
});
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });

/* ---------- devices ---------- */

it('names owner, role and policy by their ids, and takes them away when there are none any more', async () => {
  api.devices = [pc(1, { assignedOwnerUid: 'u-1', nodeRoleId: 31, rolePolicyId: 41 }), pc(2, { assignedOwnerUid: 'u-2', nodeRoleId: 31, rolePolicyId: 41, policyId: 42 })];
  api.roles = [{ id: 31, name: 'Laptop' }]; api.policies = [{ id: 41, name: 'Everybody' }, { id: 42, name: 'Special' }]; api.users = [{ id: 1, uid: 'u-1', firstName: 'Ann', lastName: 'Lee' }, { id: 2, uid: 'u-2', email: 'bo@example.com' }];
  await sync();
  expect(values('PC-1')).toMatchObject({ 'Assigned to': 'Ann Lee', 'NinjaOne role': 'Laptop', 'NinjaOne policy': 'Everybody' });
  expect(values('PC-2')).toMatchObject({ 'Assigned to': 'bo@example.com', 'NinjaOne policy': 'Special' });
  api.no = ['/v2/users', '/v2/policies'];
  expect((await sync()).note).toMatch(/policies unavailable .*device owners unavailable/); expect(values('PC-1')).toMatchObject({ 'Assigned to': 'Ann Lee', 'NinjaOne policy': 'Everybody' });
  api.no = []; api.devices[0] = pc(1, { nodeRoleId: 31 }); await sync();
  expect(values('PC-1')).toMatchObject({ 'Assigned to': '', 'NinjaOne role': 'Laptop', 'NinjaOne policy': '' });
});

it('does not ask who the users are when no device has an owner', async () => {
  await sync(); expect(asked('/v2/users')).toEqual([]);
});

it('reads virtual hosts and machines, which describe themselves in their own words', async () => {
  api.devices = [
    { id: 1, organizationId: 10, nodeClass: 'VMWARE_VM_HOST', deviceType: 'VMHost', displayName: 'ESX-1', vendor: 'Dell Inc.', model: 'PowerEdge R750', serviceTag: 'HOST123', cpuModel: 'Intel(R) Xeon(R) Gold', cpuPackages: 2, cpuCores: 48, cpuThreads: 96, memorySize: 511.6 * GB, releaseName: 'VMware ESXi', version: '8.0.2', buildNumber: '22380479', lastBootTime: 1798000000 },
    { id: 2, organizationId: 10, parentDeviceId: 1, nodeClass: 'VMWARE_VM_GUEST', deviceType: 'VMGuest', displayName: 'vm-web', guestOSFullName: 'Ubuntu Linux (64-bit)', cpuCores: 4, coresPerSocket: 2, memorySize: 5 * GB, toolStatus: 'toolsNotInstalled', toolsVersion: '12352', snapshotCount: 0, powerState: 'poweredOn' },
  ];
  await sync();
  expect(named('ESX-1')[0]!.layout).toBe('hyper-visor');
  expect(values('ESX-1')).toMatchObject({ Model: 'Dell Inc. PowerEdge R750', 'Service tag': 'HOST123', Processor: '2 × Intel(R) Xeon(R) Gold (48 cores, 96 threads in all)', Memory: '512 GB', 'Operating system': 'VMware ESXi', 'OS version': '8.0.2, build 22380479', 'Last boot': '2026-12-23' });
  expect(values('vm-web')).toMatchObject({ 'Host Server': 'ESX-1', 'Operating System': 'Ubuntu Linux (64-bit)', vCPUs: '4', 'Guest tools': 'Not installed, version 12352', Snapshots: '0' });
  expect(Object.entries(values('vm-web')).find(([k]) => /memory|ram/i.test(k))![1]).toBe('5 GB');
});

it('says that BitLocker is off only when it is', async () => {
  const volume = (driveLetter: string, bitLockerStatus?: Rec) => ({ driveLetter, capacity: 100 * GB, deviceType: 'Local Disk', bitLockerStatus });
  api.devices = [pc(1, { volumes: [volume('C:', { protectionStatus: 'PROTECTED', encryptionMethod: 'XTS_AES_256' }), volume('D:', { protectionStatus: 'UNPROTECTED', encryptionMethod: 'NONE' }), volume('E:', { protectionStatus: 'UNKNOWN' }), volume('F:', { protectionStatus: 'PENDING' }), volume('G:')] })];
  await sync();
  expect(values('PC-1').Disks).toBe('C:: 100 GB, BitLocker on (XTS-AES 256)\nD:: 100 GB, BitLocker off\nE:: 100 GB\nF:: 100 GB\nG:: 100 GB');
});

it('puts equipment written down by hand where its role says, else with the special devices', async () => {
  api.roles = [{ id: 1, name: 'Label printer' }, { id: 2, name: 'Tablet' }, { id: 3, name: 'UPS' }, { id: 4, name: 'Laptop' }];
  api.devices = [1, 2, 3, 4].map((n) => ({ id: n, organizationId: 10, nodeClass: n === 4 ? 'MANAGED_DEVICE' : 'UNMANAGED_DEVICE', deviceType: 'UnmanagedDevice', nodeRoleId: n, displayName: `Thing ${n}` }));
  await sync();
  expect([1, 2, 3, 4].map((n) => named(`Thing ${n}`)[0]!.layout)).toEqual(['printing', 'mobile-devices', 'special-role-devices', 'computer-assets']);
  expect(values('Thing 3')['Device type']).toBe('UPS'); expect(values('Thing 2')['MDM Enrolled'] ?? '').toBe('');
});

it('keeps the other facts of the device answer', async () => {
  api.devices = [pc(1, { system: { domain: 'example.local', domainRole: 'Member Workstation' }, references: { warranty: { startDate: 1735689600, endDate: 1893456000, manufacturerFulfillmentDate: 1735084800 } } }),
    { id: 3, organizationId: 10, nodeClass: 'APPLE_IOS', deviceType: 'MDMDevice', displayName: 'Phone', network: [{ imei: '356', meid: 'A100', iccId: '8901', eid: '8904', phoneNumber: '+15551234' }] }];
  await sync();
  expect(asked('/v2/devices-detailed').at(-1)!.searchParams.get('expand')).toBe('warranty');
  expect(values('PC-1')).toMatchObject({ 'Domain role': 'Member Workstation', Shipped: '2024-12-25', 'Warranty Start': '2025-01-01' });
  expect(values('Phone')).toMatchObject({ MEID: 'A100', 'SIM number (ICCID)': '8901', 'eSIM number (EID)': '8904' });
});

it('gives a date-and-time field its time', () => {
  expect(customValue({ name: 'a', type: 'DATE_TIME' }, 1767278700000)).toBe('2026-01-01 14:45 UTC');
  expect(customValue({ name: 'a', type: 'DATE' }, 1767278700000)).toBe('2026-01-01');
});

it('reads on when a page is shorter than what was asked for', async () => {
  api.most = 2; api.devices = [1, 2, 3, 4, 5].map((n) => pc(n)); api.places = [1, 2, 3].map((n) => ({ id: n, organizationId: 10, name: `Office ${n}` }));
  expect(await sync()).toMatchObject({ status: 'ok', fetched: 8, upserted: 8 });
  api.software = [1, 2, 3, 4, 5].map((n) => ({ deviceId: n, name: 'Zoom', version: '6' })); expect(await sync('software')).toMatchObject({ fetched: 5, upserted: 5 });
});

it('stops when a report has no further cursor', async () => {
  let n = 0; const got = await report({} as never, '/x', {}, (async () => (n++ ? { results: [] } : { results: [{ deviceId: 1 }] })) as never);
  expect([got.length, n]).toEqual([1, 1]);
});

it('lists the locations once for all the passwords of a run', async () => {
  api.places = [5, 6, 7].map((n) => ({ id: n, organizationId: 10, name: `Office ${n}` }));
  const p = (await call('POST', '/api/companies/exampleco/passwords', { name: 'Wi-Fi', password: 'x' })).body.id;
  for (const n of [5, 6, 7]) t.db.prepare("INSERT INTO password_fields (id, integration_id, password_id, entity, source_id, place, field, base, clash, problem, checked_at) VALUES (?, ?, ?, ?, '10', ?, 'wifi', '', 0, '', '')").run(`pf${n}`, id, p, `location:${n}`, `Office ${n}`);
  await set({ passwordFields: true }); calls = [];
  expect(await sync('passwords')).toMatchObject({ status: 'ok', fetched: 3, note: expect.stringContaining('3 refused') });
  expect(asked('/v2/locations')).toHaveLength(2); // the page with all of them, and the empty one after it
});

/* ---------- servers ---------- */

it('tells the roles of a server and the accounts of its services, and asks only for the servers of clients', async () => {
  api.devices = [srv(1), srv(2), srv(3, { organizationId: 20 }), srv(4)];
  api.services = [service(1, 'DNS', 'DNS Server'), service(1, 'NTDS', 'Active Directory Domain Services'), service(1, 'Dnscache', 'DNS Client', 'NT AUTHORITY\\NetworkService'), service(1, 'RemoteAccess', 'Routing and Remote Access', 'localSystem', 'DISABLED'),
    service(1, 'MSSQL$APP', 'SQL Server (APP)', 'EXAMPLE\\svc-sql'), service(1, 'SQLAgent$APP', 'SQL Server Agent (APP)', 'example\\SVC-SQL'), service(1, 'Sync', 'Sync', 'NT SERVICE\\Sync'), service(1, 'Old', 'Old job', 'EXAMPLE\\old', 'DISABLED'),
    service(2, 'W32Time', 'Windows Time', 'NT AUTHORITY\\LocalService'), service(3, 'DNS', 'DNS Server')];
  await sync();
  expect(asked('/v2/queries/windows-services').at(-1)!.searchParams.get('df')).toBe('class = WINDOWS_SERVER AND organization in (10)');
  expect(values('SRV-1')).toMatchObject({ 'Server roles': 'DNS server, Domain controller, SQL Server (APP)', 'Service accounts': 'EXAMPLE\\svc-sql: SQL Server (APP), SQL Server Agent (APP)' });
  expect(values('SRV-2')).toMatchObject({ 'Server roles': '', 'Service accounts': 'None' });
  expect(values('SRV-4')).toMatchObject({ 'Server roles': '', 'Service accounts': '' }); // it sent no list
  // A role that was taken off, a report that is refused.
  api.services = api.services.filter((s) => s.name !== 'NTDS'); await sync(); expect(values('SRV-1')['Server roles']).toBe('DNS server, SQL Server (APP)');
  api.services = [service(1, 'W32Time', 'Windows Time')]; await sync(); expect(values('SRV-1')).toMatchObject({ 'Server roles': '', 'Service accounts': 'None' });
  api.no = ['/v2/queries/windows-services']; api.services = []; expect((await sync()).note).toContain('server roles unavailable'); expect(values('SRV-1')['Service accounts']).toBe('None');
});

it('knows the accounts Windows brings itself', () => {
  const own = ['LocalSystem', '.\\LocalSystem', 'NT AUTHORITY\\SYSTEM', 'NT AUTHORITY\\Local Service', 'nt service\\MSSQLSERVER', 'NetworkService', ''], theirs = ['.\\backup', 'svc@example.com', 'EXAMPLE\\gmsa$', 'NTLAB\\svc'];
  expect(serverFacts([...own, ...theirs].map((u, n) => service(1, `s${n}`, `S${n}`, u))).get(1)!.accounts.map((l) => l.split(':')[0]).sort()).toEqual([...theirs].sort());
});

/* ---------- software ---------- */

it('asks for the software of the clients only, keeps two programs of one name apart, and leaves parts of Windows out', async () => {
  api.devices = [pc(1), pc(2, { organizationId: 20 })]; await sync();
  const app = (deviceId: number, more: Rec = {}) => ({ deviceId, name: 'Runtime', version: '1', publisher: 'Example', installDate: '2026-01-01', location: 'C:\\x', size: 1, timestamp: 1, isSystemComponent: false, ...more });
  api.software = [app(1, { productCode: '{A}' }), app(1, { productCode: '{B}' }), app(1, { name: 'Hidden', isSystemComponent: true }), app(2)];
  expect(await sync('software')).toMatchObject({ status: 'ok', fetched: 2, upserted: 2 });
  expect(asked('/v2/queries/software').every((u) => u.searchParams.get('df') === 'organization in (10)')).toBe(true);
  const kept = t.db.prepare('SELECT external_id AS id, data FROM integration_objects ORDER BY external_id').all() as { id: string; data: string }[];
  expect(kept.map((k) => k.id)).toEqual(['1:Runtime:1:{A}', '1:Runtime:1:{B}']); expect(JSON.parse(kept[0]!.data)).toEqual({ deviceId: 1, name: 'Runtime', version: '1', publisher: 'Example', installDate: '2026-01-01' });
});

