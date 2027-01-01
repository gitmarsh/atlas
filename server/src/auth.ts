/* Session storage and the request hook that resolves the current user. */
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { nowIso, newId, type DB } from './db.js';

export const SESSION_COOKIE = 'atlas_session';
export const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  created_at: string;
  updated_at: string;
}

export interface SessionUser {
  id: string;
  name: string;
  role: string;
  email: string;
  /** Set for an API key limited to one client. */
  scope?: string;
}

export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Creates a session for `userId` and returns the raw token (show once, store hashed). */
export async function createSession(db: DB, userId: string, via: 'password' | 'sso' | 'passkey' = 'password'): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  await db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, via) VALUES (?, ?, ?, ?, ?, ?)')
    .run(tokenHash(token), userId, new Date(now).toISOString(), new Date(now + SESSION_TTL_MS).toISOString(), new Date(now).toISOString(), via);
  return token;
}

export async function deleteSession(db: DB, token: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE id = ?').run(tokenHash(token));
}

/** Looks the token up, loads the user, touches the session. Null when unknown, expired, or unused for `idleMinutes`. */
export async function userForToken(db: DB, token: string, idleMinutes: number): Promise<SessionUser | null> {
  const row = await db.prepare(
    `SELECT u.id, u.name, u.role, u.email FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > ? AND s.last_seen_at > ?`,
  ).get(tokenHash(token), nowIso(), new Date(Date.now() - idleMinutes * 60_000).toISOString()) as SessionUser | undefined;
  if (row) await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso(), tokenHash(token));
  return row ?? null;
}

/** Loads a user by id without a session (admin listing, API keys). */
export async function userById(db: DB, id: string): Promise<SessionUser | null> {
  return (await db.prepare('SELECT id, name, role, email FROM users WHERE id = ?').get(id) as SessionUser | undefined) ?? null;
}

/** `keep` false: the browser forgets it when it closes. */
export function setSessionCookie(reply: FastifyReply, token: string, secure = false, keep = true): void {
  reply.setCookie(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure, ...(keep ? { maxAge: SESSION_TTL_MS / 1000 } : {}) });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

export function newUserId(): string {
  return newId('usr');
}
