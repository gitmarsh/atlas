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
afterEach(() => t.close());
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
  const l = await layout('computer-assets'); t.db.prepare('UPDATE asset_layouts SET fields = ? WHERE id = ?').run(JSON.stringify([...l.fields, { id: 'sec', label: 'BIOS password', section: null, type: 'secret', wide: false, expiry: false }, { id: 'txt', label: 'Story', section: null, type: 'rich', wide: true, expiry: false }]), 'computer-assets');
  const id = (await post(t, `/api/companies/${C}/assets`, { layoutId: 'computer-assets', name: 'W-4', fields: [{ fieldId: 'sec', value: 'b10s' }, { fieldId: 'txt', value: '<p>a <b>b</b></p>' }] })).json().id as string;
  await set({ ids: [id] }); const a = (await get(t, `/api/assets/${id}`)).json() as Rec;
  expect((await get(t, `/api/assets/${id}/fields/sec/reveal`)).json().value).toBe('b10s'); expect(a.fields.find((f: Rec) => f.l === 'Story').html).toBe('<p>a <b>b</b></p>');
});

it('refuses what makes no sense, and leaves new fields to administrators', async () => {
  for (const o of [{ end: '2028-02-30' }, { end: 'soon' }, { start: '2029-01-01' }, { ids: [] }]) expect((await set(o)).status, JSON.stringify(o)).toBe(400);
  expect((await set({ ids: ['nope'] })).status).toBe(404);
  const tech = t.addUser('tech@example.com'); expect((await set({}, tech)).status).toBe(403); expect((await cells(ids[0]!))['Warranty End']).toBeUndefined();
  await set({}); expect((await set({ end: '2030-01-01' }, tech)).status).toBe(200);
});
