/* Bitwarden password sync against a fake CLI (src/test/fake-bw.mjs). */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mapSeq } from '../lib/seq.js';
import { makeTestApp, type TestApp } from './test-helpers.js';
import { resetSecretKey } from './crypto.js';
import { EMPTY, merge, webUrl, type Fields } from '../integrations/password-merge.js';
import { flush, retryWaiting } from '../integrations/password-sync.js';
import { runDue, startScheduler } from '../integrations/sync.js';

vi.setConfig({ testTimeout: 20_000 }); // every step starts the stand-in for the Bitwarden CLI as a program of its own

interface Item { id: string; [k: string]: unknown }
const login = (id: string, name: string, collection: string | null, o: Record<string, unknown> = {}, l: Record<string, unknown> = {}): Item =>
  ({ id, type: 1, name, notes: null, reprompt: 0, organizationId: collection && 'org', collectionIds: collection ? [collection] : [], folderId: null, revisionDate: '2026-12-01T00:00:00.000Z', ...o, login: { username: 'admin', password: `${id}-pass`, uris: [], ...l } });

describe('bitwarden password sync', () => {
  let t: TestApp, dir: string, id: string;
  const vault = () => JSON.parse(readFileSync(join(dir, 'vault.json'), 'utf8'));
  const setVault = (change: (v: ReturnType<typeof vault>) => void) => { const v = vault(); change(v); writeFileSync(join(dir, 'vault.json'), JSON.stringify(v)); };
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.body ? r.json() : null }; };
  const sync = async () => (await call('POST', `/api/admin/integrations/${id}/sync`, {})).body.runs[0];
  const map = (items: object[]) => call('PUT', `/api/admin/integrations/${id}/sources`, { items });
  const synced = async (company = 'exampleco') => (await call('GET', `/api/companies/${company}/passwords`)).body.items.filter((p: { synced: unknown }) => p.synced);
  const reveal = async (pid: string) => (await call('GET', `/api/passwords/${pid}/reveal`)).body.password;
  const connect = async (o: object = {}) => (await call('POST', '/api/admin/integrations', { provider: 'bitwarden', name: 'Team vault', credentials: { clientId: 'user.1', clientSecret: 'api-secret', masterPassword: 'master' }, schedule: 'manual', ...o })).body.id;

  beforeAll(() => { process.env.ATLAS_SECRET = 'test-secret'; process.env.ATLAS_BW_PATH = resolve('src/test/fake-bw.mjs'); resetSecretKey(); });
  afterAll(() => { delete process.env.ATLAS_SECRET; delete process.env.ATLAS_BW_PATH; delete process.env.ATLAS_BW_DIR; resetSecretKey(); });
  beforeEach(async () => {
    dir = process.env.ATLAS_BW_DIR = mkdtempSync(join(tmpdir(), 'atlas-bw-'));
    writeFileSync(join(dir, 'vault.json'), JSON.stringify({
      password: 'master', clock: 0, log: [], folders: [{ id: null, name: 'No Folder' }, { id: 'f1', name: 'Internal' }],
      collections: [{ id: 'c1', name: 'Clients/ExampleCo', organizationId: 'org' }, { id: 'c2', name: 'Unknown Ltd', organizationId: 'org' }],
      items: [
        login('fw', 'Firewall', 'c1', { notes: 'HA pair' }, { uris: [{ uri: 'androidapp://x' }, { uri: 'fw.example.com' }] }),
        login('evil', 'Evil link', 'c1', {}, { uris: [{ uri: 'javascript:alert(1)' }] }),
        login('rp', 'Needs re-prompt', 'c1', { reprompt: 1 }), login('other', 'Other client', 'c2'), login('mine', 'Personal', null),
        { ...login('note', 'A secure note', 'c1'), type: 2 },
      ],
    }));
    t = await makeTestApp();
    id = await connect();
    return async () => { await t.close(); rmSync(dir, { recursive: true, force: true }); };
  });

  it('imports nothing until a collection has a client, then only that collection', async () => {
    expect(await sync()).toMatchObject({ status: 'ok', fetched: 5, upserted: 0, note: '5 not mapped to a client' });
    const src = (await call('GET', `/api/admin/integrations/${id}/sources`)).body.items;
    expect(src).toEqual([
      { kind: 'collection', id: 'c1', name: 'Clients/ExampleCo', items: 3, companyId: null, suggestedCompanyId: 'exampleco', home: false },
      { kind: 'collection', id: 'c2', name: 'Unknown Ltd', items: 1, companyId: null, suggestedCompanyId: null, home: false },
      { kind: 'folder', id: 'f1', name: 'Internal', items: 0, companyId: null, suggestedCompanyId: null, home: false },
    ]);
    await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]);
    expect(await sync()).toMatchObject({ upserted: 2, note: '2 added, 2 not mapped to a client, 1 skipped (master password re-prompt)' });
    const got = await synced();
    expect(got.map((p: { name: string; url: string; notes: string }) => [p.name, p.url, p.notes])).toEqual([['Evil link', '', ''], ['Firewall', 'https://fw.example.com', 'HA pair']]);
    expect(await reveal(got[1].id)).toBe('fw-pass');
    expect(got[1].synced).toEqual({ name: 'Team vault', writable: false, clients: 1, waiting: false, problem: '', clash: [], gone: false });
  });

  it('keeps secrets out of arguments, responses, objects and the database', async () => {
    await map([]); await sync(); await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]); await sync();
    expect(vault().log.join('\n')).not.toMatch(/master|api-secret|session|fw-pass/);
    expect((await t.asAdmin({ method: 'GET', url: '/api/workspace' })).body).not.toMatch(/fw-pass|api-secret(?!s)/);
    const dump = (await mapSeq(['passwords', 'integrations', 'integration_objects', 'integration_runs', 'password_links'], async (x) => JSON.stringify(await t.db.prepare(`SELECT * FROM ${x}`).all()))).join();
    expect(dump).not.toMatch(/fw-pass|api-secret|"master"/);
    expect(vault().log.filter((l: string) => l.includes('login'))).toHaveLength(1); // one device, not one per run
  });

  it('follows changes and removals, and survives an empty answer', async () => {
    await sync(); await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]); await sync();
    expect((await sync()).note).toBe('2 not mapped to a client, 1 skipped (master password re-prompt)');
    setVault((v) => { v.items[0].login.password = 'rotated'; v.items[0].revisionDate = '2026-12-02T00:00:00.000Z'; v.items.splice(1, 1); });
    expect((await sync()).note).toMatch(/^1 updated, 1 removed/);
    const [fw, ...rest] = await synced();
    expect(rest).toEqual([]);
    expect(await reveal(fw.id)).toBe('rotated');
    setVault((v) => { v.items = []; });
    expect(await sync()).toMatchObject({ status: 'error', error: expect.stringContaining('left alone') });
    expect(await synced()).toHaveLength(1);
  });

  it('is read-only by default, except for the parent asset', async () => {
    await sync(); await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]); await sync();
    const fw = (await synced())[1];
    expect((await call('PUT', `/api/passwords/${fw.id}`, { password: 'x' })).status).toBe(409);
    expect((await call('DELETE', `/api/passwords/${fw.id}`)).status).toBe(409);
    const kept = await call('PUT', `/api/passwords/${fw.id}`, { name: fw.name, username: fw.username, url: fw.url, notes: fw.notes, assetId: 'b950cad05d1e' });
    expect(kept.body).toMatchObject({ assetId: 'b950cad05d1e', name: 'Firewall' });
    await sync();
    expect((await synced())[1].assetId).toBe('b950cad05d1e');
    expect((await call('GET', '/api/password-targets')).body.items).toEqual([]);
  });

  it('writes edits, new logins and deletes back when allowed', async () => {
    await sync(); await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]); await sync();
    await call('PUT', `/api/admin/integrations/${id}`, { config: { push: true } });
    const fw = (await synced())[1];
    expect((await call('PUT', `/api/passwords/${fw.id}`, { username: 'root', password: 'n3w', url: 'https://fw2.example.com' })).body).toMatchObject({ username: 'root', url: 'https://fw2.example.com', notes: 'HA pair' });
    expect(vault().items[0]).toMatchObject({ notes: 'HA pair', login: { username: 'root', password: 'n3w', uris: [{ uri: 'androidapp://x' }, { uri: 'https://fw2.example.com' }] } });
    expect(await reveal(fw.id)).toBe('n3w');

    const [target] = (await call('GET', '/api/password-targets')).body.items;
    const made = await call('POST', '/api/companies/exampleco/passwords', { name: 'Switch', password: 'sw', target: { integrationId: target.integrationId, kind: target.kind, id: target.id } });
    expect(made).toMatchObject({ status: 201, body: { name: 'Switch', synced: { writable: true } } });
    expect(vault().items.at(-1)).toMatchObject({ name: 'Switch', organizationId: 'org', collectionIds: ['c1'], login: { password: 'sw' } });
    expect((await sync()).note).not.toMatch(/added|updated|removed/);
    expect((await call('POST', '/api/companies/exampleco/passwords', { name: 'X', target: { integrationId: id, kind: 'collection', id: 'c2' } })).status).toBe(400);

    expect((await call('DELETE', `/api/passwords/${made.body.id}`)).status).toBe(200);
    expect(vault().items.some((i: Item) => i.name === 'Switch')).toBe(false);
    expect(await synced()).toHaveLength(2);
  });

  /* ---------- both ways ---------- */

  const OTP = 'JBSWY3DPEHPK3PXP';
  const twoWay = async (o: object = {}) => {
    await sync(); await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]); await sync();
    await call('PUT', `/api/admin/integrations/${id}`, { config: { push: true, ...o } });
    return (await synced())[1];
  };
  const item = (x = 'fw') => vault().items.find((i: Item) => i.id === x);
  const theirs = (login: object, o: object = {}) => setVault((v) => { Object.assign(v.items[0].login, login); Object.assign(v.items[0], { revisionDate: `2026-12-1${++v.clock % 10}T00:00:00.000Z` }, o); });
  const edit = (pid: string, body: object) => call('PUT', `/api/passwords/${pid}`, body);
  const state = async (pid: string) => (await call('GET', `/api/passwords/${pid}`)).body.synced;
  const preview = async (body: object = {}) => (await call('POST', `/api/admin/integrations/${id}/preview`, body)).body;

  it('changes nothing in Atlas when Bitwarden refuses', async () => {
    const fw = await twoWay();
    setVault((v) => { v.items[0].locked = true; });
    expect(await edit(fw.id, { password: 'x' })).toMatchObject({ status: 502, body: { error: { message: expect.stringContaining('permission') } } });
    expect(await reveal(fw.id)).toBe('fw-pass');
    expect(await state(fw.id)).toMatchObject({ waiting: false, problem: '' });
  });

  it('merges changes to different fields and asks when both changed the same one', async () => {
    const fw = await twoWay();
    theirs({ username: 'their-user' });
    expect((await edit(fw.id, { password: 'mine' })).body).toMatchObject({ username: 'their-user', synced: { clash: [], waiting: false } });
    expect(item().login).toMatchObject({ username: 'their-user', password: 'mine' });

    theirs({ password: 'theirs' });
    expect((await edit(fw.id, { password: 'mine-2', notes: 'moved' })).body.synced).toMatchObject({ clash: ['password'], waiting: false });
    expect(item()).toMatchObject({ notes: 'moved', login: { password: 'theirs' } });
    expect(await reveal(fw.id)).toBe('mine-2');
    expect((await sync()).note).toMatch(/1 needs a decision/);
    expect((await call('GET', `/api/admin/integrations/${id}`)).body.passwordSync).toMatchObject({ waiting: 0, clashes: [{ id: fw.id, name: 'Firewall' }] });

    const seen = await call('GET', `/api/passwords/${fw.id}/clash`);
    expect(seen.body).toEqual({ gone: false, fields: [{ field: 'password', secret: true }] });
    expect((await call('GET', `/api/passwords/${fw.id}/clash?reveal=1`)).body.fields[0]).toMatchObject({ atlas: 'mine-2', bitwarden: 'theirs' });
    expect((await call('POST', `/api/passwords/${fw.id}/clash`, { keep: 'atlas' })).body.synced).toMatchObject({ clash: [], waiting: false });
    expect(item().login.password).toBe('mine-2');
    const past = (await call('GET', `/api/passwords/${fw.id}/history`)).body.items[0];
    expect((await call('GET', `/api/passwords/${fw.id}/history/${past.id}/reveal`)).body.password).toBe('theirs');

    theirs({ password: 'theirs-2' }); await edit(fw.id, { password: 'mine-3' });
    await call('POST', `/api/passwords/${fw.id}/clash`, { keep: 'bitwarden' });
    expect(await reveal(fw.id)).toBe('theirs-2');
    expect((await call('GET', `/api/passwords/${fw.id}/history`)).body.items.length).toBeGreaterThan(1); // the loser can be found again
    expect((await sync()).note).not.toMatch(/decision|updated|changed/);
    expect((await call('POST', `/api/passwords/${fw.id}/clash`, { keep: 'atlas' })).status).toBe(409);
  });

  it('keeps edits and deletes while Bitwarden cannot be reached and sends them later', async () => {
    const fw = await twoWay(), evil = (await synced())[0];
    setVault((v) => { v.offline = true; });
    expect(await edit(fw.id, { password: 'offline' })).toMatchObject({ status: 200, body: { synced: { waiting: true, problem: expect.stringContaining('ECONNREFUSED') } } });
    expect((await call('DELETE', `/api/passwords/${evil.id}`)).status).toBe(200);
    expect(await reveal(fw.id)).toBe('offline');
    expect(await sync()).toMatchObject({ status: 'error' });
    expect((await call('GET', `/api/admin/integrations/${id}`)).body.passwordSync.waiting).toBe(2);
    expect(await retryWaiting(t.db, Date.now() + 1e9)).toBe(1);
    expect(item().login.password).toBe('fw-pass');

    setVault((v) => { v.offline = false; });
    expect(await retryWaiting(t.db)).toBe(0); // not again right away
    expect(await retryWaiting(t.db, Date.now() + 1e9)).toBe(1);
    expect(item().login.password).toBe('offline');
    expect(item('evil')).toBeUndefined();
    expect(await state(fw.id)).toMatchObject({ waiting: false, problem: '' });
    expect((await sync()).note).not.toMatch(/added|updated|removed|changed|deleted/);
  });

  it('does not make anybody wait for a sync that is running', async () => {
    const fw = await twoWay();
    const running = sync();
    await new Promise((r) => setTimeout(r, 60));
    const saved = await edit(fw.id, { password: 'meanwhile' });
    expect(saved.body.synced.waiting).toBe(true);
    expect(await running).toMatchObject({ status: 'ok' });
    for (let i = 0; i < 100 && (await state(fw.id)).waiting; i++) await new Promise((r) => setTimeout(r, 50));
    expect(item().login.password).toBe('meanwhile');
    expect(await reveal(fw.id)).toBe('meanwhile');
  });

  it('sends again on request what Bitwarden refused in a sync', async () => {
    const fw = await twoWay();
    setVault((v) => { v.offline = true; }); await edit(fw.id, { username: 'new-user' });
    setVault((v) => { v.offline = false; v.items[0].locked = true; });
    expect((await sync()).note).toMatch(/1 refused by Bitwarden/);
    expect(await state(fw.id)).toMatchObject({ waiting: true, problem: expect.stringContaining('permission') });
    expect(await retryWaiting(t.db, Date.now() + 1e9)).toBe(0);
    setVault((v) => { v.items[0].locked = false; });
    expect((await call('POST', `/api/passwords/${fw.id}/send`)).body.synced).toMatchObject({ waiting: false, problem: '' });
    expect(item().login.username).toBe('new-user');
  });

  it('sends what waits with the next sync, and brings back what was changed there after the delete', async () => {
    const fw = await twoWay(), evil = (await synced())[0];
    setVault((v) => { v.offline = true; });
    await edit(fw.id, { notes: 'later' }); await call('DELETE', `/api/passwords/${evil.id}`);
    setVault((v) => { v.offline = false; v.items[1].revisionDate = '2026-12-20T00:00:00.000Z'; v.items[1].notes = 'still in use'; });
    expect((await sync()).note).toMatch(/1 added.*1 changed in Bitwarden.*1 came back/);
    expect(item().notes).toBe('later');
    expect((await synced())[0]).toMatchObject({ name: 'Evil link', notes: 'still in use' });
  });

  it('asks before it drops a record that was edited here and deleted there', async () => {
    const fw = await twoWay();
    setVault((v) => { v.offline = true; }); await edit(fw.id, { password: 'edited' });
    setVault((v) => { v.offline = false; v.items.splice(0, 1); });
    expect((await sync()).note).toMatch(/1 needs a decision/);
    expect(await state(fw.id)).toMatchObject({ gone: true });
    expect((await call('POST', `/api/passwords/${fw.id}/clash`, { keep: 'atlas' })).body.synced).toBeNull();
    expect(await reveal(fw.id)).toBe('edited');
  });

  it('syncs one-time keys both ways and leaves a kind it does not know alone', async () => {
    const fw = await twoWay();
    expect((await edit(fw.id, { otp: OTP })).body).toMatchObject({ hasOtp: true });
    expect(item().login.totp).toBe(OTP);
    theirs({ totp: `otpauth://totp/x?secret=${OTP}` });
    expect((await sync()).note).not.toMatch(/updated|changed|decision/); // the same key, written differently
    theirs({ totp: null }); await sync();
    expect((await call('GET', `/api/passwords/${fw.id}`)).body.hasOtp).toBe(false);
    theirs({ totp: 'steam://ABCDEF' });
    await edit(fw.id, { username: 'x' }); await sync();
    expect(item().login).toMatchObject({ username: 'x', totp: 'steam://ABCDEF' });
  });

  it('shows what would happen and does nothing', async () => {
    await twoWay();
    const own = (await call('POST', '/api/companies/exampleco/passwords', { name: 'Only here', password: 'a' })).body.id;
    const before = JSON.stringify(vault().items), seeded = (await call('GET', '/api/companies/exampleco/passwords')).body.items.length;
    theirs({ password: 'rotated' });
    expect(await preview()).toMatchObject({ here: { added: [], changed: [{ name: 'Firewall', client: 'ExampleCo' }], removed: [] }, there: { added: [] } });
    const all = await preview({ sendNew: true });
    expect(all.there.added).toContainEqual({ name: 'Only here', client: 'ExampleCo' });
    expect(all.there.added).toHaveLength(seeded - 2);
    expect(JSON.stringify(all)).not.toMatch(/rotated|fw-pass/);
    expect(vault().items).toHaveLength(JSON.parse(before).length);
    expect((await call('GET', `/api/passwords/${own}`)).body.synced).toBeNull();
    expect(await reveal((await synced())[1].id)).toBe('fw-pass');
  });

  it('creates in Bitwarden what only Atlas has, except what is meant to stay', async () => {
    await t.db.prepare('DELETE FROM passwords').run();
    await twoWay({ sendNew: true });
    const make = async (o: object) => (await call('POST', '/api/companies/exampleco/passwords', o)).body.id;
    const own = await make({ name: 'NAS', username: 'admin', password: 'nas-1', url: 'https://nas.example.com', otp: OTP, notes: 'rack' });
    const secret = await make({ name: 'Private', password: 'p', atlasOnly: true }), rp = await make({ name: 'Needs re-prompt', password: 'p' });
    expect((await sync()).note).toMatch(/1 created in Bitwarden/);
    expect(vault().items.at(-1)).toMatchObject({ name: 'NAS', collectionIds: ['c1'], organizationId: 'org', notes: 'rack', login: { username: 'admin', password: 'nas-1', totp: OTP, uris: [{ uri: 'https://nas.example.com' }] } });
    expect(await state(own)).toMatchObject({ writable: true, waiting: false });
    expect([await state(secret), await state(rp)]).toEqual([null, null]);
    expect((await sync()).note).not.toMatch(/created|added|updated/);
    expect(vault().items.filter((i: Item) => i.name === 'NAS')).toHaveLength(1);
    expect((await call('GET', '/api/workspace')).body.passwordsGoTo).toEqual({ exampleco: 'Team vault' });

    // With two collections somebody has to say which one.
    await map([{ kind: 'collection', id: 'c2', companyId: 'exampleco' }]);
    const next = await make({ name: 'Second', password: 's' });
    expect((await sync()).note).toMatch(/1 only in Atlas, no collection chosen/);
    await map([{ kind: 'collection', id: 'c2', companyId: 'exampleco', home: true }]);
    await sync();
    expect(vault().items.at(-1)).toMatchObject({ name: 'Second', collectionIds: ['c2'] });
    expect(await state(next)).toMatchObject({ writable: true });
  });

  it('saves a new password here first when Bitwarden cannot be reached', async () => {
    await twoWay({ sendNew: true });
    const target = { integrationId: id, kind: 'collection', id: 'c1' };
    setVault((v) => { v.offline = true; });
    const made = await call('POST', '/api/companies/exampleco/passwords', { name: 'Made offline', password: 'x', target });
    expect(made).toMatchObject({ status: 201, body: { synced: null } });
    setVault((v) => { v.offline = false; v.full = true; });
    expect((await call('POST', '/api/companies/exampleco/passwords', { name: 'No', target })).status).toBe(502);
    expect((await sync()).note).toMatch(/refused by Bitwarden/);
    setVault((v) => { v.full = false; });
    await sync();
    expect(await state(made.body.id)).toMatchObject({ writable: true });
  });

  it('joins a login that both sides already have and asks about what differs', async () => {
    const mine = (await call('POST', '/api/companies/exampleco/passwords', { name: 'Firewall', username: 'admin', password: 'older', notes: '' })).body.id;
    await sync(); await call('PUT', `/api/admin/integrations/${id}`, { config: { push: true } });
    await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]);
    expect((await sync()).note).toMatch(/1 needs a decision/);
    expect((await call('GET', `/api/passwords/${mine}`)).body).toMatchObject({ notes: 'HA pair', synced: { clash: ['password'] } });
    expect(vault().items.filter((i: Item) => i.name === 'Firewall')).toHaveLength(1);
    await call('POST', `/api/passwords/${mine}/clash`, { keep: 'bitwarden' });
    expect(await reveal(mine)).toBe('fw-pass');
  });

  it('changes every client that shares a login, and keeps what is remembered encrypted', async () => {
    setVault((v) => { v.items[0].collectionIds = ['c1', 'c2']; });
    const other = (await call('POST', '/api/companies', { name: 'Unknown Ltd' })).body, oid = other.id ?? other.company.id;
    await sync(); await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }, { kind: 'collection', id: 'c2', companyId: oid }]); await sync();
    await call('PUT', `/api/admin/integrations/${id}`, { config: { push: true } });
    const a = (await synced())[1], b = (await synced(oid)).find((p: { name: string }) => p.name === 'Firewall');
    setVault((v) => { v.offline = true; }); await edit(b.id, { password: 'both-clients' });
    expect(await reveal(a.id)).toBe('both-clients');
    setVault((v) => { v.offline = false; }); await flush(t.db, id);
    expect(item().login.password).toBe('both-clients');
    theirs({ password: 'clash-secret' }); await edit(a.id, { password: 'mine' });
    expect(JSON.stringify(await t.db.prepare('SELECT * FROM password_links').all())).not.toMatch(/both-clients|clash-secret|fw-pass/);
    expect((await call('GET', `/api/admin/integrations/${id}`)).body.passwordSync.clashes).toHaveLength(1);
    await call('POST', `/api/passwords/${b.id}/clash`, { keep: 'bitwarden' });
    expect([await reveal(a.id), await reveal(b.id)]).toEqual(['clash-secret', 'clash-secret']);
  });

  it('reads links from before both ways existed', async () => {
    const fw = await twoWay();
    await t.db.prepare("UPDATE password_links SET base = ''").run();
    await t.db.prepare('UPDATE passwords SET otp = ? WHERE id = ?').run((await import('./crypto.js')).encryptSecret(OTP), fw.id);
    theirs({ password: 'newer' }); await sync();
    expect(await reveal(fw.id)).toBe('newer');
    expect(item().login).toMatchObject({ password: 'newer', totp: OTP });
  });

  it('decides field by field', () => {
    const f = (o: Partial<Fields>): Fields => ({ ...EMPTY, name: 'n', ...o }), base = f({ username: 'u', password: 'p', url: 'https://a.b' });
    expect(merge(base, f({ username: 'mine', password: 'p', url: 'a.b' }), f({ username: 'u', password: 'theirs', url: 'https://a.b' }), true)).toMatchObject({ fields: { username: 'mine', password: 'theirs' }, out: { username: 'mine' }, clash: [] });
    expect(merge(base, f({ username: 'x', password: 'p' }), f({ username: 'y', password: 'p' }), true)).toMatchObject({ clash: ['username'], fields: { username: 'x', url: '' }, base: { username: 'u' } });
    expect(merge(base, f({ username: 'x', otp: OTP }), f({ username: 'y' }), false)).toMatchObject({ fields: { username: 'y', otp: OTP }, out: {}, clash: [] });
  });

  it('links an existing record that matches instead of duplicating it, but never one that differs', async () => {
    const same = (await call('POST', '/api/companies/exampleco/passwords', { name: 'firewall', username: 'admin' })).body.id;
    const differs = (await call('POST', '/api/companies/exampleco/passwords', { name: 'Evil link', password: 'something else' })).body.id;
    await sync(); await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]); await sync();
    const ids = (await synced()).map((p: { id: string }) => p.id);
    expect(ids).toContain(same);
    expect(ids).not.toContain(differs);
    expect(await reveal(differs)).toBe('something else');
  });

  it('leaves plain records behind when the connection is deleted', async () => {
    await sync(); await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]); await sync();
    const fw = (await synced())[1];
    await call('DELETE', `/api/admin/integrations/${id}`);
    expect(await synced()).toEqual([]);
    expect(await reveal(fw.id)).toBe('fw-pass');
    expect((await call('PUT', `/api/passwords/${fw.id}`, { password: 'own' })).status).toBe(200);
  });

  it('explains a wrong master password, a wrong key type, a missing CLI and an unset ATLAS_SECRET', async () => {
    const test = async (i: string) => (await call('POST', `/api/admin/integrations/${i}/test`)).body.message;
    const creds = (o: object) => ({ credentials: { clientId: 'user.1', clientSecret: 'api-secret', masterPassword: 'master', ...o } });
    expect(await test(id)).toMatch(/^Connected/);
    expect(await test(await connect(creds({ masterPassword: 'nope' })))).toContain('did not accept the master password');
    expect(await test(await connect(creds({ clientId: 'organization.1' })))).toContain('personal API key');
    const bw = process.env.ATLAS_BW_PATH;
    process.env.ATLAS_BW_PATH = '/nonexistent/bw';
    expect(await test(id)).toContain('not installed');
    process.env.ATLAS_BW_PATH = bw;
    delete process.env.ATLAS_SECRET;
    expect(await test(id)).toContain('Set ATLAS_SECRET');
    process.env.ATLAS_SECRET = 'test-secret';
  });

  it('runs on schedule, skipping manual, paused and unfinished connections', async () => {
    expect(await runDue(t.db)).toBe(0);
    await call('PUT', `/api/admin/integrations/${id}`, { schedule: 'hourly' });
    expect(await runDue(t.db, Date.now() - 5)).toBe(1); // never ran: due whatever the clock says
    expect(await runDue(t.db)).toBe(0);
    expect(await runDue(t.db, Date.now() + 3601e3)).toBe(1);
    await call('PUT', `/api/admin/integrations/${id}`, { status: 'paused' });
    expect(await runDue(t.db, Date.now() + 9e6)).toBe(0);
    await t.db.prepare("UPDATE integration_runs SET status = 'running'").run();
    clearInterval(await startScheduler(t.db));
    expect((await call('GET', `/api/admin/integrations/${id}/runs`)).body.items[0]).toMatchObject({ status: 'error', error: 'Interrupted by a server restart' });
  });

  it('only turns web addresses into links', () => {
    expect(['https://a.b/c', 'nas.local:5001', 'javascript:alert(1)', 'data:text/html,x', '', null].map(webUrl)).toEqual(['https://a.b/c', 'https://nas.local:5001', '', '', '', '']);
  });
});
