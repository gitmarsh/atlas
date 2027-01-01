/* Bringing another documentation system over, against a stand-in server with made-up data. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { importState, startImport, stopImport } from '../import/documentation.js';
import { fakeDocs, type FakeDocs } from '../test/fake-documentation.js';
import { decryptSecret } from './crypto.js';
import { makeTestApp, get, post, type TestApp } from './test-helpers.js';

let t: TestApp, h: FakeDocs, rests: number[];
beforeEach(async () => { t = await makeTestApp(); h = await fakeDocs(); rests = []; });
afterEach(async () => { h.close(); await t.close(); });
type Row = Record<string, any>;
const rows = async (sql: string, ...v: (string | number)[]) => await t.db.prepare(sql).all(...v) as Row[], row = async (sql: string, ...v: (string | number)[]) => (await rows(sql, ...v))[0]!;
const bring = async (more: object = {}) => { await startImport(t.db, { url: h.url, key: h.key, files: true, by: { id: (await row('SELECT id FROM users LIMIT 1')).id, name: 'Ada' }, ...more }, async (ms) => { rests.push(ms); }); return (await get(t, '/api/admin/import/documentation')).json().runs[0] as Row; };
const field = (asset: string, label: string) => row('SELECT * FROM asset_fields WHERE asset_id = ? AND label = ?', asset, label);

it('brings every kind of record over', async () => {
  const r = await bring();
  expect(r).toMatchObject({ status: 'ok', error: '' });
  expect(r.counts).toEqual({ Lists: 1, Layouts: 1, Clients: 3, Assets: 3, Passwords: 3, Articles: 2, Websites: 1, Processes: 2, 'Process templates': 1, 'VLAN zones': 1, VLANs: 1, Networks: 2, 'IP addresses': 1, Racks: 3, Relations: 1, 'Flag types': 1, Flags: 1, 'Label types': 1, Labels: 2, Files: 1, Photos: 2 });
  expect(r.notes.join('\n')).toMatch(/without a client in Atlas.*Orphan[\s\S]*not IPv4 ranges.*fd00/);
  expect(r.notes.join('\n')).toMatch(/does not say in which one.*Which one[\s\S]*at the back/);

  const kb = await row("SELECT * FROM companies WHERE name = 'Kestrel Bakery'");
  expect(kb).toMatchObject({ nickname: 'KB', city: 'Leeds', website: 'kestrel.example', created_at: '2023-04-05T06:07:08.000Z', parent_id: (await row("SELECT id FROM companies WHERE name = 'Kestrel Holding'")).id });
  expect((await row("SELECT archived FROM companies WHERE name = 'Closed Shop'")).archived).toBe(1);

  const [one, two] = (await rows("SELECT a.id FROM assets a JOIN asset_fields f ON f.asset_id = a.id AND f.label = 'Serial' WHERE a.name = 'Printer' AND a.company_id = ? ORDER BY f.value", kb.id)).map((x) => x.id as string) as [string, string];
  expect((await field(one, 'Office')).value).toBe('South');
  expect((await field(one, 'Warranty')).expiry_date).toBe('2030-02-03');
  expect((await field(one, 'Backup printer')).value).toBe(two);
  expect((await field(one, 'PIN')).value).not.toContain('9417');
  expect(decryptSecret((await field(one, 'PIN')).value)).toBe('9417-pin');
  expect((await field(one, 'Manual')).html).toMatch(/<img[^>]+src="\/api\/files\//);
  expect(await rows('SELECT 1 FROM asset_fields WHERE label = ?', 'Old')).toEqual([]);

  const pw = await rows('SELECT * FROM passwords WHERE company_id = ?', kb.id);
  expect(pw.map((p) => decryptSecret(p.secret)).sort()).toEqual(['hunter-1987', 'other-2024']);
  expect(pw.find((p) => p.asset_id)).toMatchObject({ asset_id: one, url: 'https://printer.example/login', folder: 'Printers', notes: 'Ask Kim' });
  expect(decryptSecret(pw.find((p) => p.otp)!.otp)).toBe('JBSWY3DPEHPK3PXP');
  expect(await rows("SELECT 1 FROM portal_records WHERE record_type = 'password'")).toHaveLength(1);

  const jam = await row("SELECT * FROM articles WHERE name = 'Clear a jam'");
  expect(jam).toMatchObject({ folder: 'How to / Printing', public: 0 });
  expect(jam.html).toMatch(/src="\/api\/files\//);
  expect(await row("SELECT * FROM articles WHERE name = 'House rules'")).toMatchObject({ company_id: null, archived: 1 });
  expect((await row('SELECT * FROM websites WHERE company_id = ?', kb.id)).monitor).toBe(0);
  expect(JSON.parse((await row("SELECT tasks FROM processes WHERE name = 'New starter'")).tasks)).toEqual([{ name: 'Accounts', desc: '', subs: ['Mailbox'] }, { name: 'Desk', desc: 'Ask Kim für a key', subs: ['Desk'] }]);

  const net = await row("SELECT n.*, p.cidr AS above FROM networks n JOIN networks p ON p.id = n.parent_id WHERE n.cidr = '10.20.1.0/24'");
  expect(net).toMatchObject({ above: '10.20.0.0/16', vlan: '20 Staff' });
  expect(await row('SELECT * FROM ip_addresses WHERE network_id = ?', net.id)).toMatchObject({ address: '10.20.1.9', status: 'Active', name: 'printer.local', asset_id: one });
  expect((await rows("SELECT unit, asset_id, label FROM rack_units WHERE rack_id = (SELECT id FROM racks WHERE name = 'Rack A') ORDER BY unit")).map((u) => [u.unit, u.asset_id, u.label])).toEqual([[3, one, null], [4, one, null], [6, null, 'Spare']]);
  for (const [table, name] of [['assets', 'Scrapped'], ['passwords', 'Retired'], ['processes', 'Old way']]) expect((await row(`SELECT archived_at FROM ${table} WHERE name = ?`, name!)).archived_at).toBeTruthy();
  expect(await rows('SELECT f.description, t.name, t.color, f.record_id FROM flags f JOIN flag_types t ON t.id = f.flag_type_id WHERE t.name = ?', 'Check first')).toEqual([{ description: 'Leaks toner', name: 'Check first', color: 'orange', record_id: one }]);
  expect(await rows("SELECT l.name, l.color, r.record_type FROM record_labels r JOIN labels l ON l.id = r.label_id ORDER BY 3")).toEqual([{ name: 'Leased', color: '#00aaff', record_type: 'asset' }, { name: 'Leased', color: '#00aaff', record_type: 'website' }]);
  expect(await rows("SELECT f.name, f.kind, f.record_type, p.name AS folder FROM files f LEFT JOIN photo_folders p ON p.id = f.folder_id WHERE f.name IN ('Counter.png', 'Back side.png') ORDER BY 1")).toEqual([{ name: 'Back side.png', kind: 'file', record_type: 'asset', folder: null }, { name: 'Counter.png', kind: 'photo', record_type: 'company', folder: 'Shop floor' }]);
  expect(h.asked).toContain('/api/v1/public_photos/61?download=true');
  const file = (await get(t, '/api/workspace')).json().files.find((f: Row) => f.name === 'invoice.txt');
  expect((await get(t, `/api/files/${file.id}`)).body).toBe('Invoice 77');
}, 20_000);

it('can run again without doubling or overwriting, and leaves deleted things deleted', async () => {
  await bring();
  await t.db.prepare("UPDATE articles SET html = '<p>Mine now</p>' WHERE name = 'Clear a jam'").run();
  await t.db.prepare("DELETE FROM websites WHERE name = 'https://kestrel.example'").run();
  h.data.asset_passwords!.push({ id: 303, company_id: 102, name: 'Late', username: 'x', password: 'late-one' });
  expect((await bring()).counts).toEqual({ Passwords: 1 });
  expect((await row("SELECT html FROM articles WHERE name = 'Clear a jam'")).html).toBe('<p>Mine now</p>');
}, 20_000);

it('uses what is already in Atlas under the same name', async () => {
  const mine = (await post(t, '/api/companies', { name: 'kestrel bakery', city: 'York' })).json();
  expect((await bring()).counts.Clients).toBe(2);
  expect((await row('SELECT city FROM companies WHERE id = ?', mine.id ?? mine.company?.id)).city).toBe('York');
}, 20_000);

it('asks one thing at a time, rests every time, and waits when the other side is busy', async () => {
  let busy = 2;
  h.before = (p) => (p.endsWith('/companies') && busy-- > 0 ? { status: 429, headers: { 'retry-after': '7' } } : undefined);
  expect((await bring()).status).toBe('ok');
  expect(h.most).toBe(1);
  expect(rests).toHaveLength(h.asked.length);
  expect(Math.min(...rests)).toBeGreaterThanOrEqual(250);
  expect(rests.filter((x) => x === 7000)).toHaveLength(2);
}, 20_000);

it('reads all pages, also when the server hands out fewer at once', async () => {
  h.data.companies = Array.from({ length: 120 }, (_, i) => ({ id: 1000 + i, name: `Client number ${i}` }));
  expect((await bring({ files: false })).counts.Clients).toBe(120);
  expect(h.asked.filter((p) => p.includes('uploads'))).toEqual([]);
}, 20_000);

it('stops when told to, and goes on later with the links between assets intact', async () => {
  // The first printer points at the second one, which is on the next page.
  const [first, second] = h.data.assets as [Row, Row];
  first.fields = first.fields.filter((f: Row) => f.label !== 'Manual'); // its picture would be the next thing asked for
  h.data.assets = [first, ...Array.from({ length: 49 }, (_, i) => ({ id: 2000 + i, company_id: 101, asset_layout_id: 1, name: `Spare ${i}`, fields: [] })), second];
  h.before = (p) => { if (p.endsWith('/assets')) stopImport(); return undefined; };
  const stopped = await bring();
  expect(stopped).toMatchObject({ status: 'stopped', counts: { Clients: 3, Assets: 50 } });
  expect(importState()).toEqual({ running: false });
  h.before = (p) => (p.endsWith('/assets') ? { status: 500 } : undefined);
  expect(await bring()).toMatchObject({ status: 'error', error: expect.stringContaining('again and again') });
  h.before = () => undefined;
  expect(await bring()).toMatchObject({ status: 'ok', counts: { Assets: 1, Passwords: 3 } });
  const [one, two] = (await rows("SELECT asset_id AS id FROM asset_fields WHERE label = 'Serial' AND value ILIKE 'SN-%' ORDER BY value")).map((x) => x.id as string) as [string, string];
  expect((await field(one, 'Backup printer')).value).toBe(two);
  expect(await rows("SELECT 1 FROM import_links WHERE kind = 'wanted'")).toEqual([]);
}, 20_000);

it('skips what this version does not have, and says so', async () => {
  delete h.data.vlan_zones; h.before = (p) => (p.endsWith('/relations') ? { status: 403 } : undefined);
  const r = await bring();
  expect(r.status).toBe('ok');
  expect(r.notes).toEqual(expect.arrayContaining(['VLAN zones: not available there', 'Relations: this API key may not read them']));
}, 20_000);

it('goes on without passwords when the key may not read them', async () => {
  h.before = (p) => (p.endsWith('/asset_passwords') ? { status: 401 } : undefined);
  const r = await bring();
  expect(r).toMatchObject({ status: 'ok', counts: { Articles: 2 } }); expect(r.counts.Passwords).toBeUndefined();
  expect(r.notes).toContain('Passwords: this API key may not read them');
}, 20_000);

it('fetches files from a cloud storage, without handing it the key', async () => {
  const real = globalThis.fetch, seen: RequestInit[] = [];
  vi.stubGlobal('fetch', async (u: string | URL, o?: RequestInit) => { if (String(u) !== 'https://bucket.example/i?sig=1') return real(u, o); seen.push(o!); return new Response('From the cloud'); });
  h.before = (p) => (p.includes('/uploads/') ? { status: 302, headers: { location: 'https://bucket.example/i?sig=1' } } : undefined);
  try { expect((await bring()).counts.Files).toBe(1); } finally { vi.unstubAllGlobals(); }
  expect(seen).toHaveLength(1); expect(JSON.stringify(seen[0])).not.toContain(h.key);
  const file = (await get(t, '/api/workspace')).json().files.find((f: Row) => f.name === 'invoice.txt');
  expect((await get(t, `/api/files/${file.id}`)).body).toBe('From the cloud');
}, 20_000);

it('checks the key first, never follows a redirect, and never stores the key', async () => {
  const check = (body: object) => post(t, '/api/admin/import/documentation/check', { url: h.url, key: h.key, ...body });
  expect((await check({})).json()).toEqual({ version: '2.39.4' });
  const bad = await check({ key: 'wrong-key-000' }); expect(bad.statusCode).toBe(400); expect(bad.body).toContain('does not accept this API key');
  expect((await check({ url: `${h.url}/api?x=1` })).statusCode).toBe(400);
  const other = await fakeDocs();
  h.before = () => ({ status: 302, headers: { location: `${other.url}/api/v1/companies` } });
  expect((await check({})).statusCode).toBe(400); expect(other.asked).toEqual([]); other.close();
  h.before = () => undefined;
  await bring();
  for (const { name } of await rows("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'")) expect(JSON.stringify(await rows(`SELECT * FROM "${name}"`), (_, v) => (v instanceof Uint8Array ? '' : v))).not.toContain(h.key);
}, 20_000);

it('starts from the admin screen, once at a time, for admins only', async () => {
  const body = { url: h.url, key: h.key, files: false };
  expect((await post(t, '/api/admin/import/documentation', body)).json()).toMatchObject({ running: true });
  expect((await post(t, '/api/admin/import/documentation', body)).statusCode).toBe(409);
  expect((await post(t, '/api/admin/import/documentation/stop', {})).statusCode).toBe(200);
  await expect.poll(() => importState().running, { timeout: 5000 }).toBe(false);
  expect((await get(t, '/api/admin/import/documentation')).json().runs[0].status).toBe('stopped');
  expect((await t.app.inject({ method: 'GET', url: '/api/admin/import/documentation' })).statusCode).toBe(401);
}, 20_000);
