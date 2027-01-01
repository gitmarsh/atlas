/* One-time codes, password age, and share / request links. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTestApp, type TestApp } from './test-helpers.js';
import { otpCode, parseOtp } from './totp.js';

describe('one-time codes', () => {
  it('matches the RFC 6238 test vectors', () => {
    const b32 = (s: string) => { let bits = ''; for (const c of Buffer.from(s)) bits += c.toString(2).padStart(8, '0'); return (bits.match(/.{1,5}/g) ?? []).map((x) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(x.padEnd(5, '0'), 2)]).join(''); };
    const key = (n: number) => b32('1234567890'.repeat(7).slice(0, n)), at = (alg: string, n: number, t: number) => otpCode(parseOtp(`otpauth://totp/x?secret=${key(n)}&digits=8&algorithm=${alg}`)!, t * 1000).code;
    expect([at('SHA1', 20, 59), at('SHA256', 32, 59), at('SHA512', 64, 59), at('SHA1', 20, 20000000000)]).toEqual(['94287082', '46119246', '90693936', '65353130']);
    expect(otpCode(parseOtp('JBSW Y3DP EHPK 3PXP')!, 31_000)).toMatchObject({ expiresIn: 29, period: 30 });
  });
  it('refuses what is not a time-based key', () => {
    expect(['', 'short', '1890 0000 1111 8888', 'otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1', 'otpauth://totp/x', 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=99'].map(parseOtp)).toEqual([null, null, null, null, null, null]);
  });
});

describe('password links', () => {
  let t: TestApp, id: string, outsider: string;
  const as = async (token: string | null, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => {
    const o = { method, url, ...(payload ? { payload } : {}) }, r = token ? await t.as(token, o) : await t.anon(o);
    return { status: r.statusCode, text: r.body, body: r.body ? r.json() : null };
  };
  const admin = (m: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, p?: object) => as(t.token, m, url, p);
  const make = async (o: object = {}) => { const r = await admin('POST', `/api/passwords/${id}/links`, { kind: 'share', fields: ['username', 'password'], hours: 1, ...o }); return { ...r, token: String(r.body.path ?? '').split('#')[1]! }; };
  const pub = (path: string, body: object) => as(null, 'POST', `/api/public/link${path}`, body);

  beforeAll(async () => {
    t = await makeTestApp(); outsider = await t.addUser('nobody@x.io');
    id = (await admin('POST', '/api/companies/exampleco/passwords', { name: 'Router', username: 'root', password: 's3cret-value', notes: 'private note', otp: 'JBSWY3DPEHPK3PXP' })).body.id;
  });
  afterAll(async () => { await t.close(); });

  it('stores the one-time key encrypted and only ever returns codes', async () => {
    const r = await admin('GET', `/api/passwords/${id}`);
    expect(r.body).toMatchObject({ hasOtp: true, hasPassword: true });
    expect((await admin('GET', `/api/passwords/${id}/otp`)).body.code).toMatch(/^\d{6}$/);
    expect(r.text + (await admin('GET', '/api/workspace')).text + JSON.stringify(await t.db.prepare('SELECT * FROM passwords').all())).not.toContain('JBSWY3DP');
    expect((await admin('PUT', `/api/passwords/${id}`, { otp: 'nope' })).status).toBe(400);
    expect((await as(outsider, 'GET', `/api/passwords/${id}/otp`)).status).toBe(404);
  });

  it('dates a password change, and nothing else', async () => {
    const at = async () => (await admin('GET', `/api/passwords/${id}`)).body.passwordChanged;
    await t.db.prepare("UPDATE passwords SET password_changed_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(id);
    await admin('PUT', `/api/passwords/${id}`, { notes: 'private note', password: 's3cret-value' });
    expect(await at()).toBe('2020-01-01T00:00:00.000Z');
    await admin('PUT', `/api/passwords/${id}`, { password: 's3cret-new' });
    expect((await at()) > '2026').toBe(true);
  });

  it('shares the chosen fields once, and a preview does not use the link up', async () => {
    const { token, body } = await make({ message: 'For Monday' });
    expect(body.path).toMatch(/^\/share\.html#[\w-]{43}$/);
    for (let i = 0; i < 2; i++) expect((await pub('', { token })).body).toMatchObject({ kind: 'share', fields: ['username', 'password'], message: 'For Monday', from: 'Marshall Hearn' });
    expect((await pub('', { token })).text).not.toMatch(/Router|s3cret|private/);
    const opened = await pub('/open', { token });
    expect(opened.body).toEqual({ name: 'Router', values: { username: 'root', password: 's3cret-new' } });
    expect([(await pub('/open', { token })).status, (await pub('', { token })).status]).toEqual([404, 404]);
    expect((await admin('GET', '/api/activity?action=viewed%20through%20a%20share%20link')).body.items).toHaveLength(1);
    expect(JSON.stringify(await t.db.prepare('SELECT * FROM password_shares').all())).not.toContain(token);
  });

  it('gives the same answer for unknown, expired, deleted and wrong-kind links', async () => {
    const expired = await make(), deleted = await make(), request = await make({ kind: 'request' });
    await t.db.prepare("UPDATE password_shares SET expires_at = '2020-01-01' WHERE id = ?").run(expired.body.id);
    await admin('DELETE', `/api/passwords/${id}/links/${deleted.body.id}`);
    const answers = await Promise.all([expired.token, deleted.token, request.token, 'x'.repeat(43)].map((token) => pub('/open', { token })));
    expect(new Set(answers.map((a) => a.text)).size).toBe(1);
    expect(answers[0]!.status).toBe(404);
  });

  it('keeps a received login apart until someone with access accepts it', async () => {
    const { token, body } = await make({ kind: 'request', fields: ['username', 'password', 'otp'] });
    expect((await pub('', { token })).body).toMatchObject({ kind: 'request', name: 'Router' });
    expect((await pub('/submit', { token, otp: 'bad' })).status).toBe(400);
    expect((await pub('/submit', { token })).status).toBe(400);
    expect((await pub('/submit', { token, username: 'vendor', password: 'from-outside', notes: 'not asked for' })).status).toBe(200);
    expect((await pub('/submit', { token, password: 'again' })).status).toBe(404);
    expect((await admin('GET', `/api/passwords/${id}/reveal`)).body.password).toBe('s3cret-new');
    expect((await admin('GET', '/api/workspace')).body.passwords.find((p: { id: string }) => p.id === id).received).toBe(true);
    expect(JSON.stringify(await t.db.prepare('SELECT * FROM password_shares').all())).not.toContain('from-outside');
    // An unread answer outlives the link's expiry.
    await t.db.prepare("UPDATE password_shares SET expires_at = '2020-01-01' WHERE id = ?").run(body.id);
    await admin('GET', `/api/passwords/${id}/links`);
    expect((await as(outsider, 'GET', `/api/passwords/${id}/links/${body.id}/submission`)).status).toBe(404);
    expect((await admin('GET', `/api/passwords/${id}/links/${body.id}/submission`)).body).toEqual({ username: 'vendor', password: 'from-outside' });
  });

  it('needs password access to manage links, and drops them with the password', async () => {
    expect((await as(outsider, 'GET', `/api/passwords/${id}/links`)).status).toBe(404);
    expect((await as(outsider, 'POST', `/api/passwords/${id}/links`, { kind: 'share', fields: ['password'], hours: 1 })).status).toBe(404);
    expect((await as(null, 'GET', `/api/passwords/${id}/links`)).status).toBe(401);
    expect((await make({ hours: 9999 })).status).toBe(400);
    const { token } = await make();
    await admin('DELETE', `/api/passwords/${id}`);
    expect((await pub('/open', { token })).status).toBe(404);
  });
});
