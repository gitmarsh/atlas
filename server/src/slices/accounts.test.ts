/* Two-factor sign-in, single sign-on, slowing down guesses, and the profile. */
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkIdToken } from '../identity/oidc.js';
import { Throttle } from '../identity/throttle.js';
import * as twoFactor from '../identity/two-factor.js';
import { otpCode, parseOtp } from './totp.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

const EMAIL = 'admin@ariat.local', PASSWORD = 'atlas-dev';
let t: TestApp;
beforeEach(async () => { t = await makeTestApp(); });
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });

const login = (payload: object = {}, remoteAddress = '10.0.0.1') => t.app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress, payload: { email: EMAIL, password: PASSWORD, ...payload } });
const post = (url: string, payload: object = {}) => t.asAdmin({ method: 'POST', url, payload });
const put = (url: string, payload: object) => t.asAdmin({ method: 'PUT', url, payload });
const error = (r: { json: () => any }) => r.json().error;
const adminId = async () => (await t.db.prepare('SELECT id FROM users WHERE email = ?').get(EMAIL) as { id: string }).id;
/** A code for `steps` half minutes from now. */
const code = (secret: string, steps = 0) => otpCode(parseOtp(secret)!, Date.now() + steps * 30_000).code;
async function turnOn(): Promise<{ secret: string; recoveryCodes: string[] }> {
  const { secret } = (await post('/api/auth/2fa/setup', { password: PASSWORD })).json();
  return { secret, recoveryCodes: (await post('/api/auth/2fa/enable', { code: code(secret, -1) })).json().recoveryCodes };
}

describe('two-factor sign-in', () => {
  it('needs the password to set up and a right code to turn on, and stores the key encrypted', async () => {
    expect(error(await post('/api/auth/2fa/setup', { password: 'nope' })).details.password).toBe('Wrong current password');
    const s = (await post('/api/auth/2fa/setup', { password: PASSWORD })).json();
    expect(s.uri).toBe(`otpauth://totp/Atlas%3Aadmin%40ariat.local?secret=${s.secret}&issuer=Atlas`);
    expect((await t.db.prepare('SELECT totp_secret FROM users WHERE id = ?').get(await adminId()) as { totp_secret: string }).totp_secret).not.toContain(s.secret);
    expect((await post('/api/auth/2fa/enable', { code: '000000' })).statusCode).toBe(400);
    expect((await login()).statusCode).toBe(200); // not on yet
    const on = (await post('/api/auth/2fa/enable', { code: code(s.secret) })).json();
    expect(on.recoveryCodes).toHaveLength(10);
    expect((await post('/api/auth/2fa/setup', { password: PASSWORD })).statusCode).toBe(409);
  });

  it('asks for the code after the password, takes each code once, and says nothing about it to a guesser', async () => {
    const { secret } = await turnOn();
    expect([error(await login({ password: 'wrong' })).code, error(await login()).code]).toEqual(['invalid_credentials', 'otp_required']);
    const c = code(secret);
    expect((await login({ code: ` ${c.slice(0, 3)} ${c.slice(3)}` })).statusCode).toBe(200);
    expect(error(await login({ code: c })).code).toBe('otp_wrong');
    expect(await twoFactor.verify(t.db, await adminId(), code(secret, 5))).toBeNull();
  });

  it('lets a recovery code in once', async () => {
    const { recoveryCodes } = await turnOn();
    expect((await login({ code: recoveryCodes[3]!.toLowerCase() })).statusCode).toBe(200);
    expect(error(await login({ code: recoveryCodes[3] })).code).toBe('otp_wrong');
    expect((await t.asAdmin({ url: '/api/auth/me' })).json().user).toMatchObject({ twoFactor: true, recoveryLeft: 9 });
    const fresh = (await post('/api/auth/2fa/recovery-codes', { password: PASSWORD })).json().recoveryCodes;
    expect([error(await login({ code: recoveryCodes[4] })).code, (await login({ code: fresh[0] })).statusCode]).toEqual(['otp_wrong', 200]);
  });

  it('ends other sessions when it is turned on, and can be turned off with the password', async () => {
    const other = (await login()).json().token;
    await turnOn();
    expect((await t.as(other, { url: '/api/auth/me' })).statusCode).toBe(401);
    expect((await t.asAdmin({ url: '/api/auth/me' })).statusCode).toBe(200);
    expect((await post('/api/auth/2fa/disable', { password: 'nope' })).statusCode).toBe(400);
    expect((await post('/api/auth/2fa/disable', { password: PASSWORD })).statusCode).toBe(200);
    expect((await login()).statusCode).toBe(200);
  });

  it('can be required: whoever has none may only set it up', async () => {
    expect(error(await put('/api/admin/settings/security', { require2fa: true })).details.require2fa).toContain('your own account first');
    await turnOn();
    await post('/api/admin/users', { name: 'Dana', email: 'dana@ariat.local', password: 'dana-password' });
    const before = (await login({ email: 'dana@ariat.local', password: 'dana-password' })).json();
    expect([before.setUpTwoFactor, (await t.as(before.token, { url: '/api/workspace' })).statusCode]).toEqual([false, 200]);
    expect((await put('/api/admin/settings/security', { require2fa: true })).statusCode).toBe(200);
    expect((await t.asAdmin({ url: '/api/workspace' })).statusCode).toBe(200);
    expect(error(await t.as(before.token, { url: '/api/workspace' })).code).toBe('two_factor_required');
    const dana = (await login({ email: 'dana@ariat.local', password: 'dana-password' })).json(), as = (url: string, payload: object) => t.as(dana.token, { method: 'POST', url, payload });
    expect(dana.setUpTwoFactor).toBe(true);
    const { secret } = (await as('/api/auth/2fa/setup', { password: 'dana-password' })).json();
    await as('/api/auth/2fa/enable', { code: code(secret) });
    expect((await t.as(dana.token, { url: '/api/workspace' })).statusCode).toBe(200);
    expect((await as('/api/auth/2fa/disable', { password: 'dana-password' })).statusCode).toBe(403);
    // Lost the phone: an administrator resets it, which signs Dana out.
    const id = (await t.db.prepare("SELECT id FROM users WHERE email = 'dana@ariat.local'").get() as { id: string }).id;
    expect((await t.as(dana.token, { method: 'DELETE', url: `/api/admin/users/${id}/2fa` })).statusCode).toBe(403);
    expect((await t.asAdmin({ method: 'DELETE', url: `/api/admin/users/${id}/2fa` })).statusCode).toBe(200);
    expect((await t.as(dana.token, { url: '/api/auth/me' })).statusCode).toBe(401);
    expect((await login({ email: 'dana@ariat.local', password: 'dana-password' })).json().setUpTwoFactor).toBe(true);
  });
});

describe('guessing', () => {
  it('has to wait after five wrong passwords, longer each time, and only there', async () => {
    for (let i = 0; i < 5; i++) expect((await login({ password: `guess-${i}` })).statusCode).toBe(401);
    const blocked = await login();
    expect([blocked.statusCode, error(blocked).message]).toEqual([429, 'Too many wrong attempts. Try again in 1 minute']);
    expect((await login({}, '10.0.0.2')).statusCode).toBe(200); // the owner, elsewhere
  });
  it('doubles up to fifteen minutes, forgets after success or an hour, and slows down a spread-out attack', () => {
    let now = 0;
    const th = new Throttle(() => now), waits: number[] = [];
    const wait = (ip: string) => { try { th.check('a', ip); return 0; } catch (e) { return Number(/\d+/.exec((e as Error).message)![0]); } };
    for (let i = 0; i < 10; i++) { th.fail('a', 'x'); const w = wait('x'); waits.push(w); now += w * 60_000; }
    expect(waits).toEqual([0, 0, 0, 0, 1, 2, 4, 8, 15, 15]);
    th.clear('a', 'x'); th.fail('a', 'x'); expect(wait('x')).toBe(0);
    for (let i = 0; i < 30; i++) th.fail('a', `ip${i}`);
    expect(wait('new')).toBeGreaterThan(0);
    now += 3700_000; expect(wait('new')).toBe(0);
  });
  it('counts wrong codes too', async () => {
    await turnOn();
    for (let i = 0; i < 5; i++) await login({ code: '000000' });
    expect((await login({ code: '000000' })).statusCode).toBe(429);
  });
});

describe('profile', () => {
  it('changes name and time zone freely, the address only with the password', async () => {
    expect((await put('/api/auth/profile', { name: 'M. Hearn', timezone: 'America/Chicago' })).json().user).toMatchObject({ name: 'M. Hearn', timezone: 'America/Chicago' });
    expect((await put('/api/auth/profile', { name: 'M. Hearn', timezone: 'Mars/Base' })).statusCode).toBe(400);
    expect((await put('/api/auth/profile', { name: 'M. Hearn', email: 'new@ariat.local' })).statusCode).toBe(400);
    await post('/api/admin/users', { name: 'Dana', email: 'dana@ariat.local' });
    expect((await put('/api/auth/profile', { name: 'M. Hearn', email: 'DANA@ariat.local', password: PASSWORD })).statusCode).toBe(409);
    expect((await put('/api/auth/profile', { name: 'M. Hearn', email: 'New@ariat.local', password: PASSWORD })).json().user.email).toBe('new@ariat.local');
    expect((await login({ email: 'new@ariat.local' })).statusCode).toBe(200);
    expect((await t.asAdmin({ url: '/api/workspace' })).json().user.timezone).toBe('America/Chicago');
  });
  it('keeps a picture, but only a real one', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest')]);
    const { user } = (await put('/api/auth/avatar', { image: `data:image/png;base64,${png.toString('base64')}` })).json();
    const got = await t.asAdmin({ url: user.avatar });
    expect([got.headers['content-type'], got.rawPayload.equals(png)]).toEqual(['image/png', true]);
    expect((await t.anon({ url: user.avatar })).statusCode).toBe(401);
    expect(Object.keys((await t.asAdmin({ url: '/api/workspace' })).json().avatars)).toEqual([user.name]);
    expect((await put('/api/auth/avatar', { image: `data:image/png;base64,${Buffer.from('<svg onload=x>').toString('base64')}` })).statusCode).toBe(400);
    expect((await put('/api/auth/avatar', { image: '' })).json().user.avatar).toBeNull();
  });
});

/* ---------- a stand-in identity provider ---------- */

const ISSUER = 'https://id.example/app/atlas/', CLIENT = 'atlas-client';
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }), stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(claims: object, key: KeyObject = rsa.privateKey, head: object = { alg: 'RS256', kid: 'k1' }): string {
  const body = `${b64(head)}.${b64(claims)}`;
  return `${body}.${sign('sha256', Buffer.from(body), key).toString('base64url')}`;
}
const jwks = { keys: [{ ...rsa.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }] };
const claims = (nonce: string, more: object = {}) => ({ iss: ISSUER, aud: CLIENT, sub: 'user-1', nonce, iat: Date.now() / 1000, exp: Date.now() / 1000 + 300, email: EMAIL, email_verified: true, name: 'Marshall', ...more });

describe('single sign-on', () => {
  let more: object, exchanged: { headers: Record<string, string>; form: URLSearchParams }[];
  let challenge = '', nonce = '';
  beforeEach(() => {
    more = {}; exchanged = [];
    vi.stubGlobal('fetch', async (u: URL | string, init: { headers: Record<string, string>; body?: string }) => {
      const url = String(u), json = (o: unknown) => new Response(JSON.stringify(o));
      if (url === `${ISSUER}.well-known/openid-configuration`) return json({ issuer: ISSUER, authorization_endpoint: 'https://id.example/authorize?tenant=1', token_endpoint: 'https://id.example/token', jwks_uri: 'https://id.example/jwks' });
      if (url === 'https://id.example/jwks') return json(jwks);
      if (url === 'https://id.example/token') {
        const form = new URLSearchParams(init.body);
        exchanged.push({ headers: init.headers, form });
        // The provider's side of PKCE.
        if (createHash('sha256').update(form.get('code_verifier')!).digest('base64url') !== challenge) return new Response('{"error":"invalid_grant"}', { status: 400 });
        return json({ id_token: jwt(claims(nonce, more)) });
      }
      return new Response('', { status: 404 });
    });
  });
  const configure = (extra: object = {}) => put('/api/admin/sso', { enabled: true, label: 'Authentik', issuer: ISSUER, clientId: CLIENT, clientSecret: 's3cret+/', publicUrl: 'https://atlas.example/', ...extra });
  async function start() {
    const r = await t.anon({ url: '/api/auth/sso/start' }), url = new URL(String(r.headers.location));
    challenge = url.searchParams.get('code_challenge')!; nonce = url.searchParams.get('nonce')!;
    return { url, state: url.searchParams.get('state')!, cookie: r.cookies.find((c) => c.name === 'atlas_sso')! };
  }
  async function signIn(cookie?: string) {
    const s = await start();
    return t.app.inject({ url: `/api/auth/sso/callback?code=abc&state=${s.state}`, cookies: { atlas_sso: cookie ?? s.cookie.value } });
  }

  it('is off until it is set up, and never shows the secret', async () => {
    expect([(await t.anon({ url: '/api/auth/sso/start' })).statusCode, (await t.anon({ url: '/api/meta' })).json().sso]).toEqual([404, null]);
    expect(error(await put('/api/admin/sso', { enabled: true })).details).toMatchObject({ issuer: 'Enter the issuer', clientSecret: 'Enter the client secret' });
    expect(error(await configure({ issuer: 'https://wrong.example' })).details.issuer).toContain('404');
    const ok = await configure();
    expect(ok.json()).toMatchObject({ enabled: true, hasSecret: true, callback: 'https://atlas.example/api/auth/sso/callback' });
    expect(ok.body + (await t.asAdmin({ url: '/api/workspace' })).body + JSON.stringify(await t.db.prepare('SELECT value FROM settings').all())).not.toContain('s3cret');
    expect((await t.anon({ url: '/api/meta' })).json().sso).toBe('Authentik');
    // Pointing it at another provider does not hand that one the old secret.
    expect((await put('/api/admin/sso', { enabled: false, issuer: 'https://evil.example' })).json().hasSecret).toBe(false);
    expect((await t.as(await t.addUser('u@ariat.local'), { url: '/api/admin/sso' })).statusCode).toBe(403);
  });

  it('signs in the person with the same verified address and remembers the link', async () => {
    await configure();
    const { url } = await start();
    expect([url.origin + url.pathname, url.searchParams.get('tenant'), url.searchParams.get('redirect_uri')]).toEqual(['https://id.example/authorize', '1', 'https://atlas.example/api/auth/sso/callback']);
    const r = await signIn(), session = r.cookies.find((c) => c.name === 'atlas_session')!;
    expect([r.headers.location, (await t.as(session.value, { url: '/api/auth/me' })).json().user]).toMatchObject(['/#/login?sso=ok', { email: EMAIL, sso: true }]);
    expect(Buffer.from(exchanged[0]!.headers.Authorization!.slice(6), 'base64').toString()).toBe('atlas-client:s3cret%2B%2F');
    more = { email: 'renamed@ariat.local' }; // linked by subject now
    expect((await signIn()).headers.location).toBe('/#/login?sso=ok');
    more = { sub: 'someone-else' }; // same address, other person
    expect((await signIn()).headers.location).toBe('/#/login?sso=unknown_user');
  });

  it('refuses unverified addresses, unknown people, another browser and a replayed answer', async () => {
    await configure();
    more = { email_verified: false };
    expect((await signIn()).headers.location).toBe('/#/login?sso=email');
    await configure({ trustEmail: true });
    expect((await signIn()).headers.location).toBe('/#/login?sso=ok');
    more = { sub: 'user-2', email: 'lee@ariat.local' };
    expect((await signIn()).headers.location).toBe('/#/login?sso=unknown_user');
    await configure({ autoCreate: true });
    expect((await signIn()).headers.location).toBe('/#/login?sso=ok');
    expect(await t.db.prepare("SELECT role, password_hash FROM users WHERE email = 'lee@ariat.local'").get()).toEqual({ role: 'user', password_hash: '!' });
    expect((await signIn('another-browser')).headers.location).toBe('/#/login?sso=expired');
    const s = await start(), again = () => t.app.inject({ url: `/api/auth/sso/callback?code=abc&state=${s.state}`, cookies: { atlas_sso: s.cookie.value } });
    expect([(await again()).headers.location, (await again()).headers.location]).toEqual(['/#/login?sso=ok', '/#/login?sso=expired']);
  });

  it('can be the only way in for everyone but administrators, and stands in for two-factor', async () => {
    await configure({ only: true, autoCreate: true });
    await post('/api/admin/users', { name: 'Dana', email: 'dana@ariat.local', password: 'dana-password' });
    expect(error(await login({ email: 'dana@ariat.local', password: 'dana-password' })).message).toBe('Use Authentik to sign in');
    expect((await login()).statusCode).toBe(200);
    await turnOn(); await put('/api/admin/settings/security', { require2fa: true });
    more = { sub: 'user-3', email: 'kim@ariat.local' };
    const session = (await signIn()).cookies.find((c) => c.name === 'atlas_session')!;
    expect((await t.as(session.value, { url: '/api/workspace' })).statusCode).toBe(200);
  });

  it('checks every part of the ID token', () => {
    const want = { issuer: ISSUER, clientId: CLIENT, nonce: 'n' }, why = (token: string) => { try { checkIdToken(token, jwks.keys, want); return 'accepted'; } catch (e) { return (e as Error).message; } };
    const ok = jwt(claims('n')), [h, , sig] = ok.split('.');
    expect(why(ok)).toBe('accepted');
    expect(why(jwt(claims('n'), stranger.privateKey))).toBe('The signature does not match');
    expect(why(`${h}.${b64(claims('n', { email: 'x@y.z' }))}.${sig}`)).toBe('The signature does not match');
    expect(why(`${b64({ alg: 'none' })}.${b64(claims('n'))}.`)).toBe('Malformed ID token');
    expect(why(jwt(claims('n'), rsa.privateKey, { alg: 'HS256', kid: 'k1' }))).toBe('Unsupported signature HS256');
    expect(why(jwt(claims('other')))).toBe('Wrong nonce');
    expect(why(jwt(claims('n', { iss: 'https://evil.example/' })))).toBe('Wrong issuer');
    expect(why(jwt(claims('n', { aud: 'other' })))).toBe('Meant for another application');
    expect(why(jwt(claims('n', { aud: [CLIENT, 'other'] })))).toBe('Meant for another application');
    expect(why(jwt(claims('n', { exp: Date.now() / 1000 - 600 })))).toBe('Expired, or the clocks differ');
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }), body = `${b64({ alg: 'ES256' })}.${b64(claims('n'))}`;
    const es = `${body}.${sign('sha256', Buffer.from(body), { key: ec.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
    expect(checkIdToken(es, [ec.publicKey.export({ format: 'jwk' })], want).sub).toBe('user-1');
  });
});
