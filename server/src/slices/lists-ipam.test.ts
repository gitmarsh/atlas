/* Lists and drop-down fields, secret and linked fields, labels, flags; parent networks, addresses, VLAN zones; rack details. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../db.js';
import { testDb } from '../test/database.js';
import { makeTestApp, del, get, post, put, type TestApp } from './test-helpers.js';

let t: TestApp;
beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.close(); });
const problem = (r: { json: () => any }) => { const e = r.json().error; return e.details ? Object.values(e.details)[0] : e.message; };
const ws = async (token = t.token) => (await t.as(token, { url: '/api/workspace' })).json();

describe('lists and field types', () => {
  it('gives every shipped list its items and the layouts their drop-downs back', async () => {
    const w = await ws();
    expect(w.lists.filter((l: { items: number }) => !l.items)).toEqual([]);
    const apps = w.layouts.find((l: { id: string }) => l.id === 'applications');
    expect(apps.cols.filter((c: string) => !apps.fields.some((f: { label: string }) => f.label === c))).toEqual([]);
    for (const l of w.layouts) for (const f of l.fields) if (f.type === 'list') expect(w.lists.map((x: { id: string }) => x.id)).toContain(f.listId);
    expect(w.layouts.flatMap((l: { fields: { listId?: string }[] }) => l.fields).filter((f: { listId?: string }) => f.listId).length).toBe(26);
  });

  it('upgrades layouts that were saved before the drop-downs came back', async () => {
    const db = await openDb((await testDb('tables')).url);
    const carrier = JSON.parse((await db.prepare("SELECT fields FROM asset_layouts WHERE id = 'hyper-visor'").get() as { fields: string }).fields).find((f: { label: string }) => f.label === 'Platform');
    expect(carrier).toMatchObject({ type: 'list', listId: 'list-20' });
    await db.close();
  });

  it('renames an item everywhere it was chosen, and protects lists in use', async () => {
    const field = 'fld_computer-assets_list-14';
    const a = (await post(t, '/api/companies/exampleco/assets', { layoutId: 'computer-assets', name: 'PC-9', fields: [{ fieldId: field, value: 'Dell' }] })).json();
    const list = (await get(t, '/api/admin/lists')).json().items.find((l: { id: string }) => l.id === 'list-14');
    const entries = list.entries.map((e: { id: string; name: string }) => (e.name === 'Dell' ? { ...e, name: 'Dell Technologies' } : e));
    expect((await put(t, '/api/admin/lists/list-14', { entries })).json().entries[0].name).toBe('Dell Technologies');
    expect((await get(t, `/api/assets/${a.id}`)).json().fields[0]).toMatchObject({ l: 'Brand', v: 'Dell Technologies' });
    expect(problem(await put(t, '/api/admin/lists/list-14', { entries: [{ name: 'HP' }, { name: 'hp' }] }))).toBe('“hp” is in the list twice');
    expect(problem(await del(t, '/api/admin/lists/list-14'))).toBe('The field “Brand” of Computer Assets uses “Computer Brands”');
    expect(problem(await post(t, '/api/admin/lists/bulk-delete', { ids: ['list-rack-role'] }))).toContain('Atlas itself uses');
  });

  it('keeps secret fields encrypted, out of lists, exports and search, and behind password access', async () => {
    const secret = { id: 'f_key', label: 'License Key', type: 'text' }, plain = { id: 'f_host', label: 'Runs on', type: 'asset' };
    const layout = (await post(t, '/api/admin/asset-layouts', { name: 'Keys', fields: [secret, plain, { id: 'f_mail', label: 'Contact', type: 'email' }] })).json();
    const make = (value: string) => post(t, '/api/companies/exampleco/assets', { layoutId: layout.id, name: 'Office', fields: [{ fieldId: 'f_key', value }, { fieldId: 'f_host', value: 'pc-9' }, { fieldId: 'f_mail', value: 'a@b.c' }] });
    const a = (await make('AAAA-BBBB')).json(), host = (await ws()).assets.find((x: { name: string }) => x.name === 'PC-9').id;
    expect(a.fields.slice(1)).toMatchObject([{ v: host, t: 'asset' }, { v: 'a@b.c', t: 'email' }]);
    const toSecret = await put(t, `/api/admin/asset-layouts/${layout.id}`, { ...layout, fields: [{ ...secret, type: 'secret' }, plain, layout.fields[2]] });
    expect(toSecret.statusCode).toBe(200);
    expect((await get(t, `/api/assets/${a.id}`)).json().fields[0]).toEqual({ l: 'License Key', v: '', full: 0, t: 'secret', f: 'f_key', has: true });
    const everywhere = JSON.stringify([await ws(), await t.db.prepare('SELECT value FROM asset_fields').all(), (await get(t, `/api/companies/exampleco/assets/${layout.id}/export.csv`)).body]);
    expect(everywhere).not.toContain('AAAA-BBBB');
    expect((await get(t, '/api/search?q=v1:&comprehensive=1')).json().asset).toEqual([]);
    const url = `/api/assets/${a.id}/fields/f_key/reveal`;
    expect((await get(t, url)).json().value).toBe('AAAA-BBBB');
    expect((await t.as(await t.addUser('no-access@ariat.local'), { url })).statusCode).toBe(403);
    // Saving without the secret keeps it, an empty value removes it, and the field cannot become readable again.
    await put(t, `/api/assets/${a.id}`, { fields: [{ fieldId: 'f_mail', value: 'x@y.z' }] });
    expect((await get(t, url)).json().value).toBe('AAAA-BBBB');
    expect(problem(await put(t, `/api/admin/asset-layouts/${layout.id}`, layout))).toContain('has to stay secret');
    await put(t, `/api/assets/${a.id}`, { fields: [{ fieldId: 'f_key', value: '' }] });
    expect((await get(t, url)).json().value).toBe('');
    expect(problem(await post(t, '/api/companies/exampleco/assets', { layoutId: layout.id, name: 'X', fields: [{ fieldId: 'f_host', value: 'nope' }] }))).toBe('This client has no such asset');
    expect(problem(await post(t, '/api/admin/asset-layouts', { name: 'Bad', fields: [{ id: 'x', label: 'Kind', type: 'list' }] }))).toBe('Choose a list for “Kind”');
  });
});

describe('labels and flags', () => {
  it('puts labels on records and takes them off with the label or the record', async () => {
    const label = async (name: string) => (await post(t, '/api/admin/labels', { name, color: '#AA3366' })).json().id as string;
    const vip = await label('VIP'), old = await label('Outdated');
    expect(problem(await post(t, '/api/admin/labels', { name: 'vip', color: '#000000' }))).toContain('already is a label');
    const user = await t.addUser('user@ariat.local');
    expect((await t.as(user, { method: 'POST', url: '/api/admin/labels', payload: { name: 'X', color: '#000000' } })).statusCode).toBe(403);
    expect((await t.as(user, { method: 'PUT', url: '/api/records/company/exampleco/labels', payload: { labelIds: [vip, old] } })).statusCode).toBe(200);
    const pw = (await ws()).passwords[0].id;
    await put(t, `/api/records/password/${pw}/labels`, { labelIds: [vip] });
    expect((await ws(user)).recordLabels.map((r: { type: string }) => r.type)).toEqual(['company', 'company']); // no word about the password
    await del(t, `/api/admin/labels/${old}`);
    await del(t, `/api/passwords/${pw}`);
    expect((await ws()).recordLabels).toEqual([{ label: vip, type: 'company', id: 'exampleco' }]);
  });
  it('edits a flag', async () => {
    const types = (await get(t, '/api/admin/flag-types')).json().items;
    const f = (await post(t, '/api/flags', { type: 'company', recordId: 'exampleco', flagTypeId: types[0].id })).json();
    expect((await put(t, `/api/flags/${f.id}`, { flagTypeId: types[1].id, description: 'Look again' })).json()).toMatchObject({ flagTypeId: types[1].id, description: 'Look again' });
    expect((await put(t, `/api/flags/${f.id}`, { flagTypeId: 'nope' })).statusCode).toBe(400);
  });
});

describe('IPAM', () => {
  const net = async (cidr: string, more: object = {}) => (await post(t, '/api/companies/exampleco/networks', { cidr, name: cidr, ...more })).json();

  it('nests networks and files each address in the innermost one', async () => {
    const site = await net('10.20.0.0/16', { status: 'Active', role: 'LAN' }), lan = await net('10.20.1.0/24', { parentId: site.id });
    expect([site.role, lan.parent]).toEqual(['LAN', site.id]);
    expect(problem(await post(t, '/api/companies/exampleco/networks', { cidr: '10.30.0.0/24', name: 'x', parentId: site.id }))).toContain('inside the parent network');
    expect(problem(await put(t, `/api/networks/${site.id}`, { parentId: lan.id }))).toContain('inside the parent network');
    const asset = (await ws()).assets[0].id;
    const ip = await post(t, `/api/networks/${site.id}/addresses`, { address: '10.20.1.1', name: 'gateway', status: 'Active', assetId: asset });
    expect(ip.json()).toMatchObject({ network: lan.id, address: '10.20.1.1', asset });
    expect(problem(await post(t, `/api/networks/${lan.id}/addresses`, { address: '10.20.1.1' }))).toContain('already listed');
    expect(problem(await post(t, `/api/networks/${lan.id}/addresses`, { address: '10.20.2.1' }))).toBe('10.20.2.1 is not in 10.20.1.0/24');
    expect((await get(t, `/api/networks/${lan.id}`)).json()).toMatchObject({ assigned: 1, firstFree: '10.20.1.2' });
    expect((await get(t, `/api/networks/${site.id}`)).json()).toMatchObject({ assigned: 256, firstFree: '10.20.0.1', subnets: 1 });
    expect((await put(t, `/api/addresses/${ip.json().id}`, { address: '10.20.1.9' })).json()).toMatchObject({ address: '10.20.1.9', name: 'gateway' });
    expect(problem(await put(t, `/api/networks/${lan.id}`, { cidr: '10.20.1.0/29' }))).toContain('10.20.1.9 lies outside');
    await del(t, `/api/networks/${site.id}`);
    expect(await t.db.prepare('SELECT COUNT(*) n FROM ip_addresses').get()).toEqual({ n: 0 });
  });

  it('keeps VLANs inside their zone, and zones apart', async () => {
    const zones = '/api/companies/exampleco/vlan-zones', zone = (await post(t, zones, { name: 'Offices', first: 100, last: 199 })).json();
    expect(problem(await post(t, zones, { name: 'Clash', first: 150, last: 300 }))).toBe('This overlaps Offices (100 to 199)');
    expect(problem(await post(t, zones, { name: 'Odd', first: 30, last: 20 }))).toContain('before the first');
    const vlans = '/api/companies/exampleco/vlans';
    expect(problem(await post(t, vlans, { name: 'Out', tag: 20, zoneId: zone.id }))).toBe('Offices covers VLAN IDs 100 to 199');
    const v = (await post(t, vlans, { name: 'Voice', tag: 120, zoneId: zone.id })).json();
    expect(problem(await put(t, `/api/vlan-zones/${zone.id}`, { first: 130 }))).toContain('VLAN 120');
    await del(t, `/api/vlan-zones/${zone.id}`);
    expect((await get(t, `/api/vlans/${v.id}`)).json().zone).toBeNull();
  });
});

it('describes racks and adds up their power', async () => {
  const r = (await post(t, '/api/companies/exampleco/racks', { name: 'R2', height: 10, role: 'Server Room', serial: 'S1', assetTag: 'T1', width: 23, maxWatts: 1000, descending: true })).json();
  expect(r).toMatchObject({ role: 'Server Room', width: 23, descending: true, power: 0 });
  const used = (await put(t, `/api/racks/${r.id}/units`, { units: { 1: { label: 'UPS', watts: 150 }, 2: { label: 'Core switch', watts: 100 } } })).json();
  expect(used).toMatchObject({ draw: 250, power: 25, units: { 1: { label: 'UPS', watts: 150 } } });
  expect((await ws()).racks.find((x: { id: string }) => x.id === r.id)).toMatchObject({ draw: '250 W', power: '25%', descending: true, units: { 2: { r: 'Core switch', w: 100 } } });
  expect(problem(await put(t, `/api/racks/${r.id}`, { width: 17 }))).toContain('Choose 10');
});
