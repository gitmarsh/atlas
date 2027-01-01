/* Checks passwords against Have I Been Pwned, when an administrator turned it on (settings: security.pwnedCheck).
   Only the first five characters of the password's SHA-1 leave the server; the answer is a list of hundreds of
   endings that is compared here (https://haveibeenpwned.com/API/v3#PwnedPasswords). */
import { createHash } from 'node:crypto';
import { all, nowIso, run, type DB } from '../db.js';
import { getSettings } from '../identity/shared.js';
import { decryptSecret } from './crypto.js';

const URL_BASE = 'https://api.pwnedpasswords.com/range/';
const PER_ROUND = 20;
const AGAIN_AFTER_DAYS = 7;

export async function pwnedCheckOn(db: DB): Promise<boolean> {
  return (await getSettings<{ pwnedCheck?: boolean }>(db, 'security'))?.pwnedCheck === true;
}

export async function timesPwned(password: string): Promise<number> {
  const sha = createHash('sha1').update(password).digest('hex').toUpperCase();
  const res = await fetch(URL_BASE + sha.slice(0, 5), { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Have I Been Pwned answered ${res.status}`);
  for (const line of (await res.text()).split('\n')) {
    const [suffix, count] = line.trim().split(':');
    if (suffix === sha.slice(5)) return Number(count) || 0;
  }
  return 0;
}

/** Checks a few of the passwords that were never checked or not lately; the scheduler calls this every minute. */
export async function checkSomePasswords(db: DB): Promise<number> {
  if (!await pwnedCheckOn(db)) return 0;
  const before = new Date(Date.now() - AGAIN_AFTER_DAYS * 86400e3).toISOString();
  const rows = await all<{ id: string; secret: string }>(db, "SELECT id, secret FROM passwords WHERE secret <> '' AND archived_at IS NULL AND (pwned_checked_at IS NULL OR pwned_checked_at < ?) ORDER BY pwned_checked_at NULLS FIRST LIMIT ?", before, PER_ROUND);
  for (const r of rows) {
    const password = decryptSecret(r.secret), n = password ? await timesPwned(password) : null;
    // `secret` in the condition: a password changed during the lookup keeps its place in the queue.
    await run(db, 'UPDATE passwords SET pwned_count = ?, pwned_checked_at = ? WHERE id = ? AND secret = ?', n, nowIso(), r.id, r.secret);
  }
  return rows.length;
}
