/* Who may see which password records. Every route that returns a password, or merely its name (search, activity,
   flags, favorites, recents, relations, dashboard, lookup), asks here. Computed per request, so a change to a
   group counts at once. */
import type { SessionUser } from '../auth.js';
import { all, type DB } from '../db.js';
import { ApiError } from '../http.js';
import { flatMapSeq } from '../lib/seq.js';

export interface PasswordAccess {
  has: (companyId: string | null | undefined) => boolean;
  /** For the page: 'all' or the client ids. */
  clients: 'all' | string[];
}

export async function passwordAccess(db: DB, user: SessionUser): Promise<PasswordAccess> {
  const ids = await granted(db, user);
  const scope = user.scope; // an API key limited to one client narrows whatever its creator may see
  if (scope) {
    const ok = ids === 'all' || ids.has(scope);
    return { has: (id) => ok && id === scope, clients: ok ? [scope] : [] };
  }
  return ids === 'all' ? { has: () => true, clients: 'all' } : { has: (id) => !!id && ids.has(id), clients: [...ids] };
}

async function granted(db: DB, user: SessionUser): Promise<'all' | Set<string>> {
  if (user.role === 'admin') return 'all';
  const groups = await all<{ id: string; type: string; all_clients: number }>(db, 'SELECT g.id, g.type, g.all_clients FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.user_id = ?', user.id);
  const clientsOf = async (type: 'allow' | 'deny') => {
    const mine = groups.filter((g) => (g.type === 'deny') === (type === 'deny'));
    if (mine.some((g) => g.all_clients)) return (await all<{ id: string }>(db, 'SELECT id FROM companies')).map((c) => c.id);
    return await flatMapSeq(mine, async (g) => (await all<{ client_id: string }>(db, 'SELECT client_id FROM group_clients WHERE group_id = ?', g.id)).map((c) => c.client_id));
  };
  const out = new Set(await clientsOf('allow'));
  for (const id of await clientsOf('deny')) out.delete(id);
  return out;
}

export async function requirePasswordAccess(db: DB, user: SessionUser, companyId: string): Promise<void> {
  if (!(await passwordAccess(db, user)).has(companyId)) throw ApiError.forbidden('You do not have access to this client’s passwords');
}

export type RecordFilter = (type: string | null, id: string | null, companyId?: string | null) => boolean;
/** A test for records of any type, for lists that mix them. `companyId` helps with records that no longer exist.
 *  Everything it needs is read here, so the test itself answers at once and can stand in an `if` or a `filter`. */
export async function recordFilter(db: DB, user: SessionUser): Promise<RecordFilter> {
  const access = await passwordAccess(db, user);
  const clientOf = new Map((await all<{ id: string; company_id: string }>(db, 'SELECT id, company_id FROM passwords')).map((p) => [p.id, p.company_id]));
  const own = new Set((await all<{ id: string }>(db, 'SELECT id FROM vault WHERE user_id = ?', user.id)).map((v) => v.id));
  return (type, id, companyId) => {
    if (type === 'password') return access.has(companyId ?? clientOf.get(id ?? ''));
    // A vault entry is its owner's alone, administrators included.
    if (type === 'vault') return own.has(id ?? '');
    return true;
  };
}
