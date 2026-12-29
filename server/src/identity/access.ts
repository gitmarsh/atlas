/* Who may see which password records. Every route that returns a password, or merely its name (search, activity,
   flags, favorites, recents, relations, dashboard, lookup), asks here. Computed per request, so a change to a
   group counts at once. */
import type { SessionUser } from '../auth.js';
import { all, one, type DB } from '../db.js';
import { ApiError } from '../http.js';

export interface PasswordAccess {
  has: (companyId: string | null | undefined) => boolean;
  /** For the page: 'all' or the client ids. */
  clients: 'all' | string[];
}

export function passwordAccess(db: DB, user: SessionUser): PasswordAccess {
  const ids = granted(db, user);
  const scope = user.scope; // an API key limited to one client narrows whatever its creator may see
  if (scope) {
    const ok = ids === 'all' || ids.has(scope);
    return { has: (id) => ok && id === scope, clients: ok ? [scope] : [] };
  }
  return ids === 'all' ? { has: () => true, clients: 'all' } : { has: (id) => !!id && ids.has(id), clients: [...ids] };
}

function granted(db: DB, user: SessionUser): 'all' | Set<string> {
  if (user.role === 'admin') return 'all';
  const groups = all<{ id: string; type: string; all_clients: number }>(db, 'SELECT g.id, g.type, g.all_clients FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.user_id = ?', user.id);
  const clientsOf = (type: 'allow' | 'deny') => {
    const mine = groups.filter((g) => (g.type === 'deny') === (type === 'deny'));
    if (mine.some((g) => g.all_clients)) return all<{ id: string }>(db, 'SELECT id FROM companies').map((c) => c.id);
    return mine.flatMap((g) => all<{ client_id: string }>(db, 'SELECT client_id FROM group_clients WHERE group_id = ?', g.id).map((c) => c.client_id));
  };
  const out = new Set(clientsOf('allow'));
  for (const id of clientsOf('deny')) out.delete(id);
  return out;
}

export function requirePasswordAccess(db: DB, user: SessionUser, companyId: string): void {
  if (!passwordAccess(db, user).has(companyId)) throw ApiError.forbidden('You do not have access to this client’s passwords');
}

/** A test for records of any type, for lists that mix them. `companyId` helps with records that no longer exist. */
export function recordFilter(db: DB, user: SessionUser): (type: string | null, id: string | null, companyId?: string | null) => boolean {
  const access = passwordAccess(db, user);
  return (type, id, companyId) => {
    if (type === 'password') return access.has(companyId ?? one<{ company_id: string }>(db, 'SELECT company_id FROM passwords WHERE id = ?', id)?.company_id);
    // A vault entry is its owner's alone, administrators included.
    if (type === 'vault') return one<{ user_id: string }>(db, 'SELECT user_id FROM vault WHERE id = ?', id)?.user_id === user.id;
    return true;
  };
}
