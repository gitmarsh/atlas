/* Slice A — Identity & admin collections for GET /api/workspace: users, groups, lists, apiKeys.
   Rows keep the prototype's field names (assets/data.js `users`, app-more.js `groups` / `lists`,
   the Admin › API Keys table in app-more.js) so the existing views render unchanged. */
import type { DB } from '../db.js';
import { all } from '../db.js';
import type { SessionUser } from '../auth.js';
import { groupClients } from '../identity/shared.js';
import { mapSeq } from '../lib/seq.js';
import { allLists } from '../routes/admin-lists.routes.js';
import type { Collections } from './registry.js';

type UserRow = { id: string; email: string; name: string; role: string; last_login_at: string | null; totp_enabled: number; oidc_subject: string | null; password_hash: string; portal_company_id: string | null; passkeys: number };
type GroupRow = { id: string; name: string; type: string; all_clients: number; created_at: string };
type KeyRow = { id: string; name: string; scope: string; ips: string; created_by: string | null; created_at: string; last_used_at: string | null; expires_at: string | null };

/** `role` is the label the prototype shows; `roleId` is the API value (`admin` | `user`). */
async function userOut(db: DB, u: UserRow) {
  const groups = await all<{ name: string; id: string }>(db, 'SELECT g.name, g.id FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.user_id = ? ORDER BY g.name', u.id);
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    groups: groups.map((g) => g.name).join(', '),
    groupIds: groups.map((g) => g.id),
    role: u.role === 'admin' ? 'Super admin' : u.role === 'portal' ? 'Client portal' : 'User',
    portalCompany: u.portal_company_id,
    roleId: u.role,
    last: u.last_login_at,
    twoFactor: u.totp_enabled === 1,
    passkeys: u.passkeys,
    sso: u.oidc_subject !== null,
    invited: u.password_hash === '!' && u.oidc_subject === null,
  };
}

/** `type` is the prototype's label ("Allow" | "Deny"); the API uses "allow" | "deny". */
async function groupOut(db: DB, g: GroupRow) {
  const members = await all<{ user_id: string }>(db, 'SELECT user_id FROM group_members WHERE group_id = ? ORDER BY user_id', g.id);
  return {
    id: g.id,
    name: g.name,
    members: members.length,
    memberIds: members.map((m) => m.user_id),
    type: g.type === 'deny' ? 'Deny' : 'Allow',
    ...await groupClients(db, g),
    created: g.created_at.slice(0, 10),
  };
}


async function keyOut(db: DB, k: KeyRow) {
  const scope = k.scope === 'all' ? 'All clients' : (await db.prepare('SELECT name FROM companies WHERE id = ?').get(k.scope) as { name: string } | undefined)?.name ?? k.scope;
  const by = k.created_by ? (await db.prepare('SELECT name FROM users WHERE id = ?').get(k.created_by) as { name: string } | undefined)?.name ?? '' : '';
  return { id: k.id, name: k.name, scope, scopeId: k.scope, ips: JSON.parse(k.ips) as string[], by, created: k.created_at, used: k.last_used_at, expires: k.expires_at ? k.expires_at.slice(0, 10) : null };
}

export default async (db: DB, user: SessionUser): Promise<Collections> => ({
  ...(user.role === 'admin' && !user.scope ? await adminCollections(db) : { users: [], groups: [], lists: await allLists(db), apiKeys: [] }),
  /* Pictures by name, because that is what the activity log and the records keep. */
  avatars: Object.fromEntries((await all<{ id: string; name: string; updated_at: string }>(db, "SELECT id, name, updated_at FROM users WHERE avatar_type <> ''")).map((u) => [u.name, `/api/users/${u.id}/avatar?v=${Date.parse(u.updated_at)}`])),
});

/** Accounts, groups and keys are the administrators' business. */
const adminCollections = async (db: DB): Promise<Collections> => ({
  users: await mapSeq((await all<UserRow>(db, 'SELECT id, email, name, role, last_login_at, totp_enabled, oidc_subject, password_hash, portal_company_id, (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = users.id) AS passkeys FROM users ORDER BY name')), (u) => userOut(db, u)),
  groups: await mapSeq((await all<GroupRow>(db, 'SELECT id, name, type, all_clients, created_at FROM groups ORDER BY name')), (g) => groupOut(db, g)),
  lists: await allLists(db),
  apiKeys: await mapSeq((await all<KeyRow>(db, 'SELECT id, name, scope, ips, created_by, created_at, last_used_at, expires_at FROM api_keys ORDER BY created_at DESC')), (k) => keyOut(db, k)),
});
