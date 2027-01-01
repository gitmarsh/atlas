/* Helpers shared by the identity / admin route files. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { nowIso, one, all, type DB } from '../db.js';
import { ApiError } from '../http.js';

/** Every route registered after this hook needs a signed-in admin (401 is already handled by app.ts). */
export function requireAdmin(app: FastifyInstance): void {
  app.addHook('onRequest', async (req: FastifyRequest) => {
    if (!req.user) throw new ApiError(401, 'unauthorized', 'Sign in to continue');
    if (req.user.role !== 'admin') throw ApiError.forbidden('Administrator access required');
    if (req.user.scope) throw ApiError.forbidden('This API key is limited to one client');
  });
}

/** Returns the bearer / cookie token of the request so logout can delete exactly that session. */
export function requestToken(req: FastifyRequest): string | null {
  const cookie = (req.cookies as Record<string, string> | undefined)?.atlas_session;
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.slice(7);
  return cookie ?? null;
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  created_at: string;
  last_login_at: string | null;
}

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const nameSchema = z.string().trim().min(1, 'Enter a name').max(120);
export const roleSchema = z.enum(['admin', 'user', 'portal']);

export async function userOut(db: DB, row: UserRow): Promise<Record<string, unknown>> {
  const groups = await all<{ name: string }>(db, `SELECT g.name FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.user_id = ? ORDER BY g.name`, row.id);
  const groupIds = (await all<{ id: string }>(db, 'SELECT g.id FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.user_id = ? ORDER BY g.name', row.id)).map((g) => g.id);
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    groups: groups.map((g) => g.name).join(', '),
    groupIds,
    last: row.last_login_at,
    created: row.created_at,
  };
}

export function publicUser(row: { id: string; name: string; email: string; role: string }): { id: string; name: string; email: string; role: string } {
  return { id: row.id, name: row.name, email: row.email, role: row.role };
}

export async function getUser(db: DB, id: string): Promise<UserRow> {
  const row = await one<UserRow>(db, 'SELECT id, email, name, role, created_at, last_login_at FROM users WHERE id = ?', id);
  if (!row) throw ApiError.notFound('User');
  return row;
}

/** Throws 409 when another user already has `email`. */
export async function assertEmailFree(db: DB, email: string, exceptId?: string): Promise<void> {
  const row = await one(db, 'SELECT id FROM users WHERE lower(email) = lower(?)', email);
  if (row && row.id !== exceptId) throw new ApiError(409, 'conflict', `A user with the email ${email} already exists`);
}

export const groupIdsSchema = z.array(z.string().min(1)).max(200).default([]);

/** Resolves group ids, 400 when one is unknown. */
export async function resolveGroupIds(db: DB, ids: string[]): Promise<string[]> {
  const known = new Set((await all<{ id: string }>(db, 'SELECT id FROM groups')).map((g) => g.id));
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length) throw ApiError.badRequest('Unknown group', { groupIds: `Unknown group: ${unknown.join(', ')}` });
  return [...new Set(ids)];
}

export async function setGroupMembers(db: DB, groupId: string, userIds: string[]): Promise<void> {
  await db.prepare('DELETE FROM group_members WHERE group_id = ?').run(groupId);
  for (const userId of userIds) await db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(groupId, userId);
}

/** The clients whose passwords a group opens (or closes, for a deny group). */
export async function groupClients(db: DB, g: { id: string; all_clients: number }): Promise<{ allClients: boolean; clientIds: string[] }> {
  return { allClients: g.all_clients === 1, clientIds: (await all<{ client_id: string }>(db, 'SELECT client_id FROM group_clients WHERE group_id = ? ORDER BY client_id', g.id)).map((r) => r.client_id) };
}

export async function setGroupClients(db: DB, groupId: string, clientIds: string[]): Promise<void> {
  await db.prepare('DELETE FROM group_clients WHERE group_id = ?').run(groupId);
  for (const id of new Set(clientIds)) {
    if (!await one(db, 'SELECT id FROM companies WHERE id = ?', id)) throw ApiError.badRequest('Unknown client', { clientIds: `Unknown client: ${id}` });
    await db.prepare('INSERT INTO group_clients (group_id, client_id) VALUES (?, ?)').run(groupId, id);
  }
}

/* ---------- settings (one JSON object per section) ---------- */

export const SETTINGS_SECTIONS = ['general', 'security', 'design'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** Prototype defaults (app-more.js `A.load`), used by the seeder and when a section was never saved. */
export function defaultSettings(section: string, frameSources: string[] = []): Record<string, unknown> {
  switch (section) {
    case 'general':
      return { instance: 'Atlas', singular: 'Client', plural: 'Clients', weekStart: 'Sunday', timezone: '(GMT-06:00) Central Time (US & Canada)', findWebsites: true };
    case 'security':
      return { ipControl: false, ips: [], pwnedCheck: false, sharing: true, idleMinutes: 10080, csp: { frame: true, media: true, style: true, script: true }, frames: frameSources };
    case 'portal':
      return { layouts: [] };
    case 'standards':
      return { rules: [] };
    case 'design':
      return { accentLight: '', accentDark: '' };
    default:
      return {};
  }
}

export async function getSettings<T extends object>(db: DB, section: string): Promise<T | null> {
  const row = await one<{ value: string }>(db, 'SELECT value FROM settings WHERE section = ?', section);
  return row ? (JSON.parse(row.value) as T) : null;
}

/** The saved section merged over its defaults (deep for one level). */
export async function settingsWithDefaults<T extends object>(db: DB, section: string): Promise<T> {
  const saved = await getSettings<T>(db, section);
  const base = defaultSettings(section);
  if (!saved) return base as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(saved)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && typeof base[k] === 'object' ? { ...(base[k] as object), ...(v as object) } : v;
  }
  return out as T;
}

export async function saveSettings(db: DB, section: string, value: object, userId: string | null): Promise<void> {
  await db.prepare(
    `INSERT INTO settings (section, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT(section) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  ).run(section, JSON.stringify(value), nowIso(), userId);
}

/* ---------- activity log rows in the prototype's shape ---------- */

export interface ActivityRow {
  id: string;
  actor_name: string;
  action: string;
  title: string;
  record_type: string | null;
  record_id: string | null;
  company_id: string | null;
  created_at: string;
}

/** `{who, title, action, at, type, id, company}` as `db.activity` in the prototype, plus `activityId`. */
export function activityOut(row: ActivityRow): Record<string, unknown> {
  return {
    activityId: row.id,
    who: row.actor_name,
    title: row.title,
    action: row.action,
    at: row.created_at,
    type: row.record_type,
    id: row.record_id,
    company: row.company_id,
  };
}
