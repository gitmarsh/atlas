/* What a review of the whole code found: each case failed before it was fixed. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { newToken, tokenUser } from '../identity/tokens.js';
import { migrate } from '../db.js';
import { startImport } from '../import/documentation.js';
import { mapSeq } from '../lib/seq.js';
import { fakeDocs } from '../test/fake-documentation.js';
import { decryptSecret } from './crypto.js';
import { checkSomePasswords } from './pwned.js';
import { get, makeTestApp, post, put, type TestApp } from './test-helpers.js';
import { testDb } from '../test/database.js';

let t: TestApp;
type Row = Record<string, any>;
beforeEach(async () => { t = await makeTestApp(); });
afterEach(async () => { await t.close(); vi.unstubAllGlobals(); });
const row = async (sql: string, ...v: (string | number)[]) => await t.db.prepare(sql).get(...v) as Row;
const client = async (name: string) => (await post(t, '/api/companies', { name })).json().id as string;
/** A technician who may see the passwords of these clients and no others. */
async function tech(...clientIds: string[]) {
  const token = await t.addUser('tech@x.io'), id = (await row("SELECT id FROM users WHERE email = 'tech@x.io'")).id as string;
  await post(t, '/api/admin/groups', { name: 'Some', type: 'allow', allClients: false, clientIds, memberIds: [id] });
  return { token, id };
}
async function secretLayout(): Promise<string> {
  const l = await row('SELECT id, fields FROM asset_layouts LIMIT 1'), fields = [...JSON.parse(l.fields), { id: 'pin', label: 'Door PIN', section: null, type: 'secret', wide: false, expiry: false }];
  await t.db.prepare('UPDATE asset_layouts SET fields = ? WHERE id = ?').run(JSON.stringify(fields), l.id);
  return l.id;
}

it('does not let somebody read a secret field by moving the asset to a client they may see', async () => {
  const from = await client('Closed'), to = await client('Open'), { token } = await tech(to), layoutId = await secretLayout();
  const a = (await post(t, `/api/companies/${from}/assets`, { layoutId, name: 'Door', fields: [{ fieldId: 'pin', value: '8842-pin' }] })).json();
  expect((await post(t, `/api/records/asset/${a.id}/move`, { companyId: to }, token)).statusCode).toBe(403);
  expect((await t.as(token, { method: 'PUT', url: `/api/assets/${a.id}`, payload: { fields: [{ fieldId: 'pin', value: 'mine now' }] } })).statusCode).toBe(403);
  expect((await post(t, `/api/companies/${from}/assets`, { layoutId, name: 'Other', fields: [{ fieldId: 'pin', value: 'x' }] }, token)).statusCode).toBe(403);
  // What has nothing to do with the secret still works, and the secret survives it.
  expect((await t.as(token, { method: 'PUT', url: `/api/assets/${a.id}`, payload: { name: 'Front door', fields: [] } })).statusCode).toBe(200);
  expect((await get(t, `/api/assets/${a.id}/fields/pin/reveal`)).json().value).toBe('8842-pin');
  const plain = (await post(t, `/api/companies/${from}/assets`, { layoutId, name: 'Chair' }, token)).json();
  expect((await post(t, `/api/records/asset/${plain.id}/move`, { companyId: to }, token)).statusCode).toBe(200);
});

it('ends every sharing when a record goes to another client', async () => {
  const from = await client('A'), to = await client('B'), layoutId = (await row('SELECT id FROM asset_layouts LIMIT 1')).id;
  const p = (await post(t, `/api/companies/${from}/passwords`, { name: 'Shared', password: 'x-1' })).json().id, a = (await post(t, `/api/companies/${from}/assets`, { layoutId, name: 'S' })).json().id;
  for (const [type, id] of [['password', p], ['asset', a]]) await t.db.prepare('INSERT INTO portal_records (record_type, record_id) VALUES (?, ?)').run(type!, id);
  expect((await post(t, `/api/passwords/${p}/links`, { kind: 'share', fields: ['password'], hours: 24, once: false, message: '' })).statusCode).toBe(201);
  const k = (await post(t, `/api/companies/${from}/articles`, { name: 'K', html: '<p>x</p>', public: true })).json().id;
  for (const [type, id] of [['password', p], ['asset', a], ['article', k]]) expect((await post(t, `/api/records/${type}/${id}/move`, { companyId: to })).statusCode).toBe(200);
  expect((await row('SELECT (SELECT COUNT(*) FROM portal_records) + (SELECT COUNT(*) FROM password_shares) AS n')).n).toBe(0);
  expect(await row('SELECT "public" AS p, share_token AS s FROM articles WHERE id = ?', k)).toEqual({ p: 0, s: null });
});

it('makes old invitation and reset links useless once the address or the password changed', async () => {
  const { id } = await tech();
  for (const change of [() => put(t, `/api/admin/users/${id}`, { email: 'right@x.io' }), () => put(t, `/api/admin/users/${id}`, { password: 'a-long-new-one' }), () => post(t, `/api/admin/users/${id}/password`, { password: 'another-long-one' })]) {
    const link = await newToken(t.db, id, 'invite');
    expect(await tokenUser(t.db, link)).toBeTruthy();
    expect((await change()).statusCode).toBe(200);
    expect(await tokenUser(t.db, link)).toBeUndefined();
  }
  const link = await newToken(t.db, id, 'reset');
  await put(t, `/api/admin/users/${id}`, { name: 'Same person' });
  expect(await tokenUser(t.db, link)).toBeTruthy();
});

it('takes only assets of the same client for a password, and says nothing about others', async () => {
  const other = await client('B'), foreign = await row("SELECT id, name FROM assets WHERE company_id = 'exampleco' LIMIT 1");
  const made = await post(t, `/api/companies/${other}/passwords`, { name: 'X', password: 'y', assetId: foreign.id });
  expect(made.statusCode).toBe(404); expect(made.body).not.toContain(foreign.name);
  const p = (await post(t, `/api/companies/${other}/passwords`, { name: 'X', password: 'y' })).json();
  expect((await put(t, `/api/passwords/${p.id}`, { assetId: foreign.id })).statusCode).toBe(404);
});

it('changes a login shared by several clients only for people who may see all of them', async () => {
  const a = await client('A'), b = await client('B'), { token } = await tech(a), now = '2026-01-01';
  await t.db.prepare("INSERT INTO integrations (id, name, provider, config, created_at) VALUES ('bw', 'Vault', 'bitwarden', ?, ?)").run(JSON.stringify({ push: true }), now);
  const ids: string[] = [];
  for (const c of [a, b]) { const id = (await post(t, `/api/companies/${c}/passwords`, { name: 'Same', password: 's-1' })).json().id; ids.push(id); await t.db.prepare("INSERT INTO password_links (password_id, integration_id, item_id, revision) VALUES (?, 'bw', 'item-1', 'r1')").run(id); }
  for (const r of [await t.as(token, { method: 'PUT', url: `/api/passwords/${ids[0]}`, payload: { password: 'new' } }), await t.as(token, { method: 'DELETE', url: `/api/passwords/${ids[0]}` })]) { expect(r.statusCode).toBe(403); expect(r.json().error.code).toBe('shared_login'); }
  expect((await row('SELECT COUNT(*) AS n FROM passwords WHERE id IN (?, ?)', ids[0]!, ids[1]!)).n).toBe(2);
  expect((await get(t, `/api/passwords/${ids[0]}`)).json().synced.clients).toBe(2);
});

it('keeps confidential values confidential, and every character of a password', async () => {
  const h = await fakeDocs(), by = { id: (await row('SELECT id FROM users LIMIT 1')).id, name: 'Ada' };
  await t.db.prepare(`INSERT INTO asset_layouts (id, name, icon, "desc", position, list_columns, fields, created_at, updated_at) VALUES ('fleet', 'Printer Fleet', 'circle', '', 99, '[]', ?, 'x', 'x')`).run(JSON.stringify([{ id: 'plain-pin', label: 'PIN', section: null, type: 'text', wide: false, expiry: false }]));
  const old = (await post(t, '/api/companies/exampleco/assets', { layoutId: 'fleet', name: 'Old printer', fields: [{ fieldId: 'plain-pin', value: 'typed-before' }] })).json().id;
  h.data.asset_passwords![0]!.password = '  spaces matter ';
  await startImport(t.db, { url: h.url, key: h.key, files: false, by }, async () => undefined); h.close();
  const pins = await t.db.prepare("SELECT asset_id, value FROM asset_fields WHERE field_id = 'plain-pin' AND value <> ''").all() as Row[];
  expect(pins.map((p) => [p.value.startsWith('v1:'), decryptSecret(p.value)]).sort()).toEqual([[true, '9417-pin'], [true, 'typed-before']]);
  expect(pins.some((p) => p.asset_id === old)).toBe(true);
  expect(decryptSecret((await row("SELECT secret FROM passwords WHERE folder = 'Printers'")).secret)).toBe('  spaces matter ');
  expect((await get(t, '/api/admin/import/documentation')).json().runs[0].notes).toContain('“PIN” in Printer Fleet is a secret field now, because it is confidential in the other system');
});

it('imports vault entries that differ only in their notes or folder, and long notes whole', async () => {
  const same = { name: 'n', username: 'u', password: 'p' }, long = 'x'.repeat(9000);
  expect((await post(t, '/api/vault/import', { items: [{ ...same, notes: 'one' }, { ...same, notes: long }, { ...same, folder: 'F' }] })).json()).toEqual({ added: 3, same: 0 });
  const out = (await post(t, '/api/vault/export', {})).json();
  expect(out.items.some((i: Row) => i.notes === long)).toBe(true);
  expect((await post(t, '/api/vault/import', out)).json()).toEqual({ added: 0, same: 3 });
});

it('leaves archived passwords out of the leaked-password check', async () => {
  const id = (await post(t, '/api/companies/exampleco/passwords', { name: 'Old', password: 'made-up-9' })).json().id, asked: string[] = [];
  await put(t, '/api/admin/settings/security', { pwnedCheck: true });
  await post(t, '/api/records/archive', { items: [{ type: 'password', id }], archived: true });
  vi.stubGlobal('fetch', async (u: string) => { asked.push(String(u)); return new Response(''); });
  await checkSomePasswords(t.db); expect(asked).toEqual([]);
  await post(t, '/api/records/archive', { items: [{ type: 'password', id }], archived: false });
  await checkSomePasswords(t.db); expect(asked).toHaveLength(1);
});

it('starts a new installation without a known password, and lets only somebody with the code in', async () => {
  const app = await buildApp({ database: (await testDb('base')).url, seed: 'base', serveStatic: false }), send = (payload: object) => app.inject({ method: 'POST', url: '/api/auth/setup', payload });
  const count = async (table: string) => (await app.ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  expect(await mapSeq(['users', 'companies', 'assets', 'passwords', 'integrations'], count)).toEqual([0, 0, 0, 0, 0]);
  expect(await count('asset_layouts')).toBeGreaterThan(30); expect(await count('list_items')).toBeGreaterThan(30);
  expect((await app.inject('/api/meta')).json().setup).toBe(true);
  expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'admin@ariat.local', password: 'atlas-dev' } })).statusCode).toBe(401);
  const me = { name: 'Ada', email: 'ada@x.io', password: 'long-enough-1' };
  expect((await send({ ...me, code: 'AAAA-AAAA-AAAA' })).statusCode).toBe(400);
  const ok = await send({ ...me, code: app.ctx.setupCode!.toLowerCase() });
  expect(ok.statusCode).toBe(201); expect(ok.json().user.role).toBe('admin'); expect(ok.cookies[0]!.name).toBe('atlas_session');
  expect((await send({ ...me, email: 'eve@x.io', code: 'AAAA-AAAA-AAAA' })).statusCode).toBe(409);
  expect((await app.inject('/api/meta')).json().setup).toBe(false);
  await app.close();
});

it('starts the way package.json says, but not without a key', async () => {
  const own = await testDb('nothing'), dir = mkdtempSync(join(tmpdir(), 'atlas-start-')), run = (env: Record<string, string>) => new Promise<string>((done) => {
    const { ATLAS_SECRET: _, ATLAS_DEMO: __, ...clean } = process.env, p = spawn('npm', ['start', '--silent'], { env: { ...clean, ATLAS_DATABASE_URL: own.url, ATLAS_DATA_DIR: dir, PORT: '0', ...env }, detached: true });
    let out = ''; const seen = (b: Buffer) => { out += String(b); if (/create the first administrator/.test(out)) process.kill(-p.pid!); };
    p.stdout.on('data', seen); p.stderr.on('data', seen); p.on('exit', () => done(out));
  });
  expect(await run({})).toContain('ATLAS_SECRET is not set');
  expect(await run({ ATLAS_SECRET: 'made-up-for-this-test' })).toMatch(/listening on http:\/\/127\.0\.0\.1[\s\S]*with this code:\s+[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/);
  rmSync(dir, { recursive: true, force: true });
}, 30_000);

it('sends pages and scripts compressed to those who can read it', async () => {
  const app = await buildApp({ database: (await testDb('sample')).url }), ask = (gzip: boolean) => app.inject({ url: '/assets/app-core.js', headers: gzip ? { 'accept-encoding': 'gzip, br' } : {} });
  const small = await ask(true), whole = await ask(false);
  expect(small.headers['content-encoding']).toBe('gzip'); expect(whole.headers['content-encoding']).toBeUndefined();
  expect(gunzipSync(small.rawPayload).equals(whole.rawPayload)).toBe(true);
  expect(small.rawPayload.length).toBeLessThan(whole.rawPayload.length / 2);
  await app.close();
});

it('keeps what a password was before, for people who may see it', async () => {
  const id = (await post(t, '/api/companies/exampleco/passwords', { name: 'Router', password: 'first-1' })).json().id;
  for (const p of ['second-2', 'second-2', 'third-3']) await put(t, `/api/passwords/${id}`, { password: p });
  await put(t, `/api/passwords/${id}`, { notes: 'no change' });
  const { items } = (await get(t, `/api/passwords/${id}/history`)).json();
  expect(items).toHaveLength(2); expect(JSON.stringify(items)).not.toMatch(/first|second/);
  expect(await Promise.all(items.map(async (h: Row) => (await get(t, `/api/passwords/${id}/history/${h.id}/reveal`)).json().password))).toEqual(['second-2', 'first-1']);
  const { token } = await tech();
  expect((await t.as(token, { method: 'GET', url: `/api/passwords/${id}/history` })).statusCode).toBe(404);
  for (let i = 0; i < 12; i++) await put(t, `/api/passwords/${id}`, { password: `n-${i}` });
  expect((await get(t, `/api/passwords/${id}/history`)).json().items).toHaveLength(10);
});

it('offers no address as free that an asset already names', async () => {
  const net = (await row("SELECT id FROM networks LIMIT 1")).id, n = (await get(t, `/api/networks/${net}`)).json();
  expect((await row("SELECT COUNT(*) AS n FROM asset_fields WHERE value ILIKE '%192.168.1.5%'")).n).toBeGreaterThan(0);
  expect(n).toMatchObject({ assigned: 4 }); expect(n.firstFree).not.toBe('192.168.1.5'); expect(n.firstFree).toMatch(/^192\.168\.1\.\d+$/);
});

it('moves the ticks of a run along with their steps', async () => {
  const p = (await post(t, '/api/companies/exampleco/processes', { name: 'P', tasks: [{ name: 'A', subs: ['one', 'two'] }, { name: 'B', subs: ['three'] }] })).json().id;
  const r = (await post(t, `/api/processes/${p}/runs`, {})).json(), run = r.id ?? r.item?.id;
  for (const k of ['0.1', '1.0']) await post(t, `/api/processes/${p}/runs/${run}/tasks`, { taskKey: k, done: true });
  await put(t, `/api/processes/${p}`, { tasks: [{ name: 'B', subs: ['three'] }, { name: 'A', subs: ['new', 'one', 'two'] }], was: [['1.0'], ['', '0.0', '0.1']] });
  expect(JSON.parse((await row('SELECT done FROM process_runs WHERE id = ?', run)).done)).toEqual({ '0.0': true, '1.2': true });
});

it('remembers how each person likes the pages', async () => {
  const { token } = await tech(), ws = async (k?: string) => (k ? await t.as(k, { method: 'GET', url: '/api/workspace' }) : await get(t, '/api/workspace')).json();
  expect((await ws()).prefsSaved).toBe(false);
  await put(t, '/api/auth/prefs', { prefs: { theme: 'light', cols: { x: ['y'] } } });
  expect(await ws()).toMatchObject({ prefsSaved: true, prefs: { theme: 'light', cols: { x: ['y'] }, dash: { order: [] } } });
  expect((await ws(token)).prefs.theme).toBe('');
  expect((await ws()).layouts.find((l: Row) => l.id === 'firewalls')).toMatchObject({ category: 'Network' });
  expect((await ws()).layouts.filter((l: Row) => !l.category).map((l: Row) => l.name)).toEqual([]);
});

it('brings a removed flag back as it was', async () => {
  const f = await row('SELECT * FROM flags LIMIT 1');
  expect((await t.asAdmin({ method: 'DELETE', url: `/api/flags/${f.id}` })).statusCode).toBe(204);
  expect((await post(t, `/api/flags/${f.id}/restore`, {})).statusCode).toBe(200);
  expect(await row('SELECT * FROM flags WHERE id = ?', f.id)).toEqual(f);
  expect((await post(t, `/api/flags/${f.id}/restore`, {})).statusCode).toBe(404);
});

it('does not run a migration again because its file has a new name', async () => {
  const names = async () => (await t.db.prepare('SELECT name FROM _migrations ORDER BY name').all() as { name: string }[]).map((r) => r.name);
  const before = await names(), at = await row('SELECT applied_at FROM _migrations WHERE name = ?', '001_start.sql');
  await t.db.prepare("UPDATE _migrations SET name = '001_former_name.sql' WHERE name = '001_start.sql'").run();
  await migrate(t.db);
  expect(await names()).toEqual(before);
  expect(await row('SELECT applied_at FROM _migrations WHERE name = ?', '001_start.sql')).toEqual(at);
});

it('names the version of the page with every answer, so an open tab notices an update', async () => {
  const app = await buildApp({ database: (await testDb('tables')).url, seed: false });
  const seen = (await Promise.all(['/api/health', '/index.html'].map((u) => app.inject(u)))).map((r) => r.headers['x-atlas-version']);
  expect(seen[0]).toMatch(/^[0-9a-f]{12}$/);
  expect(seen[1]).toBe(seen[0]);
  await app.close();
});
