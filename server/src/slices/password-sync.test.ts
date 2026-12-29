/* Bitwarden password sync against a fake CLI (src/test/fake-bw.mjs). */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { makeTestApp, type TestApp } from './test-helpers.js';
import { resetSecretKey } from './crypto.js';
import { webUrl } from '../integrations/password-sync.js';
import { runDue, startScheduler } from '../integrations/sync.js';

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
      { kind: 'collection', id: 'c1', name: 'Clients/ExampleCo', items: 3, companyId: null, suggestedCompanyId: 'exampleco' },
      { kind: 'collection', id: 'c2', name: 'Unknown Ltd', items: 1, companyId: null, suggestedCompanyId: null },
      { kind: 'folder', id: 'f1', name: 'Internal', items: 0, companyId: null, suggestedCompanyId: null },
    ]);
    await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]);
    expect(await sync()).toMatchObject({ upserted: 2, note: '2 added, 2 not mapped to a client, 1 skipped (master password re-prompt)' });
    const got = await synced();
    expect(got.map((p: { name: string; url: string; notes: string }) => [p.name, p.url, p.notes])).toEqual([['Evil link', '', ''], ['Firewall', 'https://fw.example.com', 'HA pair']]);
    expect(await reveal(got[1].id)).toBe('fw-pass');
    expect(got[1].synced).toEqual({ name: 'Team vault', writable: false, clients: 1 });
  });

  it('keeps secrets out of arguments, responses, objects and the database', async () => {
    await map([]); await sync(); await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]); await sync();
    expect(vault().log.join('\n')).not.toMatch(/master|api-secret|session|fw-pass/);
    expect((await t.asAdmin({ method: 'GET', url: '/api/workspace' })).body).not.toMatch(/fw-pass|api-secret(?!s)/);
    const dump = ['passwords', 'integrations', 'integration_objects', 'integration_runs', 'password_links'].map((x) => JSON.stringify(t.db.prepare(`SELECT * FROM ${x}`).all())).join();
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

  it('refuses an edit that would overwrite a newer one, and changes nothing when Bitwarden refuses', async () => {
    await sync(); await map([{ kind: 'collection', id: 'c1', companyId: 'exampleco' }]); await sync();
    await call('PUT', `/api/admin/integrations/${id}`, { config: { push: true } });
    const fw = (await synced())[1];
    setVault((v) => { v.items[0].locked = true; });
    expect(await call('PUT', `/api/passwords/${fw.id}`, { password: 'x' })).toMatchObject({ status: 502, body: { error: { message: expect.stringContaining('permission') } } });
    setVault((v) => { v.items[0].login.password = 'theirs'; v.items[0].revisionDate = '2026-12-09T00:00:00.000Z'; });
    expect((await call('PUT', `/api/passwords/${fw.id}`, { password: 'mine' })).status).toBe(409);
    expect(vault().items[0].login.password).toBe('theirs');
    expect(await reveal(fw.id)).toBe('fw-pass');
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
    expect(await test(id)).toBe('Connected');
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
    t.db.prepare("UPDATE integration_runs SET status = 'running'").run();
    clearInterval(startScheduler(t.db));
    expect((await call('GET', `/api/admin/integrations/${id}/runs`)).body.items[0]).toMatchObject({ status: 'error', error: 'Interrupted by a server restart' });
  });

  it('only turns web addresses into links', () => {
    expect(['https://a.b/c', 'nas.local:5001', 'javascript:alert(1)', 'data:text/html,x', '', null].map(webUrl)).toEqual(['https://a.b/c', 'https://nas.local:5001', '', '', '', '']);
  });
});
