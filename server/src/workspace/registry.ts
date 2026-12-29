/* Workspace collectors. `GET /api/workspace` returns every collection the prototype's App.db reads,
   in the prototype's own shape, so the frontend can load once and render as it does today.
   Each slice drops a `src/workspace/<name>.workspace.ts` exporting default (db, user) => { collection: rows }.
   Modules load in file order; later collectors merge over earlier ones. */
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { SessionUser } from '../auth.js';
import type { DB } from '../db.js';
import { passwordAccess, recordFilter } from '../identity/access.js';
import { all } from '../db.js';

export type Collections = Record<string, unknown>;
export type Collector = (db: DB, user: SessionUser) => Collections | Promise<Collections>;

const DIR = join(dirname(fileURLToPath(import.meta.url)));

async function loadCollectors(): Promise<Collector[]> {
  const out: Collector[] = [];
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.workspace.ts')).sort()) {
    const mod = (await import(pathToFileURL(join(DIR, file)).href)) as { default?: Collector };
    if (mod.default) out.push(mod.default);
  }
  return out;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function formatDate(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours(), m = d.getMinutes();
  return `${d.getDate()} ${MONTHS[d.getMonth()]}. ${d.getFullYear()} ${((h % 12) || 12)}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** Collections the foundation owns: user, instance, settings, prefs, flag types, flags, favorites, recents, activity, integrations. */
const shared: Collector = (db, user) => {
  const userId = user.id, visible = recordFilter(db, user);
  const settings = Object.fromEntries(all<{ section: string; json: string }>(db, 'SELECT section, value AS json FROM settings').map((r) => [r.section, JSON.parse(r.json)]));
  const general = (settings.general ?? {}) as Record<string, unknown>;
  const name = user.name;
  const words = name.split(/\s+/).filter(Boolean);
  return {
    user: { name, short: words.length > 1 ? `${words[0]} ${words[words.length - 1]!.charAt(0)}.` : (words[0] ?? ''), first: words[0] ?? '', role: user.role, email: user.email },
    passwordAccess: passwordAccess(db, user).clients,
    instance: String(general.instance ?? 'Atlas'),
    settings: { ...(settings.security ?? {}), ...(settings.design ?? {}), ...general },
    prefs: { theme: 'dark', cols: {}, collapsed: {}, visits: {}, hideEmpty: false, sidebarHidden: false, asideHidden: false, dash: { order: [], hidden: [] } },
    flagTypes: all(db, 'SELECT id, name, color FROM flag_types ORDER BY position'),
    flags: all<{ id: string; record_type: string; record_id: string; flag_type_id: string; description: string; created_by: string | null; created_at: string }>(db, 'SELECT * FROM flags ORDER BY created_at DESC')
      .filter((f) => visible(f.record_type, f.record_id))
      .map((f) => ({ id: f.id, type: f.record_type, record: f.record_id, flag: f.flag_type_id, desc: f.description, by: f.created_by ?? '', date: f.created_at.slice(0, 10) })),
    favorites: all<{ record_type: string; record_id: string }>(db, 'SELECT record_type, record_id FROM favorites WHERE user_id = ? ORDER BY created_at DESC', userId)
      .filter((f) => visible(f.record_type, f.record_id))
      .map((f) => ({ type: f.record_type, id: f.record_id })),
    recents: all<{ record_type: string; record_id: string }>(db, 'SELECT record_type, record_id FROM recents WHERE user_id = ? ORDER BY updated_at DESC LIMIT 10', userId)
      .filter((r) => visible(r.record_type, r.record_id))
      .map((r) => ({ type: r.record_type, id: r.record_id })),
    activity: all<{ actor_name: string; title: string; action: string; record_type: string | null; record_id: string | null; company_id: string | null; created_at: string }>(db, 'SELECT * FROM activity_log ORDER BY created_at DESC, rowid DESC LIMIT 300')
      .filter((e) => visible(e.record_type, e.record_id, e.company_id)).slice(0, 60)
      .map((e) => ({ who: e.actor_name, title: e.title, action: e.action, at: e.created_at, ...(e.record_type && e.record_id ? { type: e.record_type, id: e.record_id, company: e.company_id ?? undefined } : {}) })),
    integrations: all<{ name: string; next_run: string | null }>(db, 'SELECT name, next_run FROM integrations ORDER BY name')
      .map((i) => ({ name: i.name, next: i.next_run ? formatDate(i.next_run) : '' })),
  };
};

export async function collectWorkspace(db: DB, user: SessionUser): Promise<Collections> {
  const out: Collections = await shared(db, user);
  for (const c of await loadCollectors()) Object.assign(out, await c(db, user));
  return out;
}

export { shared as sharedCollector };
