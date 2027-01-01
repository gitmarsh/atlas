/* Two-factor sign-in with an authenticator app (RFC 6238) and single-use recovery codes. */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { all, one, run, type DB } from '../db.js';
import { decryptSecret, encryptSecret } from '../slices/crypto.js';
import { otpCode, parseOtp } from '../slices/totp.js';
import { sha256 } from './crypto.js';
import { getSettings } from './shared.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_MS = 30_000;
const RECOVERY_CODES = 10;

interface Row { totp_secret: string; totp_enabled: number; totp_last: number; recovery_codes: string }
const load = (db: DB, userId: string) => one<Row>(db, 'SELECT totp_secret, totp_enabled, totp_last, recovery_codes FROM users WHERE id = ?', userId);

export const twoFactorRequired = async (db: DB) => (await getSettings<{ require2fa?: boolean }>(db, 'security'))?.require2fa === true;
export const twoFactorOn = async (db: DB, userId: string) => (await load(db, userId))?.totp_enabled === 1;
export const recoveryLeft = async (db: DB, userId: string) => (JSON.parse((await load(db, userId))?.recovery_codes ?? '[]') as string[]).length;

/** A new key, stored but not asked for until `enable` has seen a code made with it. */
export async function setup(db: DB, userId: string, email: string, issuer: string): Promise<{ secret: string; uri: string }> {
  const secret = Array.from(randomBytes(32), (b) => ALPHABET[b & 31]).join('');
  await run(db, 'UPDATE users SET totp_secret = ?, totp_last = 0 WHERE id = ? AND totp_enabled = 0', encryptSecret(secret), userId);
  const label = encodeURIComponent(`${issuer}:${email}`);
  return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}` };
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Accepts the code of this half minute and its neighbours, each only once. */
async function takeTotp(db: DB, userId: string, code: string, now: number): Promise<boolean> {
  const row = await load(db, userId), otp = row && parseOtp(decryptSecret(row.totp_secret));
  if (!row || !otp || !/^\d{6}$/.test(code)) return false;
  const step = Math.floor(now / STEP_MS);
  for (const s of [step, step - 1, step + 1]) {
    if (s > row.totp_last && same(otpCode(otp, s * STEP_MS).code, code)) {
      // Of two that come with the same code at once, one finds it used.
      return await run(db, 'UPDATE users SET totp_last = ? WHERE id = ? AND totp_last < ?', s, userId, s) > 0;
    }
  }
  return false;
}

/** A code from the app, or a recovery code, which is used up. */
export async function verify(db: DB, userId: string, input: string, now = Date.now()): Promise<'code' | 'recovery' | null> {
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  if (await takeTotp(db, userId, code, now)) return 'code';
  const hash = sha256(code);
  for (;;) {
    const stored = (await load(db, userId))?.recovery_codes ?? '[]', hashes = JSON.parse(stored) as string[];
    if (!hashes.includes(hash)) return null;
    // Nothing is taken when another code was used in between: then it looks again.
    if (await run(db, 'UPDATE users SET recovery_codes = ? WHERE id = ? AND recovery_codes = ?', JSON.stringify(hashes.filter((h) => h !== hash)), userId, stored)) return 'recovery';
  }
}

/** New recovery codes, returned once; only their hashes are kept. */
export async function newRecoveryCodes(db: DB, userId: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODES }, () => Array.from(randomBytes(10), (b) => ALPHABET[b & 31]).join(''));
  await run(db, 'UPDATE users SET recovery_codes = ? WHERE id = ?', JSON.stringify(codes.map(sha256)), userId);
  return codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`);
}

/** Turns it on once the app shows the right code. Null when the code is wrong. */
export async function enable(db: DB, userId: string, code: string, now = Date.now()): Promise<string[] | null> {
  if (!await takeTotp(db, userId, code.replace(/\s/g, ''), now)) return null;
  await run(db, 'UPDATE users SET totp_enabled = 1 WHERE id = ?', userId);
  return await newRecoveryCodes(db, userId);
}

export async function turnOff(db: DB, userId: string): Promise<void> {
  await run(db, "UPDATE users SET totp_enabled = 0, totp_secret = '', totp_last = 0, recovery_codes = '[]' WHERE id = ?", userId);
}

/** Sessions that signed in with a password while two-factor is required and not set up yet may only set it up. */
export async function mustSetUp(db: DB, sessionId: string): Promise<boolean> {
  if (!await twoFactorRequired(db)) return false;
  return (await all(db, "SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.via = 'password' AND u.totp_enabled = 0", sessionId)).length > 0;
}
