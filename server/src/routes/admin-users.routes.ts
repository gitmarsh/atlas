/* Slice A — admin users CRUD and groups. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RoutePlugin } from '../app.js';
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError, parse } from '../http.js';
import { logActivity } from '../records.js';
import { hashPassword } from '../identity/crypto.js';
import { flushMail } from '../mail/mailer.js';
import { invite } from './mail.routes.js';
import { dropTokens } from '../identity/tokens.js';
import { turnOff } from '../identity/two-factor.js';
import { assertEmailFree, emailSchema, getUser, groupClients, nameSchema, requireAdmin, resolveGroupIds, roleSchema, setGroupClients, setGroupMembers, userOut, type UserRow } from '../identity/shared.js';

const userSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  role: roleSchema.default('user'),
  groupIds: z.array(z.string().min(1)).max(200).optional(),
  /** For role `portal`: whose portal this person sees. */
  companyId: z.string().nullable().optional(),
  /** Optional; without it the user is invited and cannot sign in until a password is set. */
  password: z.string().min(8, 'Use at least 8 characters').max(200).optional(),
});
const userPatch = userSchema.partial();
/** The client of a portal account; nobody else has one. */
function portalCompany(db: DB, role: string, companyId: string | null | undefined): string | null {
  if (role !== 'portal') return null;
  if (!companyId || !one(db, 'SELECT id FROM companies WHERE id = ?', companyId)) throw ApiError.badRequest('Validation failed', { companyId: 'Choose the client whose portal this person sees' });
  return companyId;
}
const passwordSchema = z.object({ password: z.string().min(8, 'Use at least 8 characters').max(200) });

function writeGroups(db: DB, userId: string, groupIds: string[] | undefined): void {
  if (!groupIds) return;
  const resolved = resolveGroupIds(db, groupIds);
  db.prepare('DELETE FROM group_members WHERE user_id = ?').run(userId);
  for (const gid of resolved) db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(gid, userId);
}

function countAdmins(db: DB, exceptId: string): number {
  return (db.prepare(`SELECT COUNT(*) n FROM users WHERE role = 'admin' AND id <> ?`).get(exceptId) as { n: number }).n;
}

interface GroupRow { id: string; name: string; type: string; all_clients: number; created_at: string }

const groupSchema = z.object({
  name: nameSchema,
  type: z.enum(['allow', 'deny']).default('allow'),
  memberIds: z.array(z.string().min(1)).max(500).default([]),
  /** Password access: every client, or the listed ones. */
  allClients: z.boolean().default(false),
  clientIds: z.array(z.string().min(1)).max(5000).default([]),
});
const groupPatch = groupSchema.partial();

const users: RoutePlugin = (app, ctx) => {
  requireAdmin(app);
  const db = ctx.db;

  app.get('/api/admin/users', async () => ({
    items: all<UserRow>(db, 'SELECT id, email, name, role, created_at, last_login_at FROM users ORDER BY name').map((u) => userOut(db, u)),
  }));

  app.post('/api/admin/users', async (req) => {
    const body = parse(userSchema, req.body);
    assertEmailFree(db, body.email);
    const company = portalCompany(db, body.role, body.companyId), id = newId('usr');
    const hash = body.password ? await hashPassword(body.password) : '!';
    tx(db, () => {
      db.prepare('INSERT INTO users (id, email, name, role, portal_company_id, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, body.email, body.name, body.role, company, hash, nowIso(), nowIso());
      writeGroups(db, id, body.groupIds);
      logActivity(db, { actorUserId: req.user!.id, action: body.password ? 'created user' : 'invited user', title: body.name });
    });
    if (body.password) return userOut(db, getUser(db, id));
    const invitation = invite(db, id, req.user!.name);
    void flushMail(db);
    return { ...userOut(db, getUser(db, id)), invitation };
  });

  app.get('/api/admin/users/:id', async (req) => userOut(db, getUser(db, (req.params as { id: string }).id)));

  app.put('/api/admin/users/:id', async (req) => {
    const { id } = req.params as { id: string };
    const existing = getUser(db, id);
    const body = parse(userPatch, req.body);
    if (body.email) assertEmailFree(db, body.email, id);
    const nextRole = body.role ?? existing.role;
    if (existing.role === 'admin' && nextRole !== 'admin' && countAdmins(db, id) === 0) {
      throw ApiError.badRequest('Cannot demote the last administrator', { role: 'At least one administrator is required' });
    }
    const company = portalCompany(db, nextRole, body.companyId === undefined ? one<{ c: string | null }>(db, 'SELECT portal_company_id AS c FROM users WHERE id = ?', id)?.c : body.companyId);
    const hash = body.password ? await hashPassword(body.password) : null;
    tx(db, () => {
      db.prepare('UPDATE users SET name = ?, email = ?, role = ?, portal_company_id = ?, password_hash = COALESCE(?, password_hash), updated_at = ? WHERE id = ?')
        .run(body.name ?? existing.name, body.email ?? existing.email, nextRole, company, hash, nowIso(), id);
      // What an open session may see follows the role at the next request; keys made before a demotion do not.
      if (nextRole === 'portal') db.prepare('DELETE FROM api_keys WHERE created_by = ?').run(id);
      if (hash || (body.email && body.email.toLowerCase() !== existing.email.toLowerCase())) dropTokens(db, id); // links sent before lead nowhere
      writeGroups(db, id, body.groupIds);
      logActivity(db, { actorUserId: req.user!.id, action: 'updated user', title: body.name ?? existing.name });
    });
    return userOut(db, getUser(db, id));
  });

  app.post('/api/admin/users/:id/password', async (req) => {
    const { id } = req.params as { id: string };
    getUser(db, id);
    const body = parse(passwordSchema, req.body);
    const hash = await hashPassword(body.password);
    tx(db, () => {
      db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hash, nowIso(), id);
      dropTokens(db, id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      logActivity(db, { actorUserId: req.user!.id, action: 'set password', title: getUser(db, id).name });
    });
    return { ok: true };
  });

  /** For someone who lost their phone and their recovery codes. */
  app.delete('/api/admin/users/:id/2fa', async (req) => {
    const user = getUser(db, (req.params as { id: string }).id);
    tx(db, () => {
      turnOff(db, user.id);
      run(db, 'DELETE FROM sessions WHERE user_id = ? AND user_id <> ?', user.id, req.user!.id);
      logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'reset two-factor for', title: user.name });
    });
    return { ok: true };
  });

  app.delete('/api/admin/users/:id', async (req) => {
    const { id } = req.params as { id: string };
    const existing = getUser(db, id);
    if (existing.role === 'admin' && countAdmins(db, id) === 0) {
      throw ApiError.badRequest('Cannot delete the last administrator', { id: 'At least one administrator is required' });
    }
    tx(db, () => {
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
      logActivity(db, { actorUserId: req.user!.id, action: 'deleted user', title: existing.name });
    });
    return { ok: true };
  });

  /* ---------- groups ---------- */

  const groupOut = (g: GroupRow) => ({
    id: g.id,
    name: g.name,
    type: g.type,
    members: one<{ n: number }>(db, 'SELECT COUNT(*) n FROM group_members WHERE group_id = ?', g.id)!.n,
    memberIds: all<{ user_id: string }>(db, 'SELECT user_id FROM group_members WHERE group_id = ? ORDER BY user_id', g.id).map((r) => r.user_id),
    ...groupClients(db, g),
    created: g.created_at,
  });

  app.get('/api/admin/groups', async () => ({
    items: all<GroupRow>(db, 'SELECT id, name, type, all_clients, created_at FROM groups ORDER BY name').map(groupOut),
  }));

  app.post('/api/admin/groups', async (req) => {
    const body = parse(groupSchema, req.body);
    assertGroupNameFree(db, body.name);
    const id = newId('grp');
    const userIds = memberUserIds(db, body.memberIds);
    tx(db, () => {
      db.prepare('INSERT INTO groups (id, name, type, all_clients, created_at) VALUES (?, ?, ?, ?, ?)').run(id, body.name, body.type, body.allClients ? 1 : 0, nowIso());
      setGroupClients(db, id, body.clientIds);
      setGroupMembers(db, id, userIds);
      logActivity(db, { actorUserId: req.user!.id, action: 'created group', title: body.name });
    });
    return groupOut(one<GroupRow>(db, 'SELECT id, name, type, all_clients, created_at FROM groups WHERE id = ?', id)!);
  });

  app.put('/api/admin/groups/:id', async (req) => {
    const { id } = req.params as { id: string };
    const existing = one<GroupRow>(db, 'SELECT id, name, type, all_clients, created_at FROM groups WHERE id = ?', id);
    if (!existing) throw ApiError.notFound('Group');
    const body = parse(groupPatch, req.body);
    if (body.name) assertGroupNameFree(db, body.name, id);
    const userIds = body.memberIds ? memberUserIds(db, body.memberIds) : null;
    const allClients = body.allClients === undefined ? existing.all_clients : body.allClients ? 1 : 0;
    tx(db, () => {
      db.prepare('UPDATE groups SET name = ?, type = ?, all_clients = ? WHERE id = ?').run(body.name ?? existing.name, body.type ?? existing.type, allClients, id);
      if (body.clientIds) setGroupClients(db, id, body.clientIds);
      if (userIds) setGroupMembers(db, id, userIds);
      logActivity(db, { actorUserId: req.user!.id, action: 'updated group', title: body.name ?? existing.name });
    });
    return groupOut({ ...existing, name: body.name ?? existing.name, type: body.type ?? existing.type, all_clients: allClients });
  });

  app.delete('/api/admin/groups/:id', async (req) => {
    const { id } = req.params as { id: string };
    const existing = one<{ name: string }>(db, 'SELECT name FROM groups WHERE id = ?', id);
    if (!existing) throw ApiError.notFound('Group');
    tx(db, () => {
      run(db, 'DELETE FROM groups WHERE id = ?', id);
      logActivity(db, { actorUserId: req.user!.id, action: 'deleted group', title: existing.name });
    });
    return { ok: true };
  });
};

function assertGroupNameFree(db: DB, name: string, exceptId?: string): void {
  const row = one(db, 'SELECT id FROM groups WHERE name = ?', name);
  if (row && row.id !== exceptId) throw new ApiError(409, 'conflict', `A group named ${name} already exists`);
}

function memberUserIds(db: DB, ids: string[]): string[] {
  const known = new Set(all<{ id: string }>(db, 'SELECT id FROM users').map((u) => u.id));
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length) throw ApiError.badRequest('Unknown user', { memberIds: `Unknown user: ${unknown.join(', ')}` });
  return [...new Set(ids)];
}

export default users;
