/* Workspace collectors. `GET /api/workspace` returns every collection the prototype's App.db reads,
   in the prototype's own shape, so the frontend can load once and render as it does today.
   Each slice drops a `src/workspace/<name>.workspace.ts` exporting default (db, user) => { collection: rows }.
   Modules load in file order; later collectors merge over earlier ones. */
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { SessionUser } from '../auth.js';
import { nextRun, type IntegrationRow } from '../integrations/runner.js';
import type { DB } from '../db.js';
import { fileJson, type FileRow } from '../lib/files.js';
import { aiSettings } from '../assistant/chat.js';
import { getSettings } from '../identity/shared.js';
import { museum } from '../routes/records.routes.js';
import { brandingUrls } from '../routes/branding.routes.js';
import { passwordAccess, recordFilter } from '../identity/access.js';
import { all, one } from '../db.js';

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

const ownPrefs = (db: DB, userId: string) => JSON.parse(one<{ prefs: string }>(db, 'SELECT prefs FROM users WHERE id = ?', userId)?.prefs || '{}') as Record<string, unknown>;

/** Collections the foundation owns: user, instance, settings, prefs, flag types, flags, favorites, recents, activity, integrations. */
const shared: Collector = (db, user) => {
  const userId = user.id, visible = recordFilter(db, user);
  const settings = Object.fromEntries(all<{ section: string; json: string }>(db, 'SELECT section, value AS json FROM settings').map((r) => [r.section, JSON.parse(r.json)]));
  const general = (settings.general ?? {}) as Record<string, unknown>;
  const name = user.name;
  const words = name.split(/\s+/).filter(Boolean);
  return {
    user: { name, short: words.length > 1 ? `${words[0]} ${words[words.length - 1]!.charAt(0)}.` : (words[0] ?? ''), first: words[0] ?? '', id: userId, role: user.role, email: user.email, timezone: one<{ timezone: string }>(db, 'SELECT timezone FROM users WHERE id = ?', userId)?.timezone ?? '' },
    passwordAccess: passwordAccess(db, user).clients,
    instance: String(general.instance ?? 'Atlas'),
    settings: { ...(settings.security ?? {}), ...(settings.design ?? {}), ...general },
    prefs: { theme: '', cols: {}, collapsed: {}, visits: {}, sidebarHidden: false, asideHidden: false, dash: { order: [], hidden: [] }, ...ownPrefs(db, userId) },
    prefsSaved: Object.keys(ownPrefs(db, userId)).length > 0,
    flagTypes: all(db, 'SELECT id, name, color FROM flag_types ORDER BY position'),
    flags: all<{ id: string; record_type: string; record_id: string; flag_type_id: string; description: string; created_by: string | null; created_at: string }>(db, 'SELECT * FROM flags ORDER BY created_at DESC')
      .filter((f) => visible(f.record_type, f.record_id))
      .map((f) => ({ id: f.id, type: f.record_type, record: f.record_id, flag: f.flag_type_id, desc: f.description, by: f.created_by ?? '', date: f.created_at.slice(0, 10) })),
    museum: museum(db, visible),
    gold: all<{ type: string; id: string; note: string; by: string; at: string }>(db, 'SELECT record_type AS type, record_id AS id, note, created_by AS by, created_at AS at FROM gold_standards ORDER BY created_at DESC').filter((g) => visible(g.type, g.id)),
    standards: getSettings(db, 'standards') ?? { rules: [] },
    people: all(db, "SELECT id, name FROM users WHERE role <> 'portal' ORDER BY name COLLATE NOCASE"),
    portal: { layouts: (getSettings<{ layouts?: string[] }>(db, 'portal')?.layouts ?? []), records: all<{ type: string; id: string }>(db, 'SELECT record_type AS type, record_id AS id FROM portal_records').filter((r) => visible(r.type, r.id)) },
    assistant: aiSettings(db).provider !== 'off',
    labels: all(db, 'SELECT id, name, color, substr(created_at, 1, 10) AS created FROM labels ORDER BY name COLLATE NOCASE'),
    recordLabels: all<{ label_id: string; record_type: string; record_id: string }>(db, 'SELECT label_id, record_type, record_id FROM record_labels').filter((r) => visible(r.record_type, r.record_id)).map((r) => ({ label: r.label_id, type: r.record_type, id: r.record_id })),
    files: all<FileRow>(db, "SELECT * FROM files WHERE kind = 'file' ORDER BY name COLLATE NOCASE").filter((f) => visible(f.record_type, f.record_id)).map(fileJson),
    photos: all<FileRow>(db, "SELECT * FROM files WHERE kind = 'photo' ORDER BY name COLLATE NOCASE").map((f) => ({ ...fileJson(f), company: f.record_id, folder: f.folder_id ?? '' })),
    photoFolders: all(db, 'SELECT id, company_id AS company, name FROM photo_folders ORDER BY name COLLATE NOCASE'),
    branding: brandingUrls(db),
    favorites: all<{ record_type: string; record_id: string }>(db, 'SELECT record_type, record_id FROM favorites WHERE user_id = ? ORDER BY created_at DESC', userId)
      .filter((f) => visible(f.record_type, f.record_id))
      .map((f) => ({ type: f.record_type, id: f.record_id })),
    recents: all<{ record_type: string; record_id: string }>(db, 'SELECT record_type, record_id FROM recents WHERE user_id = ? ORDER BY updated_at DESC LIMIT 10', userId)
      .filter((r) => visible(r.record_type, r.record_id))
      .map((r) => ({ type: r.record_type, id: r.record_id })),
    activity: all<{ actor_name: string; title: string; action: string; record_type: string | null; record_id: string | null; company_id: string | null; created_at: string }>(db, 'SELECT * FROM activity_log ORDER BY created_at DESC, rowid DESC LIMIT 300')
      .filter((e) => visible(e.record_type, e.record_id, e.company_id)).slice(0, 60)
      .map((e) => ({ who: e.actor_name, title: e.title, action: e.action, at: e.created_at, ...(e.record_type && e.record_id ? { type: e.record_type, id: e.record_id, company: e.company_id ?? undefined } : {}) })),
    integrations: all<IntegrationRow>(db, 'SELECT * FROM integrations ORDER BY name').map((i) => ({ id: i.id, name: i.name, provider: i.provider, status: i.status, next: nextRun(i) ?? '', error: i.last_error ?? '' })),
  };
};

export async function collectWorkspace(db: DB, user: SessionUser): Promise<Collections> {
  const out: Collections = await shared(db, user);
  for (const c of await loadCollectors()) Object.assign(out, await c(db, user));
  return out;
}

export { shared as sharedCollector };
