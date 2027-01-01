/* Slice C workspace collector: passwords, vault, KB articles, processes and process runs, in the
   prototype's App.db shape (see assets/data.js and syncProcess in app-more.js). Secrets are never included. */
import type { Details } from '../automation/monitor.js';
import { mapSeq } from '../lib/seq.js';
import { foundOf } from '../lib/site-facts.js';
import type { SessionUser } from '../auth.js';
import { all, type DB } from '../db.js';
import { passwordAccess } from '../identity/access.js';
import type { Collections } from './registry.js';
import { templateJson, type TemplateRow } from '../routes/process-templates.routes.js';
import { pwnedCheckOn } from '../slices/pwned.js';
import { docJsonAll } from '../integrations/doc-links.js';
import { linksJson, passwordTargets, sendingClients } from '../integrations/password-sync.js';
import { byAddress, networkJson, type NetworkRow } from '../slices/networks.js';
import { rackDetails, rackFigures, type RackRow } from '../routes/racks.routes.js';

interface PasswordRow { id: string; company_id: string; name: string; username: string; secret: string; url: string; notes: string; asset_id: string | null; otp: string; folder: string; pwned_count: number | null; password_changed_at: string | null; created_at: string; updated_at: string; created_by: string | null; atlas_only: number }
interface VaultRow { id: string; user_id: string; name: string; username: string; secret: string; url: string; notes: string; folder: string; created_at: string; updated_at: string; created_by: string | null }
interface ArticleRow { id: string; company_id: string | null; name: string; folder: string; html: string; rev: number; text_by: string; public: number; archived: number; share_token: string | null; created_at: string; updated_at: string; created_by: string | null }
interface ProcessRow { id: string; company_id: string; name: string; description: string; tasks: string; created_at: string; updated_at: string; created_by: string | null }
interface RunRow { id: string; process_id: string; started_at: string; started_by: string; done: string; assignee_id: string | null; due: string | null }

interface Task { name: string; desc: string; subs: string[] }

function parseTasks(json: string): Task[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as Task[]) : [];
  } catch {
    return [];
  }
}
function parseDone(json: string): Record<string, boolean> {
  try {
    const v = JSON.parse(json) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}
function validKeys(tasks: Task[]): Set<string> {
  const keys = new Set<string>();
  tasks.forEach((t, i) => t.subs.forEach((_s, j) => keys.add(`${i}.${j}`)));
  return keys;
}
/** Number of existing subtasks ticked in a run (stale keys never count, as in processes.routes.ts). */
function doneCount(tasks: Task[], done: Record<string, boolean>): number {
  const keys = validKeys(tasks);
  return Object.keys(done).filter((k) => done[k] && keys.has(k)).length;
}

export default async function collect(db: DB, user: SessionUser): Promise<Collections> {
  const access = await passwordAccess(db, user);
  const names = new Map((await all<{ id: string; name: string }>(db, 'SELECT id, name FROM users')).map((u) => [u.id, u.name])), creator = (id: string | null) => names.get(id ?? '') ?? null;
  const linked = await linksJson(db, (await all<{ id: string }>(db, 'SELECT password_id AS id FROM password_links')).map((l) => l.id));

  const pwned = await pwnedCheckOn(db);
  const templates = (await db.prepare('SELECT * FROM process_templates ORDER BY name COLLATE NOCASE').all() as unknown as TemplateRow[]).map(templateJson);
  const received = new Set((await db.prepare("SELECT DISTINCT password_id FROM password_shares WHERE submission <> ''").all() as { password_id: string }[]).map((r) => r.password_id));
  const passwords = await mapSeq((await db.prepare('SELECT * FROM passwords WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE').all()).filter((r) => access.has((r as unknown as PasswordRow).company_id)), async (r) => {
    const p = r as unknown as PasswordRow;
    return {
      id: p.id,
      company: p.company_id,
      name: p.name,
      username: p.username,
      url: p.url,
      notes: p.notes,
      asset: p.asset_id ?? undefined,
      hasPassword: p.secret !== '',
      hasOtp: p.otp !== '',
      folder: p.folder,
      ...(pwned ? { pwned: p.pwned_count } : {}),
      passwordChanged: p.password_changed_at,
      received: received.has(p.id),
      synced: linked.get(p.id) ?? null,
      ...(p.atlas_only ? { atlasOnly: true } : {}),
      created: p.created_at,
      updated: p.updated_at,
      createdBy: creator(p.created_by),
    };
  });

  const vault = await mapSeq((await db.prepare('SELECT * FROM vault WHERE user_id = ? ORDER BY name COLLATE NOCASE').all(user.id)), async (r) => {
    const v = r as unknown as VaultRow;
    return { id: v.id, name: v.name, username: v.username, url: v.url, notes: v.notes, folder: v.folder, hasPassword: v.secret !== '', created: v.created_at, updated: v.updated_at, createdBy: creator(v.created_by) };
  });

  const docs = await docJsonAll(db, 'article');
  const articles = await mapSeq((await db.prepare('SELECT * FROM articles ORDER BY name COLLATE NOCASE').all()), async (r) => {
    const a = r as unknown as ArticleRow;
    return {
      id: a.id,
      company: a.company_id ?? '',
      name: a.name,
      folder: a.folder,
      html: a.html,
      rev: a.rev,
      textBy: a.text_by,
      public: a.public === 1,
      archived: a.archived === 1,
      share: a.share_token,
      synced: docs.get(a.id) ?? null,
      created: a.created_at,
      updated: a.updated_at,
      createdBy: creator(a.created_by),
    };
  });

  const runs = (await db.prepare('SELECT * FROM process_runs ORDER BY started_at DESC, id').all()).map((r) => {
    const run = r as unknown as RunRow;
    return { id: run.id, process: run.process_id, started: run.started_at, by: run.started_by, done: parseDone(run.done), assignee: run.assignee_id, due: run.due };
  });

  const processes = await mapSeq((await db.prepare('SELECT * FROM processes WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE').all()), async (r) => {
    const p = r as unknown as ProcessRow;
    const tasks = parseTasks(p.tasks);
    const total = tasks.reduce((n, t) => n + t.subs.length, 0);
    const mine = runs.filter((run) => run.process === p.id);
    const completed = mine.filter((run) => total > 0 && doneCount(tasks, run.done) >= total).length;
    return {
      id: p.id,
      company: p.company_id,
      name: p.name,
      desc: p.description,
      tasks,
      runs: mine.length,
      complete: mine.length ? Math.round((completed / mine.length) * 100) : 0,
      created: p.created_at,
      updated: p.updated_at,
      createdBy: creator(p.created_by),
    };
  });

  const websites = (await db.prepare('SELECT w.*, (SELECT ms FROM website_checks c WHERE c.website_id = w.id ORDER BY at DESC LIMIT 1) AS ms FROM websites w WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE').all()).map((r) => {
    const w = r as { id: string; company_id: string; name: string; notes: string; status: string; monitored_at: string | null; checked_at: string | null; domain_expires: string | null; ssl_expires: string | null; monitor: number; state: string; details: string; info: string; ms: number | null }, details = JSON.parse(w.details) as Details;
    return { id: w.id, company: w.company_id, name: w.name, notes: w.notes, status: w.status, monitored: w.monitored_at, checked: w.checked_at, domainExpires: w.domain_expires, sslExpires: w.ssl_expires, monitor: w.monitor === 1, state: w.state, ms: w.ms, details, info: JSON.parse(w.info) as unknown, found: foundOf(w.name, details) };
  });

  const named = new Map<string, number[]>(), networks = await mapSeq((await all<NetworkRow>(db, 'SELECT * FROM networks WHERE archived_at IS NULL')).sort(byAddress), async (r) => { const n = await networkJson(db, r, named); return { ...n, firstFree: n.firstFree ?? '', utilization: `${n.utilization}%` }; });
  const vlans = await db.prepare('SELECT id, company_id AS company, name, tag, description, notes, zone_id AS zone FROM vlans ORDER BY tag').all();
  const vlanZones = await db.prepare('SELECT id, company_id AS company, name, description, first, last FROM vlan_zones ORDER BY first').all();

  const racks = await mapSeq((await all<RackRow>(db, 'SELECT * FROM racks WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE')), async (k) => {
    const { occupied, utilization, power, draw } = await rackFigures(db, k), map: Record<string, unknown> = {};
    for (const u of occupied) map[String(u.unit)] = { ...(u.asset_id ? { a: u.asset_id } : { r: u.label ?? '' }), ...(u.watts ? { w: u.watts } : {}), ...(u.kind ? { k: u.kind } : {}), ...(u.base ? { b: u.base } : {}) };
    return { id: k.id, company: k.company_id, name: k.name, height: k.height, start: k.start, ...rackDetails(k), units: map, utilization: `${utilization}%`, power: power === null ? '—' : `${power}%`, draw: `${draw} W` };
  });

  /* Clients whose passwords go to Bitwarden by themselves, with the connection they go to. */
  const passwordsGoTo = Object.fromEntries([...await sendingClients(db)].filter(([c]) => access.has(c)));
  return { templates, passwords, passwordsGoTo, passwordTargets: (await passwordTargets(db)).filter((t) => access.has(t.company)), vault, articles, processes, runs, websites, networks, vlans, vlanZones, racks };
}
