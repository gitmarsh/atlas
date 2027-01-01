/* Settings that used to be stored and ignored: IP access control, frame sources, leaked passwords; plus folders and templates. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../app.js';
import { ipListed, validIp } from '../identity/ip.js';
import { SESSION_COOKIE } from '../auth.js';
import { checkSomePasswords } from './pwned.js';
import { makeTestApp, type TestApp } from './test-helpers.js';
import { testDb } from '../test/database.js';

describe('settings that do what they say', () => {
  let t: TestApp;
  beforeEach(async () => { t = await makeTestApp(); });
  afterEach(async () => { vi.unstubAllGlobals(); delete process.env.ATLAS_IP_CONTROL; await t.close(); });
  const from = (ip: string, o: InjectOptions) => t.app.inject({ ...o, remoteAddress: ip, cookies: { [SESSION_COOKIE]: t.token } } as InjectOptions);
  const security = (payload: object, ip = '10.0.0.5', headers = {}) => from(ip, { method: 'PUT', url: '/api/admin/settings/security', payload, headers });

  it('matches single addresses and ranges, IPv4 and IPv6', () => {
    const list = [{ ip: '10.0.0.0/8' }, { ip: '203.0.113.7' }, { ip: '2001:db8::/32' }];
    expect(['10.9.8.7', '::ffff:10.1.1.1', '203.0.113.7', '2001:db8::5'].map((ip) => ipListed(ip, list))).toEqual([true, true, true, true]);
    expect(['11.0.0.1', '203.0.113.8', '2001:db9::1', ''].map((ip) => ipListed(ip, list))).toEqual([false, false, false, false]);
    expect(['10.0.0.0/33', 'office', '1.2.3', '10.0.0.0/8/8', '::1/129'].map(validIp)).toEqual([false, false, false, false, false]);
  });

  it('blocks every other address, with or without a session, but not health checks and share links', async () => {
    expect((await security({ ips: [{ ip: '10.0.0.0/24', desc: 'Office' }], ipControl: true })).statusCode).toBe(200);
    expect((await from('10.0.0.9', { url: '/api/workspace' })).statusCode).toBe(200);
    const no = await from('192.0.2.1', { url: '/api/workspace' });
    expect([no.statusCode, no.json().error.message]).toEqual([403, 'Atlas cannot be used from your address (192.0.2.1)']);
    expect((await from('192.0.2.1', { method: 'POST', url: '/api/auth/login', payload: { email: 'admin@ariat.local', password: 'atlas-dev' } })).statusCode).toBe(403);
    expect((await from('192.0.2.1', { url: '/api/health' })).statusCode).toBe(200);
    expect((await from('192.0.2.1', { method: 'POST', url: '/api/public/link', payload: { token: 'x'.repeat(43) } })).statusCode).toBe(404);
    // An untrusted client cannot talk its way in, and there is a way back after a mistake.
    expect((await from('192.0.2.1', { url: '/api/workspace', headers: { 'x-forwarded-for': '10.0.0.9' } })).statusCode).toBe(403);
    process.env.ATLAS_IP_CONTROL = 'off';
    expect((await from('192.0.2.1', { url: '/api/workspace' })).statusCode).toBe(200);
  });

  it('refuses a list that would lock the administrator out, or that cannot work behind a proxy', async () => {
    const message = async (r: ReturnType<typeof security>) => Object.values((await r).json().error?.details ?? {})[0];
    expect(await message(security({ ips: [{ ip: '192.0.2.0/24' }], ipControl: true }))).toContain('lock you out');
    expect(await message(security({ ips: [{ ip: '10.0.0.0/99' }] }))).toContain('is not an IP address');
    expect(await message(security({ ips: [{ ip: '10.0.0.5' }], ipControl: true }, '10.0.0.5', { 'x-forwarded-for': '198.51.100.1' }))).toContain('ATLAS_TRUST_PROXY');
  });

  it('sends a content policy with the listed frame sources and no way to smuggle a directive in', async () => {
    const app = await buildApp({ database: (await testDb('tables')).url, seed: false, noRoutes: true });
    await app.ctx.db.prepare("INSERT INTO settings (section, value, updated_at) VALUES ('security', ?, '')").run(JSON.stringify({ frames: ['https://www.youtube.com', "https://x.io; script-src *"] }));
    const csp = String((await app.inject({ url: '/' })).headers['content-security-policy']);
    expect(csp).toContain("frame-src 'self' https://www.youtube.com");
    expect(csp).toContain("script-src 'self';");
    expect(csp).not.toContain('x.io');
    // A returning browser must get it too, or it goes on using the page it cached without one.
    const first = await app.inject({ url: '/' }), again = await app.inject({ url: '/', headers: { 'if-none-match': String(first.headers.etag) } });
    expect([again.statusCode, again.headers['content-security-policy']]).toEqual([304, csp]);
    expect((await app.inject({ url: '/assets/api.js' })).headers['x-content-type-options']).toBe('nosniff');
    await app.close();
  });

  it('checks passwords for leaks only when asked to, sending five characters of a hash', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => { calls.push(u); return new Response('0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:42\r\n'); }); // "password"
    const id = (await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/passwords', payload: { name: 'Weak', password: 'password' } })).json().id;
    const seen = async () => (await t.asAdmin({ method: 'GET', url: '/api/workspace' })).json().passwords.find((p: { id: string }) => p.id === id);
    expect([await checkSomePasswords(t.db), calls.length, 'pwned' in (await seen())]).toEqual([0, 0, false]);
    await t.asAdmin({ method: 'PUT', url: '/api/admin/settings/security', payload: { pwnedCheck: true } });
    expect((await seen()).pwned).toBeNull(); // not checked yet is not "safe"
    expect(await checkSomePasswords(t.db)).toBe(1);
    expect(calls).toEqual(['https://api.pwnedpasswords.com/range/5BAA6']);
    expect((await seen()).pwned).toBe(42);
    expect(await checkSomePasswords(t.db)).toBe(0);
    await t.asAdmin({ method: 'PUT', url: `/api/passwords/${id}`, payload: { password: 'changed' } });
    expect((await seen()).pwned).toBeNull();
  });

  it('files passwords in folders and starts processes from templates', async () => {
    const pw = (await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/passwords', payload: { name: 'A', folder: 'Network' } })).json();
    expect((await t.asAdmin({ method: 'PUT', url: `/api/passwords/${pw.id}`, payload: { username: 'x' } })).json().folder).toBe('Network');
    const tpl = await t.asAdmin({ method: 'POST', url: '/api/admin/process-templates', payload: { name: 'Offboarding', tasks: [{ name: 'Accounts', subs: ['Disable'] }] } });
    expect(tpl.statusCode).toBe(201);
    await t.asAdmin({ method: 'PUT', url: `/api/admin/process-templates/${tpl.json().id}`, payload: { ...(tpl.json() as object), name: 'Leavers' } });
    const user = await t.addUser('u@x.io');
    expect((await t.as(user, { method: 'GET', url: '/api/workspace' })).json().templates).toEqual([expect.objectContaining({ name: 'Leavers', tasks: [{ name: 'Accounts', desc: '', subs: ['Disable'] }] })]);
    expect((await t.as(user, { method: 'DELETE', url: `/api/admin/process-templates/${tpl.json().id}` })).statusCode).toBe(403);
    await t.asAdmin({ method: 'DELETE', url: `/api/admin/process-templates/${tpl.json().id}` });
    expect((await t.asAdmin({ method: 'GET', url: '/api/workspace' })).json().templates).toEqual([]);
  });
});

describe('idle sign-out and the sharing switch', () => {
  let t: TestApp;
  beforeEach(async () => { t = await makeTestApp(); });
  afterEach(async () => { await t.close(); });
  const set = (payload: object) => t.asAdmin({ method: 'PUT', url: '/api/admin/settings/security', payload });
  const idleFor = (minutes: number) => t.db.prepare('UPDATE sessions SET last_seen_at = ?').run(new Date(Date.now() - minutes * 60_000).toISOString());
  const status = async () => (await t.asAdmin({ method: 'GET', url: '/api/workspace' })).statusCode;

  it('ends a session that was not used for the chosen time, and only then', async () => {
    await idleFor(6 * 24 * 60);
    expect(await status()).toBe(200); // a week unless set otherwise
    expect((await set({ idleMinutes: 15 })).statusCode).toBe(200);
    await idleFor(14);
    expect(await status()).toBe(200);
    await idleFor(14); // the request above counted as use
    expect(await status()).toBe(200);
    await idleFor(16);
    expect([await status(), await status()]).toEqual([401, 401]);
  });

  it('refuses a time that would lock everyone out', async () => {
    expect((await set({ idleMinutes: 0 })).statusCode).toBe(400);
    expect((await set({ idleMinutes: 99999 })).statusCode).toBe(400);
  });

  it('stops new and existing links while sharing is off', async () => {
    const id = (await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/passwords', payload: { name: 'A', password: 'x' } })).json().id;
    const make = () => t.asAdmin({ method: 'POST', url: `/api/passwords/${id}/links`, payload: { kind: 'share', fields: ['password'], hours: 1 } });
    const token = (await make()).json().path.split('#')[1], look = async () => (await t.anon({ method: 'POST', url: '/api/public/link', payload: { token } })).statusCode;
    expect(await look()).toBe(200);
    await set({ sharing: false });
    expect([await look(), (await t.anon({ method: 'POST', url: '/api/public/link/open', payload: { token } })).statusCode, (await make()).statusCode]).toEqual([404, 404, 403]);
    await set({ sharing: true });
    expect(await look()).toBe(200);
  });
});

describe('layouts matched to the ones in use', () => {
  it('has the fields of the originals, and expiry dates that reach Expirations', async () => {
    const t = await makeTestApp();
    const get = async (id: string) => (await t.asAdmin({ method: 'GET', url: '/api/asset-layouts' })).json().items.find((l: { id: string }) => l.id === id);
    expect((await get('firewalls')).fields.map((f: { label: string }) => f.label)).toEqual(['Manufacturer', 'Model', 'Firmware Version', 'Serial Number', 'Management IP', 'HA Pair', 'License Expiration', 'Notes']);
    expect((await get('hyper-visor')).fields.length).toBeGreaterThan(0);
    const field = (await get('firewalls')).fields.find((f: { label: string }) => f.label === 'License Expiration');
    await t.asAdmin({ method: 'POST', url: '/api/companies/exampleco/assets', payload: { layoutId: 'firewalls', name: 'FW', fields: [{ fieldId: field.id, value: '2030-05-01' }] } });
    expect((await t.asAdmin({ method: 'GET', url: '/api/expirations' })).json().items).toContainEqual(expect.objectContaining({ assetName: 'FW', type: 'License Expiration', date: '2030-05-01' }));
    await t.close();
  });
});
