/* What a Bitwarden account cannot read must stay in Atlas. The fake CLI answers in the shapes of the official one's source. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { resetSecretKey } from './crypto.js';
import { mapSeq } from '../lib/seq.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

vi.setConfig({ testTimeout: 20_000 }); // every step starts the stand-in for the Bitwarden CLI as a program of its own

type Rec = Record<string, any>;
let t: TestApp;
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object): Promise<Rec> => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, ...(r.body ? r.json() : {}) }; };
const syncOf = async (id: string): Promise<Rec> => (await call('POST', `/api/admin/integrations/${id}/sync`, {})).runs[0];

describe('Bitwarden: what the account cannot read stays', () => {
  let dir: string, id: string;
  const vault = (): Rec => JSON.parse(readFileSync(join(dir, 'vault.json'), 'utf8'));
  const setVault = (change: (v: Rec) => void) => { const v = vault(); change(v); writeFileSync(join(dir, 'vault.json'), JSON.stringify(v)); };
  const login = (x: string, name: string, collection: string, o: Rec = {}, l: Rec = {}): Rec => ({ id: x, type: 1, name, notes: null, reprompt: 0, organizationId: 'org', collectionIds: [collection], folderId: null, revisionDate: '2026-12-01T00:00:00.000Z', ...o, login: { username: 'admin', password: `${x}-pass`, totp: null, uris: [], ...l } });
  const item = (x: string): Rec => vault().items.find((i: Rec) => i.id === x);
  const map = (o: Record<string, string | null>) => call('PUT', `/api/admin/integrations/${id}/sources`, { items: Object.entries(o).map(([k, v]) => ({ kind: 'collection', id: k, companyId: v })) });
  const sync = () => syncOf(id);
  const synced = async (): Promise<Rec[]> => (await call('GET', '/api/companies/exampleco/passwords')).items.filter((p: Rec) => p.synced);
  const named = async (name: string): Promise<Rec> => (await synced()).find((p) => p.name === name)!;
  const reveal = async (name: string) => (await call('GET', `/api/passwords/${(await named(name)).id}/reveal`)).password as string;
  const both = () => call('PUT', `/api/admin/integrations/${id}`, { config: { push: true } });
  const fill = (n: number, collection = 'c1') => setVault((v) => { for (let i = 0; i < n; i++) v.items.push(login(`${collection}-${i}`, `${collection} login ${i}`, collection)); });
  const drop = (...ids: string[]) => setVault((v) => { v.items = v.items.filter((i: Rec) => !ids.includes(i.id)); });
  const OTP = 'JBSWY3DPEHPK3PXP';

  beforeAll(() => { process.env.ATLAS_SECRET = 'test-secret'; process.env.ATLAS_BW_PATH = resolve('src/test/fake-bw.mjs'); resetSecretKey(); });
  afterAll(() => { delete process.env.ATLAS_SECRET; delete process.env.ATLAS_BW_PATH; delete process.env.ATLAS_BW_DIR; resetSecretKey(); });
  beforeEach(async () => {
    dir = process.env.ATLAS_BW_DIR = mkdtempSync(join(tmpdir(), 'atlas-rest-'));
    writeFileSync(join(dir, 'vault.json'), JSON.stringify({ password: 'master', clock: 0, log: [], folders: [], organizations: [], collections: [{ id: 'c1', name: 'Clients/ExampleCo', organizationId: 'org' }, { id: 'c2', name: 'Other', organizationId: 'org' }], items: [login('fw', 'Firewall', 'c1', { notes: 'HA pair' }, { totp: OTP }), login('nas', 'NAS', 'c1')] }));
    t = await makeTestApp();
    id = (await call('POST', '/api/admin/integrations', { provider: 'bitwarden', name: 'Team vault', credentials: { clientId: 'user.1', clientSecret: 'api-secret', masterPassword: 'master' }, schedule: 'manual' })).id;
    await sync(); await map({ c1: 'exampleco' }); await sync();
  });
  afterEach(async () => { await t.close(); rmSync(dir, { recursive: true, force: true }); });

  it('keeps the password and one-time key when they are hidden from the account, and names the login', async () => {
    setVault((v) => { v.items[0].hidden = true; v.items[0].login.username = 'root'; });
    expect((await sync()).note).toBe('1 updated, 1 without a password this account can read (Firewall)');
    expect(await reveal('Firewall')).toBe('fw-pass');
    expect(await named('Firewall')).toMatchObject({ username: 'root', hasOtp: true });
    await both(); await sync();
    expect(await reveal('Firewall')).toBe('fw-pass');
    expect(item('fw').login).toMatchObject({ password: 'fw-pass', totp: OTP });
    // Seen again: what is there now counts.
    setVault((v) => { v.items[0].hidden = false; v.items[0].login.password = 'rotated'; v.items[0].login.totp = null; });
    expect((await sync()).note).toBe('1 updated');
    expect(await reveal('Firewall')).toBe('rotated');
    expect((await named('Firewall')).hasOtp).toBe(false);
  });

  it('keeps everything of a login that is locked as a whole', async () => {
    setVault((v) => { v.items[0].login = { username: null, password: null, totp: null, uris: [] }; v.items[0].notes = null; });
    await sync();
    expect(await named('Firewall')).toMatchObject({ username: 'admin', notes: 'HA pair', hasOtp: true });
    expect(await reveal('Firewall')).toBe('fw-pass');
  });

  it('sends an edit of a hidden login without emptying what is hidden', async () => {
    setVault((v) => { v.items[0].hidden = true; }); await both(); await sync();
    const pid = (await named('Firewall')).id;
    expect((await call('PUT', `/api/passwords/${pid}`, { username: 'root' })).synced).toMatchObject({ waiting: false, problem: '' });
    expect(item('fw').login).toMatchObject({ username: 'root', password: 'fw-pass', totp: OTP });
    expect((await call('PUT', `/api/passwords/${pid}`, { password: 'typed-here' })).synced).toMatchObject({ waiting: false });
    expect(item('fw').login).toMatchObject({ password: 'typed-here', totp: OTP });
    expect((await sync()).note).not.toMatch(/changed in Bitwarden|updated/); // it was sent, and is not sent again and again
    expect(await reveal('Firewall')).toBe('typed-here');
  });

  it('refuses to edit a hidden login with a CLI that would empty it', async () => {
    setVault((v) => { v.items[0].hidden = true; v.version = '2026.6.1'; }); await both(); await sync();
    const r = await call('PUT', `/api/passwords/${(await named('Firewall')).id}`, { username: 'root' });
    expect(r).toMatchObject({ status: 502, error: { message: expect.stringContaining('Update the CLI') } });
    expect(item('fw').login).toMatchObject({ username: 'admin', password: 'fw-pass' });
    expect((await call('PUT', `/api/passwords/${(await named('NAS')).id}`, { username: 'root' })).status).toBe(200); // a readable one is no problem
  });

  it('does not replace a hidden password by the one of a record that it meets for the first time', async () => {
    await call('POST', '/api/companies/exampleco/passwords', { name: 'Switch', username: 'admin', password: 'mine' });
    setVault((v) => { v.items.push(login('sw', 'Switch', 'c1', { hidden: true })); }); await both(); await sync();
    expect(await reveal('Switch')).toBe('mine');
    expect(item('sw').login.password).toBe('sw-pass');
  });

  it('keeps the password of a login it creates where it may not read it back', async () => {
    await both(); setVault((v) => { v.hides = true; });
    const target = { integrationId: id, kind: 'collection', id: 'c1' };
    expect((await call('POST', '/api/companies/exampleco/passwords', { name: 'Printer', username: 'admin', password: 'p1', target })).status).toBe(201);
    expect(await reveal('Printer')).toBe('p1');
    await sync(); expect(await reveal('Printer')).toBe('p1');
  });

  it('follows a password that somebody clears in Atlas once, not with every sync', async () => {
    await both();
    await call('PUT', `/api/passwords/${(await named('NAS')).id}`, { password: '' });
    expect(item('nas').login.password).toBeNull();
    expect((await sync()).note).toBe('1 without a password this account can read (NAS)');
  });

  it('keeps archived logins, with and without the archive feature', async () => {
    const pid = (await named('Firewall')).id;
    setVault((v) => { v.items[0].archivedDate = '2026-12-10T00:00:00.000Z'; v.items[0].login.password = 'rotated'; });
    expect((await sync()).note).toBe('1 updated');
    expect(await named('Firewall')).toMatchObject({ id: pid });
    expect(await reveal('Firewall')).toBe('rotated');
    // The subscription ended: `--archived` gives the ordinary list again, and the archived login is in neither.
    setVault((v) => { v.archive = false; });
    expect(await sync()).toMatchObject({ status: 'ok', fetched: 2, note: null });
    expect((await named('Firewall')).id).toBe(pid);
  });

  it('asks for a login that is missing before its copy goes, and keeps it without a clear answer', async () => {
    setVault((v) => { v.items[0].unlisted = true; v.items[1].unlisted = v.items[1].barred = true; v.items.push(login('x', 'Third', 'c1')); });
    expect((await sync()).note).toMatch(/^1 added, copies kept because Bitwarden did not say whether their logins still exist: 1$/);
    expect(await synced()).toHaveLength(3);
    drop('nas');
    expect((await sync()).note).toBe('1 removed');
  });

  it('stops for a collection that loses more than half of its logins at once', async () => {
    fill(8); await call('POST', '/api/companies', { name: 'Other' });
    setVault((v) => { v.items.push(login('o', 'Elsewhere', 'c2')); }); await sync();
    expect(await synced()).toHaveLength(10);
    drop(...[0, 1, 2, 3, 4, 5].map((i) => `c1-${i}`));
    const said = '“Clients/ExampleCo”: 6 of 10 logins vanished at once';
    expect((await call('POST', `/api/admin/integrations/${id}/preview`, {}))).toMatchObject({ here: { removed: [] }, kept: expect.arrayContaining([{ name: 'c1 login 0', client: 'ExampleCo' }]) });
    expect((await sync()).note).toContain(said);
    expect(await synced()).toHaveLength(10);
    // Still so in the next run, and also when new logins make it less than half.
    expect((await sync()).note).toContain(said);
    fill(8, 'c1b'); setVault((v) => { for (const i of v.items) if (i.collectionIds[0] === 'c1b') i.collectionIds = ['c1']; });
    expect((await sync()).note).toMatch(/^8 added.*6 of 10 logins/);
    expect((await sync()).note).toContain('6 of 18 logins');
    expect(await synced()).toHaveLength(18);
    // Back again: everything is ordinary, and a single delete is followed.
    fill(6); await sync(); drop('c1-0');
    expect((await sync()).note).toBe('1 removed, 1 not mapped to a client');
  });

  it('keeps a collection that disappeared in the list, so that taking its client away removes the copies', async () => {
    fill(4); setVault((v) => { v.items.push(login('o', 'Elsewhere', 'c2')); }); await sync();
    setVault((v) => { v.items = v.items.filter((i: Rec) => i.id === 'o'); v.collections.shift(); });
    expect((await sync()).note).toContain('6 of 6 logins vanished at once');
    expect((await call('GET', `/api/admin/integrations/${id}/sources`)).items).toContainEqual(expect.objectContaining({ id: 'c1', name: 'Clients/ExampleCo', companyId: 'exampleco', items: 0 }));
    await map({ c1: null });
    expect((await sync()).note).toBe('6 removed, 1 not mapped to a client');
    expect(await synced()).toEqual([]);
    await sync();
    expect((await call('GET', `/api/admin/integrations/${id}/sources`)).items.map((s: Rec) => s.id)).toEqual(['c2']);
  });

  it('protects links from before the place was remembered', async () => {
    fill(4); await sync(); await t.db.prepare("UPDATE password_links SET places = ''").run();
    drop('c1-0', 'c1-1', 'c1-2', 'c1-3');
    expect((await sync()).note).toContain('“ExampleCo”: 4 of 6 logins vanished at once');
    expect((await sync()).note).toContain('4 of 6'); expect(await synced()).toHaveLength(6);
  });

  it('follows a few deletes, as before', async () => {
    fill(8); await sync(); drop('c1-0', 'c1-1');
    expect((await sync()).note).toBe('2 removed');
  });

  it('shows the organization in front of the collection and suggests the client by the innermost name', async () => {
    const other = (await call('POST', '/api/companies', { name: 'Fabrikam' })), oid = other.id ?? other.company.id;
    setVault((v) => { v.organizations = [{ object: 'organization', id: 'org', name: 'Fabrikam', status: 2, type: 2, enabled: true }]; });
    const list = async () => { await sync(); return (await call('GET', `/api/admin/integrations/${id}/sources`)).items.map((s: Rec) => [s.name, s.suggestedCompanyId]); };
    await map({ c1: null });
    // One organization for all clients: that a client is called like it says nothing.
    expect(await list()).toEqual([['Fabrikam / Clients/ExampleCo', 'exampleco'], ['Fabrikam / Other', null]]);
    setVault((v) => { v.organizations.push({ object: 'organization', id: 'org2', name: 'Contoso', status: 2, type: 2, enabled: true }); v.collections.push({ id: 'c3', name: 'Servers', organizationId: 'org2' }); });
    expect(await list()).toEqual([['Contoso / Servers', null], ['Fabrikam / Clients/ExampleCo', 'exampleco'], ['Fabrikam / Other', oid]]);
  });

  it('counts custom fields and SSH keys and stores nothing of them', async () => {
    setVault((v) => {
      v.items[0].fields = [{ name: 'PIN', value: 'field-secret', type: 1, linkedId: null }];
      v.items.push({ ...login('k', 'Deploy key', 'c1'), type: 5, login: undefined, sshKey: { privateKey: 'ssh-secret', publicKey: 'ssh-ed25519 A', keyFingerprint: 'SHA256:x' } }, { ...login('k2', 'Not mapped', 'c2'), type: 5, login: undefined, sshKey: { privateKey: 'ssh-secret' } });
    });
    expect((await sync()).note).toBe('1 with custom fields that are not copied, 1 SSH key not copied');
    const tables = await t.db.prepare("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'").all() as { name: string }[];
    expect((await mapSeq(tables, async ({ name }) => JSON.stringify(await t.db.prepare(`SELECT * FROM "${name}"`).all()))).join()).not.toMatch(/field-secret|ssh-secret|Deploy key/);
  });

  it('says which CLI it uses and when that is too old, and offers the EU cloud', async () => {
    const now = new Date(), test = async () => (await call('POST', `/api/admin/integrations/${id}/test`, {})) as Rec, version = `${now.getUTCFullYear()}.${now.getUTCMonth() + 1}.0`;
    setVault((v) => { v.version = version; });
    expect(await test()).toMatchObject({ ok: true, message: `Connected with version ${version} of the Bitwarden CLI` });
    setVault((v) => { v.version = '2024.9.1'; });
    expect((await test()).message).toMatch(/2024\.9\.1.*months old.*update it on the Atlas server/);
    expect((await call('GET', '/api/admin/integrations')).providers.find((p: Rec) => p.code === 'bitwarden').regions).toContainEqual({ name: 'Europe', url: 'https://vault.bitwarden.eu' });
  });
});
