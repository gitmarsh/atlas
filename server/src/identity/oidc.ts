/* Single sign-on with OpenID Connect: authorization code flow with PKCE, state and nonce. The ID token is checked
   against the provider's published keys. Tested with Authentik-, Keycloak- and Entra-style providers in mind. */
import { createHash, createPublicKey, randomBytes, verify as verifySignature, constants, type JsonWebKey } from 'node:crypto';
import { getSettings, saveSettings } from './shared.js';
import type { DB } from '../db.js';
import { decryptSecret } from '../slices/crypto.js';
import { fetchJson } from '../integrations/http.js';

export interface SsoSettings {
  enabled: boolean;
  /** Text on the sign-in button. */
  label: string;
  issuer: string;
  clientId: string;
  /** Encrypted. */
  clientSecret: string;
  /** The address people open Atlas with; the provider sends them back there. */
  publicUrl: string;
  /** Make an account at the first sign-in of somebody Atlas does not know. */
  autoCreate: boolean;
  /** Link by email even if the provider does not say that it verified the address. */
  trustEmail: boolean;
  /** Everyone except administrators has to use single sign-on. */
  only: boolean;
}
export const SSO_DEFAULTS: SsoSettings = { enabled: false, label: 'single sign-on', issuer: '', clientId: '', clientSecret: '', publicUrl: '', autoCreate: false, trustEmail: false, only: false };
/** The public address is shared with email and kept in the general settings. */
export const ssoSettings = async (db: DB): Promise<SsoSettings> => ({ ...SSO_DEFAULTS, ...await getSettings<Partial<SsoSettings>>(db, 'sso'), publicUrl: (await getSettings<{ publicUrl?: string }>(db, 'general'))?.publicUrl ?? '' });
export const saveSso = async (db: DB, s: SsoSettings, userId: string) => {
  await saveSettings(db, 'sso', { ...s, publicUrl: undefined }, userId);
  await saveSettings(db, 'general', { ...await getSettings(db, 'general'), publicUrl: s.publicUrl }, userId);
};
export const callbackUrl = (s: SsoSettings) => `${s.publicUrl.replace(/\/+$/, '')}/api/auth/sso/callback`;

/** Why a sign-in was refused; the page has a sentence for each. */
export class SsoError extends Error {
  constructor(public reason: 'expired' | 'provider' | 'token' | 'email' | 'unknown_user', detail = '') { super(detail || reason); }
}

interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string; token_endpoint_auth_methods_supported?: string[] }
const bare = (u: string) => u.replace(/\/+$/, '');

export async function discover(issuer: string): Promise<Discovery> {
  const d = (await fetchJson(`${bare(issuer)}/.well-known/openid-configuration`, { timeoutMs: 10_000 })) as Partial<Discovery>;
  if (!d || typeof d !== 'object' || !d.issuer || !d.authorization_endpoint || !d.token_endpoint || !d.jwks_uri) throw new SsoError('provider', 'This address does not describe an OpenID Connect provider');
  if (bare(d.issuer) !== bare(issuer)) throw new SsoError('provider', `The provider calls itself ${d.issuer}. Enter that as the issuer`);
  return d as Discovery;
}

interface Pending { nonce: string; verifier: string; browser: string; expires: number }
const random = () => randomBytes(32).toString('base64url');
const sha = (s: string) => createHash('sha256').update(s).digest('base64url');

export interface Identity { subject: string; email: string; emailVerified: boolean; name: string }

export class SsoFlow {
  private pending = new Map<string, Pending>();

  /** `browser` goes into a cookie, so that only the browser that started can finish. */
  async start(s: SsoSettings): Promise<{ url: string; browser: string }> {
    const d = await discover(s.issuer), state = random(), p: Pending = { nonce: random(), verifier: random(), browser: random(), expires: Date.now() + 600_000 };
    for (const [k, v] of this.pending) if (v.expires < Date.now()) this.pending.delete(k);
    if (this.pending.size > 5000) throw new SsoError('expired', 'Too many sign-ins at once');
    this.pending.set(state, p);
    const url = new URL(d.authorization_endpoint);
    const query = { response_type: 'code', client_id: s.clientId, redirect_uri: callbackUrl(s), scope: 'openid email profile', state, nonce: p.nonce, code_challenge: sha(p.verifier), code_challenge_method: 'S256' };
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    return { url: url.href, browser: p.browser };
  }

  async finish(s: SsoSettings, query: { code?: string; state?: string }, browser: string | undefined): Promise<Identity> {
    const p = this.pending.get(query.state ?? '');
    this.pending.delete(query.state ?? '');
    if (!p || p.expires < Date.now() || p.browser !== browser) throw new SsoError('expired');
    if (!query.code) throw new SsoError('provider');
    const d = await discover(s.issuer), secret = decryptSecret(s.clientSecret);
    const form: Record<string, string> = { grant_type: 'authorization_code', code: query.code, redirect_uri: callbackUrl(s), code_verifier: p.verifier };
    const headers: Record<string, string> = {};
    if (d.token_endpoint_auth_methods_supported?.includes('client_secret_basic') ?? true) {
      const enc = (v: string) => encodeURIComponent(v).replace(/%20/g, '+');
      headers.Authorization = `Basic ${Buffer.from(`${enc(s.clientId)}:${enc(secret)}`).toString('base64')}`;
    } else Object.assign(form, { client_id: s.clientId, client_secret: secret });
    const token = (await fetchJson(d.token_endpoint, { form, headers })) as { id_token?: string } | null;
    if (!token?.id_token) throw new SsoError('provider', 'The provider sent no ID token');
    const jwks = (await fetchJson(d.jwks_uri)) as { keys?: JsonWebKey[] };
    const c = checkIdToken(token.id_token, jwks.keys ?? [], { issuer: d.issuer, clientId: s.clientId, nonce: p.nonce });
    return { subject: `${bare(d.issuer)}|${c.sub}`, email: String(c.email ?? '').trim().toLowerCase(), emailVerified: c.email_verified === true || c.email_verified === 'true', name: String(c.name ?? c.preferred_username ?? c.email ?? '').trim().slice(0, 120) };
  }
}

type Claims = Record<string, unknown> & { sub: string };
const HASH: Record<string, string> = { '256': 'sha256', '384': 'sha384', '512': 'sha512' };

/** Signature, issuer, audience, time and nonce. Throws an SsoError when anything is off. */
export function checkIdToken(jwt: string, keys: JsonWebKey[], want: { issuer: string; clientId: string; nonce: string }, now = Date.now()): Claims {
  const bad = (why: string) => new SsoError('token', why);
  const [h, b, sig, extra] = jwt.split('.');
  if (!h || !b || !sig || extra !== undefined) throw bad('Malformed ID token');
  let head: { alg?: string; kid?: string }, claims: Claims;
  try {
    head = JSON.parse(Buffer.from(h, 'base64url').toString()) as typeof head;
    claims = JSON.parse(Buffer.from(b, 'base64url').toString()) as Claims;
  } catch { throw bad('Malformed ID token'); }
  // Asymmetric signatures only: "none" and the shared-secret kinds are not accepted.
  const [, family, bits] = /^(RS|PS|ES)(256|384|512)$/.exec(head.alg ?? '') ?? [];
  if (!family || !bits) throw bad(`Unsupported signature ${head.alg}`);
  const kty = family === 'ES' ? 'EC' : 'RSA', data = Buffer.from(`${h}.${b}`), signature = Buffer.from(sig, 'base64url');
  const fits = (keys as (JsonWebKey & { kid?: string; use?: string })[]).filter((k) => k.kty === kty && (k.use ?? 'sig') === 'sig' && (!head.kid || !k.kid || k.kid === head.kid));
  const signed = fits.some((k) => {
    try {
      const key = createPublicKey({ key: k, format: 'jwk' });
      return verifySignature(HASH[bits]!, data, family === 'ES' ? { key, dsaEncoding: 'ieee-p1363' } : family === 'PS' ? { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST } : key, signature);
    } catch { return false; }
  });
  if (!signed) throw bad('The signature does not match');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud], seconds = now / 1000, slack = 120;
  if (claims.iss !== want.issuer) throw bad('Wrong issuer');
  if (!aud.includes(want.clientId) || (aud.length > 1 && claims.azp !== want.clientId)) throw bad('Meant for another application');
  if (!(Number(claims.exp) + slack > seconds) || Number(claims.iat ?? 0) - slack > seconds) throw bad('Expired, or the clocks differ');
  if (claims.nonce !== want.nonce) throw bad('Wrong nonce');
  if (typeof claims.sub !== 'string' || !claims.sub) throw bad('No subject');
  return claims;
}
