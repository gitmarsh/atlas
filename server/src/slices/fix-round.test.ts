/* Two people in the same record, imports with bad rows, and who may delete: each case failed before it was fixed. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { del, get, makeTestApp, post, put, type TestApp } from './test-helpers.js';

let t: TestApp;
type Row = Record<string, any>;
beforeEach(async () => { t = await makeTestApp(); });
afterEach(async () => { await t.close(); });
const count = async (table: string) => (await t.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as Row).n as number;
const f = (id: string, label: string, type = 'text') => ({ id, label, section: null, type, wide: false, expiry: false });
async function box() {
  const layoutId = (await post(t, '/api/admin/asset-layouts', { name: 'Boxes', fields: [f('model', 'Model'), f('serial', 'Serial'), f('key', 'Key', 'secret'), f('note', 'Note', 'rich'), f('host', 'Host', 'asset')] })).json().id as string;
  const id = (await post(t, '/api/companies/exampleco/assets', { layoutId, name: 'Box', fields: [{ fieldId: 'model', value: 'M1' }, { fieldId: 'serial', value: 'S1' }, { fieldId: 'key', value: 'k3y' }, { fieldId: 'note', value: '<p>One</p>' }] })).json().id as string;
  return { layoutId, id };
}
const values = (r: Row) => Object.fromEntries(r.fields.filter((x: Row) => x.l).map((x: Row) => [x.l, x.html ?? x.v]));

it('keeps the change of the other tab when two of them save different fields of an asset', async () => {
  const { id } = await box();
  expect((await put(t, `/api/assets/${id}`, { fields: [{ fieldId: 'model', value: 'M2', was: 'M1' }] })).statusCode).toBe(200);
  const r = await put(t, `/api/assets/${id}`, { fields: [{ fieldId: 'serial', value: 'S2', was: 'S1' }] });
  expect(values(r.json())).toMatchObject({ Model: 'M2', Serial: 'S2', Note: '<p>One</p>' });
  expect((await get(t, `/api/assets/${id}/fields/key/reveal`)).json().value).toBe('k3y');
});

it('keeps a value that was stored before fields had ids', async () => {
  const { id } = await box();
  await t.db.prepare("UPDATE asset_fields SET field_id = NULL WHERE asset_id = ? AND label = 'Model'").run(id);
  expect(values((await put(t, `/api/assets/${id}`, { fields: [{ fieldId: 'serial', value: 'S2' }] })).json())).toMatchObject({ Model: 'M1', Serial: 'S2' });
});

it('says so when somebody else changed the same field of an asset, and changes nothing', async () => {
  const { id } = await box();
  await put(t, `/api/assets/${id}`, { fields: [{ fieldId: 'model', value: 'M2', was: 'M1' }, { fieldId: 'note', value: '<p>Two</p>', was: '<p>One</p>' }] });
  const r = await put(t, `/api/assets/${id}`, { name: 'Mine', fields: [{ fieldId: 'model', value: 'M3', was: 'M1' }, { fieldId: 'serial', value: 'S3', was: 'S1' }, { fieldId: 'note', value: '<p>Three</p>', was: '<p>One</p>' }] });
  expect(r.statusCode).toBe(409);
  expect(Object.keys(r.json().error.details)).toEqual(['fields.model', 'fields.note']);
  expect(r.json().error.details['fields.model']).toContain('“M2”');
  const now = (await get(t, `/api/assets/${id}`)).json();
  expect(now.name).toBe('Box'); expect(values(now)).toMatchObject({ Model: 'M2', Serial: 'S1', Note: '<p>Two</p>' });
  // The same answer twice is no clash, and without `was` the later one stands.
  expect((await put(t, `/api/assets/${id}`, { fields: [{ fieldId: 'model', value: 'M2', was: 'M1' }] })).statusCode).toBe(200);
  expect((await put(t, `/api/assets/${id}`, { fields: [{ fieldId: 'model', value: 'M3' }] })).statusCode).toBe(200);
});

it('does not write over a long text that somebody else changed meanwhile', async () => {
  const c = 'exampleco';
  const p = (await post(t, '/api/companies/exampleco/processes', { name: 'Start', tasks: [{ name: 'A', subs: ['x'] }] })).json();

  await put(t, `/api/companies/${c}`, { notes: '<p>One</p>' });
  await put(t, `/api/companies/${c}`, { notes: '<p>Two</p>', seen: '<p>One</p>' });
  expect((await put(t, `/api/companies/${c}`, { notes: '<p>Three</p>', seen: '<p>One</p>' })).statusCode).toBe(409);
  expect((await get(t, `/api/companies/${c}`)).json().notes).toBe('<p>Two</p>');

  const two = [{ name: 'A', desc: '', subs: ['x', 'y'] }];
  expect((await put(t, `/api/processes/${p.id}`, { tasks: two, seen: p.tasks })).statusCode).toBe(200);
  expect((await put(t, `/api/processes/${p.id}`, { tasks: [{ name: 'B', desc: '', subs: [] }], seen: p.tasks })).statusCode).toBe(409);
  expect((await get(t, `/api/processes/${p.id}`)).json().tasks).toEqual(two);
});

it('imports every row or none, and names each bad one', async () => {
  const before = await count('passwords'), url = '/api/companies/exampleco/passwords/import';
  const bad = await post(t, url, { csv: 'name,username,url\nRouter,admin,https://10.0.0.1\nSwitch,admin,not a url\n,nobody,\nAP,admin,\n' });
  expect(bad.statusCode).toBe(400);
  expect(bad.json().error.details).toEqual({ 'row3.url': 'Enter a full URL starting with http:// or https://', 'row4.name': 'Name is required' });
  expect(await count('passwords')).toBe(before);
  expect((await post(t, url, { csv: 'name,username,url\nRouter,admin,https://10.0.0.1\nAP,admin,\n' })).json()).toEqual({ imported: 2 });
  expect(await count('passwords')).toBe(before + 2);
  expect((await post(t, url, { csv: 'name\nX\n' }, await t.addUser('none@x.io'))).statusCode).toBe(403);

  expect((await post(t, '/api/companies/import', { csv: 'name,id_number,city\nAcme,7,Austin\nBeta,8,\n' })).json()).toEqual({ imported: 2 });
  expect((await get(t, '/api/companies')).json().items.find((c: Row) => c.name === 'Acme')).toMatchObject({ type: 'Client', idNumber: '7', city: 'Austin' });
  expect((await post(t, '/api/companies/exampleco/articles/import', { csv: 'name,folder,content\nHow,Net,"a < b\n\nsecond"\n' })).json()).toEqual({ imported: 1 });
  expect((await t.db.prepare("SELECT html FROM articles WHERE name = 'How'").get() as Row).html).toBe('<p>a &#60; b</p><p>second</p>');
  expect((await post(t, '/api/companies/exampleco/articles/import', { csv: 'title\nHow\n' })).json().error.details.csv).toContain('"name" column');
});

it('names the row of an asset import that has no name, or whose linked asset does not exist', async () => {
  const { layoutId } = await box(), before = await count('assets');
  const r = await post(t, '/api/companies/exampleco/assets/import', { layoutId, csv: 'name,Model,Host\nA,M,Box\nB,M,Nope\n,M,\n' });
  expect(r.json().error.details).toEqual({ 'row4.name': 'Name is required' });
  const s = await post(t, '/api/companies/exampleco/assets/import', { layoutId, csv: 'name,Model,Host\nA,M,Box\nB,M,Nope\n' });
  expect(s.json().error.details).toEqual({ 'row3.Host': 'This client has no such asset' });
  expect(await count('assets')).toBe(before);
});

it('lets only administrators delete an asset, or a client with its assets, for good', async () => {
  const { id } = await box(), user = await t.addUser('user@x.io'), cid = (await post(t, '/api/companies', { name: 'Gone' })).json().id as string;
  const r = await t.as(user, { method: 'DELETE', url: `/api/assets/${id}` });
  expect(r.statusCode).toBe(403); expect(r.json().error.message).toContain('Archive');
  expect((await t.as(user, { method: 'DELETE', url: `/api/companies/${cid}` })).statusCode).toBe(403);
  expect((await post(t, '/api/records/archive', { items: [{ type: 'asset', id }], archived: true }, user)).statusCode).toBe(200);
  expect([(await del(t, `/api/assets/${id}`)).statusCode, (await del(t, `/api/companies/${cid}`)).statusCode]).toEqual([204, 204]);
});
