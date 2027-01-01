/* Passkeys (WebAuthn): what is stored, the challenges under way, and which address they belong to. The cryptography is
   @simplewebauthn/server's. The device checks the person (PIN, fingerprint, face) each time, so that a passkey is two factors in one. */
import { randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse, type AuthenticationResponseJSON, type RegistrationResponseJSON } from '@simplewebauthn/server';
import { all, nowIso, one, run, type DB } from '../db.js';
import { ApiError } from '../http.js';
import { publicUrl } from '../mail/mailer.js';

const WAIT_MS = 5 * 60_000;
const MAX_PENDING = 10_000;
export const MAX_PASSKEYS = 20;

interface Row { id: string; user_id: string; name: string; public_key: Uint8Array; counter: number; transports: string; synced: number; created_at: string; last_used_at: string | null }

export const passkeysOf = async (db: DB, userId: string) =>
  (await all<Row>(db, 'SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at, id', userId)).map((p) => ({ id: p.id, name: p.name, synced: p.synced === 1, created: p.created_at, last: p.last_used_at }));
export const dropPasskeys = (db: DB, userId: string) => run(db, 'DELETE FROM passkeys WHERE user_id = ?', userId);
export const anyPasskey = async (db: DB) => await one(db, 'SELECT 1 AS x FROM passkeys LIMIT 1') !== null;

export interface Site { origin: string; rpId: string }

/** The address passkeys are tied to: the one people open Atlas with if it is set, else the one this request came from. */
export async function site(db: DB, req: FastifyRequest): Promise<Site> {
  const fixed = await publicUrl(db), from = String(req.headers.origin ?? '');
  let here: URL, want: URL;
  try { here = new URL(from); want = new URL(fixed || from); } catch { throw ApiError.badRequest('Passkeys work only in a browser'); }
  if (here.origin !== want.origin) throw ApiError.badRequest(`Passkeys work only at ${want.origin}. Open Atlas there`);
  if (!fixed && here.host !== req.host) throw ApiError.badRequest('Atlas does not know its own address. An administrator can set it under Admin › General');
  if (/^[\d.]+$|^\[/.test(want.hostname)) throw ApiError.badRequest('Passkeys need a name, such as atlas.example.com. They do not work with an IP address');
  return { origin: want.origin, rpId: want.hostname };
}

interface Pending { challenge: string; userId: string | null; expires: number }

/** Challenges by a random value kept in a cookie: each works once, for five minutes, in the browser that asked for it. */
export class Challenges {
  private pending = new Map<string, Pending>();
  constructor(private now: () => number = Date.now) {}

  /** `userId`: who is adding a passkey. Null for a sign-in, where nobody is known yet. */
  add(challenge: string, userId: string | null): string {
    // Oldest first. Asking needs no account, so a flood pushes out old ones instead of closing the door.
    for (const [k, p] of this.pending) { if (p.expires > this.now() && this.pending.size < MAX_PENDING) break; this.pending.delete(k); }
    const key = randomBytes(32).toString('base64url');
    this.pending.set(key, { challenge, userId, expires: this.now() + WAIT_MS });
    return key;
  }
  take(key: string | undefined, userId: string | null): string {
    const p = this.pending.get(key ?? '');
    this.pending.delete(key ?? '');
    if (!p || p.expires <= this.now() || p.userId !== userId) throw ApiError.badRequest('That took too long. Try again');
    return p.challenge;
  }
}

export async function creationOptions(db: DB, at: Site, instance: string, user: { id: string; name: string; email: string }) {
  return await generateRegistrationOptions({
    rpName: instance, rpID: at.rpId, userID: new Uint8Array(Buffer.from(user.id)), userName: user.email, userDisplayName: user.name, timeout: WAIT_MS, attestationType: 'none',
    excludeCredentials: (await all<Row>(db, 'SELECT * FROM passkeys WHERE user_id = ?', user.id)).map((p) => ({ id: p.id, transports: JSON.parse(p.transports) as string[] })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
}

export type NewPasskey = { id: string; publicKey: Uint8Array; counter: number; transports: string[]; synced: boolean };
/** Whether the browser's answer is a passkey for this site, made just now. */
export async function check(at: Site, challenge: string, response: unknown): Promise<NewPasskey> {
  const r = await verifyRegistrationResponse({ response: response as RegistrationResponseJSON, expectedChallenge: challenge, expectedOrigin: at.origin, expectedRPID: at.rpId, requireUserVerification: true }).catch(() => null);
  if (!r?.verified) throw ApiError.badRequest('This passkey could not be checked. Try again');
  const { credential: c, credentialBackedUp } = r.registrationInfo;
  return { id: c.id, publicKey: c.publicKey, counter: c.counter, transports: c.transports ?? [], synced: credentialBackedUp };
}
/** Call inside a transaction. */
export async function store(db: DB, k: NewPasskey, userId: string, name: string): Promise<void> {
  if (await one(db, 'SELECT 1 AS x FROM passkeys WHERE id = ?', k.id)) throw new ApiError(409, 'conflict', 'This passkey is already in use');
  await run(db, 'INSERT INTO passkeys (id, user_id, name, public_key, counter, transports, synced, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', k.id, userId, name, k.publicKey, k.counter, JSON.stringify(k.transports), k.synced ? 1 : 0, nowIso());
}

/** No list of passkeys: the browser offers the ones it has, and the answer tells nobody who has an account. */
export const requestOptions = (at: Site) => generateAuthenticationOptions({ rpID: at.rpId, userVerification: 'required', timeout: WAIT_MS });

/** The id of the account a passkey opens, or null when anything about the answer is off. */
export async function verify(db: DB, at: Site, challenge: string, response: AuthenticationResponseJSON): Promise<string | null> {
  const p = await one<Row>(db, 'SELECT * FROM passkeys WHERE id = ?', response.id);
  if (!p || Buffer.from(response.response.userHandle ?? '', 'base64url').toString() !== p.user_id) return null;
  const r = await verifyAuthenticationResponse({
    response, expectedChallenge: challenge, expectedOrigin: at.origin, expectedRPID: at.rpId, requireUserVerification: true,
    credential: { id: p.id, publicKey: new Uint8Array(p.public_key), counter: p.counter },
  }).catch(() => null);
  if (!r?.verified) return null;
  // Gone if it was removed in the meantime.
  return await run(db, 'UPDATE passkeys SET counter = GREATEST(counter, ?), synced = ?, last_used_at = ? WHERE id = ?', r.authenticationInfo.newCounter, r.authenticationInfo.credentialBackedUp ? 1 : 0, nowIso(), p.id) ? p.user_id : null;
}
