/* Links that let someone choose a password: an invitation (7 days) or a reset (1 hour). Kept as hashes, used once. */
import { createHash, randomBytes } from 'node:crypto';
import { nowIso, one, run, type DB } from '../db.js';

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const HOURS = { invite: 7 * 24, reset: 1 };

export function newToken(db: DB, userId: string, kind: 'invite' | 'reset'): string {
  const token = randomBytes(32).toString('base64url');
  run(db, 'DELETE FROM user_tokens WHERE user_id = ? OR expires_at < ?', userId, nowIso());
  run(db, 'INSERT INTO user_tokens (hash, user_id, kind, expires_at) VALUES (?, ?, ?, ?)', hash(token), userId, kind, new Date(Date.now() + HOURS[kind] * 3600_000).toISOString());
  return token;
}
export function tokenUser(db: DB, token: string): { id: string; name: string; email: string; kind: string } | undefined {
  return one(db, 'SELECT u.id, u.name, u.email, t.kind FROM user_tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = ? AND t.expires_at > ?', hash(token), nowIso()) ?? undefined;
}
export const dropTokens = (db: DB, userId: string) => run(db, 'DELETE FROM user_tokens WHERE user_id = ?', userId);
