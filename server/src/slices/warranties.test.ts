/* Warranties set by hand. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { makeTestApp, post, get, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp, ids: string[];
const C = 'exampleco';
beforeEach(async () => {
  t = await makeTestApp(); ids = [];
  for (const [layoutId, name] of [['computer-assets', 'W-1'], ['computer-assets', 'W-2'], ['switches', 'W-3']] as const) ids.push((await post(t, `/api/companies/${C}/assets`, { layoutId, name, fields: [] })).json().id);
});
afterEach(async () => await t.close());
const set = async (o: object, token?: string) => { const r = await post(t, '/api/warranties', { ids, end: '2028-05-31', ...o }, token); return { status: r.statusCode, body: r.json() as Rec }; };
const cells = async (id: string) => Object.fromEntries(((await get(t, `/api/assets/${id}`)).json().fields as Rec[]).filter((f) => f.l).map((f) => [f.l, f.v]));
const layout = async (id: string) => ((await get(t, '/api/asset-layouts')).json().items as Rec[]).find((l) => l.id === id)!;

it('sets several at once, and gives a kind of asset the field it lacks once', async () => {
  const before = (await layout('computer-assets')).fields.length;
  expect((await set({ start: '2025-06-01' })).body).toEqual({ changed: 3 }); await set({ ids: [ids[0]], end: '2029-01-01' });
  expect([(await cells(ids[0]!))['Warranty End'], (await cells(ids[1]!))['Warranty End'], (await cells(ids[2]!))['Warranty Start']]).toEqual(['2029-01-01', '2028-05-31', '2025-06-01']);
  const l = await layout('computer-assets'); expect(l.fields.length).toBe(before + 2); expect(l.fields.filter((f: Rec) => /^Warranty/.test(f.label)).map((f: Rec) => [f.section, f.type, f.expiry])).toEqual(expect.arrayContaining([['Warranty', 'date', true], ['Warranty', 'date', false]]));
  expect((await get(t, '/api/expirations')).json().items).toContainEqual(expect.objectContaining({ asset: ids[0], type: 'Warranty End', date: '2029-01-01' }));
  await set({ ids: [ids[0]], end: '' }); expect((await cells(ids[0]!))['Warranty End']).toBe(''); expect((await get(t, '/api/expirations')).json().items.some((e: Rec) => e.asset === ids[0])).toBe(false);
});

it('keeps every other field, formatted text and secrets included', async () => {
  const l = await layout('computer-assets'); await t.db.prepare('UPDATE asset_layouts SET fields = ? WHERE id = ?').run(JSON.stringify([...l.fields, { id: 'sec', label: 'BIOS password', section: null, type: 'secret', wide: false, expiry: false }, { id: 'txt', label: 'Story', section: null, type: 'rich', wide: true, expiry: false }]), 'computer-assets');
  const id = (await post(t, `/api/companies/${C}/assets`, { layoutId: 'computer-assets', name: 'W-4', fields: [{ fieldId: 'sec', value: 'b10s' }, { fieldId: 'txt', value: '<p>a <b>b</b></p>' }] })).json().id as string;
  await set({ ids: [id] }); const a = (await get(t, `/api/assets/${id}`)).json() as Rec;
  expect((await get(t, `/api/assets/${id}/fields/sec/reveal`)).json().value).toBe('b10s'); expect(a.fields.find((f: Rec) => f.l === 'Story').html).toBe('<p>a <b>b</b></p>');
});

it('refuses what makes no sense, and leaves new fields to administrators', async () => {
  for (const o of [{ end: '2028-02-30' }, { end: 'soon' }, { start: '2029-01-01' }, { ids: [] }]) expect((await set(o)).status, JSON.stringify(o)).toBe(400);
  expect((await set({ ids: ['nope'] })).status).toBe(404);
  const tech = await t.addUser('tech@example.com'); expect((await set({}, tech)).status).toBe(403); expect((await cells(ids[0]!))['Warranty End']).toBeUndefined();
  await set({}); expect((await set({ end: '2030-01-01' }, tech)).status).toBe(200);
});

/** The fields of a layout for this test, added to those it has. */
const more = async (fields: Rec[], id = 'computer-assets') => { const l = await layout(id); expect((await t.asAdmin({ method: 'PUT', url: `/api/admin/asset-layouts/${id}`, payload: { ...l, fields: [...l.fields, ...fields.map((f) => ({ section: null, wide: false, expiry: false, ...f }))] } })).statusCode).toBe(200); };
const make = async (fields: Rec[], name = 'W-5') => (await post(t, `/api/companies/${C}/assets`, { layoutId: 'computer-assets', name, fields })).json().id as string;
const expires = async (id: string) => ((await get(t, '/api/expirations')).json().items as Rec[]).filter((e) => e.asset === id).map((e) => e.date);

it('writes only into a date, never into something else that sounds like it', async () => {
  await more([{ id: 'pin', label: 'Warranty End PIN', type: 'secret' }, { id: 'yes', label: 'Warranty expired', type: 'checkbox' }, { id: 'who', label: 'Warranty from', type: 'text' }, { id: 'sec', label: 'Warranty End', type: 'secret' }]);
  const id = await make([{ fieldId: 'pin', value: '4711' }, { fieldId: 'yes', value: 'Yes' }, { fieldId: 'who', value: 'Dell' }, { fieldId: 'sec', value: 'k3y' }]);
  expect((await set({ ids: [id], start: '2026-01-01' })).status).toBe(200);
  const reveal = async (f: string) => (await get(t, `/api/assets/${id}/fields/${f}/reveal`)).json().value;
  expect([await reveal('pin'), await reveal('sec')]).toEqual(['4711', 'k3y']); expect(await cells(id)).toMatchObject({ 'Warranty expired': 'Yes', 'Warranty from': 'Dell', 'Warranty Start': '2026-01-01', 'Warranty End Date': '2028-05-31' }); expect(await expires(id)).toEqual(['2028-05-31']);
});

it('uses the field that is there, and makes its dates count as expirations', async () => {
  await more([{ id: 'until', label: 'Warranty Expiration Date', type: 'date' }]); const id = await make([{ fieldId: 'until', value: '2027-01-01' }]), other = await make([{ fieldId: 'until', value: '2027-02-02' }], 'W-6'); expect(await expires(id)).toEqual([]);
  const tech = await t.addUser('tech@example.com'); expect((await set({ ids: [id], start: '2024-01-01' }, tech)).status).toBe(200); // what an administrator set up once is completed for everybody
  expect([await cells(id), await expires(id), await expires(other)]).toMatchObject([{ 'Warranty Expiration Date': '2028-05-31', 'Warranty Start': '2024-01-01' }, ['2028-05-31'], ['2027-02-02']]); expect((await cells(id))['Warranty End']).toBeUndefined();
});

it('compares the end with the beginning that is there', async () => {
  await set({ ids: [ids[0]], start: '2026-01-01' }); const r = await set({ ids: [ids[1], ids[0]], end: '2025-01-01' });
  expect([r.status, JSON.stringify(r.body)]).toEqual([400, expect.stringContaining('W-1')]); expect([(await cells(ids[0]!))['Warranty End'], (await cells(ids[1]!))['Warranty End']]).toEqual(['2028-05-31', '']);
  expect((await set({ ids: [ids[0]], end: '' })).status).toBe(200);
});

it('leaves a read-only copy of a provider alone, like the form of the asset does', async () => {
  await more([{ id: 'end', label: 'Warranty End', type: 'date', expiry: true }]); const id = await make([{ fieldId: 'end', value: '2027-01-01' }]);
  const i = (await post(t, '/api/admin/integrations', { provider: 'ninjaone', name: 'Ninja', credentials: { clientId: 'c', clientSecret: 's' }, schedule: 'manual', config: { docs: 'in' } })).json().id as string;
  await t.db.prepare("INSERT INTO doc_layouts (integration_id, template_id, layout_id, fields) VALUES (?, '7', 'computer-assets', ?)").run(i, JSON.stringify({ 'f:ends': 'end' }));
  await t.db.prepare("INSERT INTO doc_links (integration_id, kind, external_id, source_id, company_id, record_type, record_id, checked_at, template_id) VALUES (?, 'document', '50', '10', ?, 'asset', ?, '2026-01-01', '7')").run(i, C, id);
  const r = await set({ ids: [ids[1], id] }); expect([r.status, JSON.stringify(r.body)]).toEqual([409, expect.stringContaining('W-5')]); expect((await cells(id))['Warranty End']).toBe('2027-01-01');
});
