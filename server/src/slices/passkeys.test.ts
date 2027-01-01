/* Passkeys, with an authenticator made of node:crypto. */
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Challenges } from '../identity/passkeys.js';
import { saveSettings } from '../identity/shared.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

const EMAIL = 'admin@ariat.local', PASSWORD = 'atlas-dev', ORIGIN = 'http://localhost:4000', BASE = '/api/auth/passkeys';
let t: TestApp;
beforeEach(async () => { t = await makeTestApp(); });
afterEach(async () => { await t.close(); });

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest();
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');
/** Just enough CBOR: integers, bytes, texts and maps. */
function cbor(v: number | string | Buffer | Map<number | string, unknown>): Buffer {
  const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
  if (typeof v === 'number') return v < 0 ? head(1, -1 - v) : head(0, v);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x as number)])]);
}

interface Twist { origin?: string; rpId?: string; verified?: boolean; challenge?: string; userHandle?: string }
class Device {
  id: Buffer; count = 0; user = '';
  private keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  constructor(idLength = 32) { this.id = randomBytes(idLength); }
  private parts(type: string, challenge: string, o: Twist, attested = Buffer.alloc(0)) {
    const counter = Buffer.alloc(4); counter.writeUInt32BE(this.count);
    return {
      client: Buffer.from(JSON.stringify({ type, challenge: o.challenge ?? challenge, origin: o.origin ?? ORIGIN, crossOrigin: false })),
      data: Buffer.concat([sha(o.rpId ?? 'localhost'), Buffer.from([0x01 | (o.verified === false ? 0 : 0x04) | (attested.length ? 0x40 : 0)]), counter, attested]),
    };
  }
  create(options: { challenge: string; user: { id: string } }, o: Twist = {}) {
    this.user = options.user.id;
    const k = this.keys.publicKey.export({ format: 'jwk' }), bytes = (s?: string) => Buffer.from(s!, 'base64url'), size = Buffer.from([this.id.length >> 8, this.id.length & 255]);
    const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, bytes(k.x)], [-3, bytes(k.y)]]));
    const { client, data } = this.parts('webauthn.create', options.challenge, o, Buffer.concat([Buffer.alloc(16), size, this.id, cose]));
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(client), attestationObject: b64(cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', data]]))), transports: ['internal'] } };
  }
  get(options: { challenge: string }, o: Twist = {}) {
    this.count++;
    const { client, data } = this.parts('webauthn.get', options.challenge, o);
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(sign('sha256', Buffer.concat([data, sha(client)]), this.keys.privateKey)), userHandle: o.userHandle ?? this.user } };
  }
}

/** One browser: its session and the cookie with the challenge. */
function browser(session = '', origin = ORIGIN) {
  const jar: Record<string, string> = session ? { atlas_session: session } : {};
  return {
    jar,
    async send(method: 'POST' | 'DELETE' | 'GET' | 'PUT', url: string, payload?: object) {
      const r = await t.app.inject({ method, url, payload, cookies: jar, headers: { origin, host: 'localhost:4000' } });
      for (const c of r.cookies) if (c.value) jar[c.name] = c.value; else delete jar[c.name];
      return r;
    },
  };
}
type Browser = ReturnType<typeof browser>;
const admin = () => browser(t.token);
const adminId = async () => ((await t.db.prepare('SELECT id FROM users WHERE email = ?').get(EMAIL)) as { id: string }).id;
async function add(b: Browser, d: Device, o: Twist = {}, password = PASSWORD) {
  const options = await b.send('POST', `${BASE}/options`, { password });
  return options.statusCode === 200 ? b.send('POST', BASE, { name: 'Laptop', response: d.create(options.json(), o) }) : options;
}
async function signIn(d: Device, o: Twist = {}, extra: object = {}, b = browser()) {
  const options = (await b.send('POST', `${BASE}/login/options`, {})).json();
  return b.send('POST', `${BASE}/login`, { response: d.get(options, o), ...extra });
}

describe('adding a passkey', () => {
  it('needs the password, and then signs in without one', async () => {
    const d = new Device(), b = admin();
    expect((await t.anon({ url: '/api/meta' })).json().passkeys).toBe(false);
    expect((await add(b, d, {}, 'nope')).json().error.details.password).toBe('Wrong current password');
    const r = await add(b, d);
    expect([r.statusCode, r.json().user.passkeys]).toMatchObject([201, [{ name: 'Laptop', synced: false, last: null }]]);
    expect((await t.anon({ url: '/api/meta' })).json().passkeys).toBe(true);
    const other = browser(), inside = await signIn(d, {}, {}, other);
    expect([inside.statusCode, inside.json().user.email]).toEqual([200, EMAIL]);
    expect((await other.send('GET', '/api/workspace')).statusCode).toBe(200);
    expect((await other.send('GET', '/api/auth/me')).json().user.passkeys[0].last).not.toBeNull();
  });

  it('is for signed-in people, asks the device to check the person, and names the passkeys there are', async () => {
    expect((await browser().send('POST', `${BASE}/options`, { password: PASSWORD })).statusCode).toBe(401);
    const b = admin(), d = new Device(); await add(b, d);
    const o = (await b.send('POST', `${BASE}/options`, { password: PASSWORD })).json();
    expect(o).toMatchObject({ rp: { id: 'localhost' }, attestation: 'none', authenticatorSelection: { residentKey: 'required', userVerification: 'required' }, excludeCredentials: [{ id: b64(d.id) }] });
    expect((await add(b, d)).statusCode).toBe(409);
  });

  it('refuses an answer from elsewhere, without a check of the person, or used before', async () => {
    const b = admin();
    for (const o of [{ origin: 'https://evil.example' }, { rpId: 'evil.example' }, { verified: false }, { challenge: b64(randomBytes(32)) }]) expect([o, (await add(b, new Device(), o)).statusCode]).toEqual([o, 400]);
    const options = (await b.send('POST', `${BASE}/options`, { password: PASSWORD })).json(), cookie = b.jar.atlas_passkey!;
    expect((await b.send('POST', BASE, { name: 'a', response: new Device().create(options) })).statusCode).toBe(201);
    b.jar.atlas_passkey = cookie;
    expect((await b.send('POST', BASE, { name: 'b', response: new Device().create(options) })).statusCode).toBe(400);
  });

  it('is not for accounts that sign in at a provider', async () => {
    const r = await browser(await t.addUser('sso@example.com')).send('POST', `${BASE}/options`, { password: 'x' });
    expect([r.statusCode, r.json().error.message]).toEqual([400, 'You sign in with single sign-on, which has passkeys of its own']);
  });
});

describe('signing in with a passkey', () => {
  it('refuses everything that is off', async () => {
    const d = new Device(); await add(admin(), d);
    const twists: Twist[] = [{ origin: 'https://evil.example' }, { rpId: 'evil.example' }, { verified: false }, { challenge: b64(randomBytes(32)) }, { userHandle: b64('usr_other') }, { userHandle: '' }];
    for (const o of twists) expect([o, (await signIn(d, o)).statusCode]).toEqual([o, 401]);
    expect((await signIn(new Device())).json().error.code).toBe('passkey_refused');
    const forged = new Device(); forged.id = d.id; forged.user = d.user; forged.count = 50; // the right id, another key
    expect((await signIn(forged)).statusCode).toBe(401);
    expect((await signIn(d)).statusCode).toBe(200);
  });

  it('takes an answer once, only in the browser that asked, and not for the other purpose', async () => {
    const d = new Device(), a = admin(); await add(a, d);
    const b = browser(), options = (await b.send('POST', `${BASE}/login/options`, {})).json(), cookie = b.jar.atlas_passkey!, payload = { response: d.get(options) };
    expect((await browser().send('POST', `${BASE}/login`, payload)).statusCode).toBe(400);
    expect((await b.send('POST', `${BASE}/login`, payload)).statusCode).toBe(200);
    b.jar.atlas_passkey = cookie;
    expect((await b.send('POST', `${BASE}/login`, payload)).statusCode).toBe(400);
    const adding = (await a.send('POST', `${BASE}/options`, { password: PASSWORD })).json();
    expect((await a.send('POST', `${BASE}/login`, { response: d.get(adding) })).statusCode).toBe(400);
  });

  it('takes one of two that come with the same answer at the same moment', async () => {
    const d = new Device(); await add(admin(), d);
    const b = browser(), options = (await b.send('POST', `${BASE}/login/options`, {})).json(), payload = { response: d.get(options) };
    const r = await Promise.all([b.send('POST', `${BASE}/login`, payload), b.send('POST', `${BASE}/login`, payload)]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 400]);
  });

  it('notices a copied key by its counter', async () => {
    const d = new Device(); await add(admin(), d);
    d.count = 5; expect((await signIn(d)).statusCode).toBe(200);
    d.count = 3; expect((await signIn(d)).statusCode).toBe(401);
  });

  it('counts as two factors', async () => {
    const d = new Device(); await add(admin(), d);
    await t.db.prepare('UPDATE users SET totp_enabled = 1').run();
    expect((await t.anon({ method: 'POST', url: '/api/auth/login', payload: { email: EMAIL, password: PASSWORD } })).json().error.code).toBe('otp_required');
    expect((await signIn(d)).statusCode).toBe(200);
    await t.db.prepare('UPDATE users SET totp_enabled = 0').run(); await saveSettings(t.db, 'security', { require2fa: true }, null);
    const b = browser(); await signIn(d, {}, {}, b);
    expect([(await t.asAdmin({ url: '/api/workspace' })).statusCode, (await b.send('GET', '/api/workspace')).statusCode]).toEqual([403, 200]);
  });

  it('keeps to single sign-on where that is a must, and to the person who was there before', async () => {
    const d = new Device(); await add(admin(), d);
    expect((await signIn(d, {}, { email: 'dana@example.com' })).statusCode).toBe(401);
    expect((await signIn(d, {}, { email: EMAIL })).statusCode).toBe(200);
    await saveSettings(t.db, 'sso', { enabled: true, only: true, label: 'Entra' }, null);
    expect((await signIn(d)).statusCode).toBe(200); // administrators keep a way in
    await t.db.prepare("UPDATE users SET role = 'user' WHERE id = ?").run(await adminId());
    expect((await signIn(d)).json().error.code).toBe('sso_only');
  });
});

describe('removing passkeys', () => {
  it('works for one’s own, also with a very long id', async () => {
    const d = new Device(400), b = admin(); await add(b, d);
    const url = `${BASE}?id=${b64(d.id)}`;
    expect((await browser(await t.addUser('dana@example.com')).send('DELETE', url)).statusCode).toBe(404);
    expect((await b.send('DELETE', url)).json().user.passkeys).toEqual([]);
    expect((await signIn(d)).statusCode).toBe(401);
  });

  it('happens with a two-factor reset and with the account', async () => {
    const left = async () => ((await t.db.prepare('SELECT COUNT(*) AS n FROM passkeys').get()) as { n: number }).n;
    await add(admin(), new Device());
    expect((await t.asAdmin({ url: '/api/workspace' })).json().users.find((u: { email: string }) => u.email === EMAIL).passkeys).toBe(1);
    await t.asAdmin({ method: 'DELETE', url: `/api/admin/users/${await adminId()}/2fa` }); expect(await left()).toBe(0);
    const { id } = (await t.asAdmin({ method: 'POST', url: '/api/admin/users', payload: { name: 'Dana', email: 'dana@example.com', password: 'dana-password' } })).json();
    const b = browser(); await b.send('POST', '/api/auth/login', { email: 'dana@example.com', password: 'dana-password' });
    await add(b, new Device(), {}, 'dana-password'); expect(await left()).toBe(1);
    await t.asAdmin({ method: 'DELETE', url: `/api/admin/users/${id}` }); expect(await left()).toBe(0);
  });
});

describe('the address', () => {
  const options = (origin: string, host: string) => t.anon({ method: 'POST', url: `${BASE}/login/options`, payload: {}, headers: { origin, host } });
  it('is the one of the page, or the one that is set', async () => {
    expect((await options('http://atlas.test', 'atlas.test')).json().rpId).toBe('atlas.test');
    expect((await options('https://evil.example', 'atlas.test')).statusCode).toBe(400);
    expect((await options('http://10.0.0.5:4000', '10.0.0.5:4000')).json().error.message).toContain('IP address');
    expect((await options('http://[::1]:4000', '[::1]:4000')).statusCode).toBe(400);
    await saveSettings(t.db, 'general', { publicUrl: 'https://atlas.example.com/' }, null);
    expect((await options('https://atlas.example.com', 'internal:4000')).json().rpId).toBe('atlas.example.com');
    expect((await options('http://atlas.test', 'atlas.test')).json().error.message).toBe('Passkeys work only at https://atlas.example.com. Open Atlas there');
  });
});

it('challenges run out, belong to one person, and a flood drops the oldest', () => {
  let now = 0;
  const c = new Challenges(() => now), a = c.add('a', 'u1');
  expect(() => c.take(a, 'u2')).toThrow(); expect(() => c.take(a, 'u1')).toThrow();
  const b = c.add('b', null); now += 5 * 60_000; expect(() => c.take(b, null)).toThrow();
  const first = c.add('first', null), rest = Array.from({ length: 10_000 }, (_, i) => c.add(String(i), null));
  expect(() => c.take(first, null)).toThrow(); expect(c.take(rest.at(-1), null)).toBe('9999');
});
