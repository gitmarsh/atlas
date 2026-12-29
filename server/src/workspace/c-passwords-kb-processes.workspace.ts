/* Slice C workspace collector: passwords, vault, KB articles, processes and process runs, in the
   prototype's App.db shape (see assets/data.js and syncProcess in app-more.js). Secrets are never included. */
import type { SessionUser } from '../auth.js';
import type { DB } from '../db.js';
import { passwordAccess } from '../identity/access.js';
import type { Collections } from './registry.js';
import { templateJson, type TemplateRow } from '../routes/process-templates.routes.js';
import { pwnedCheckOn } from '../slices/pwned.js';
import { linkJson, passwordTargets } from '../integrations/password-sync.js';
import { creatorName } from '../slices/shared.js';
import { parseCidr, firstFree, utilization } from '../slices/cidr.js';

interface PasswordRow { id: string; company_id: string; name: string; username: string; secret: string; url: string; notes: string; asset_id: string | null; otp: string; folder: string; pwned_count: number | null; password_changed_at: string | null; created_at: string; updated_at: string; created_by: string | null }
interface VaultRow { id: string; user_id: string; name: string; username: string; secret: string; url: string; notes: string; created_at: string; updated_at: string; created_by: string | null }
interface ArticleRow { id: string; company_id: string | null; name: string; folder: string; html: string; public: number; archived: number; created_at: string; updated_at: string; created_by: string | null }
interface ProcessRow { id: string; company_id: string; name: string; description: string; tasks: string; created_at: string; updated_at: string; created_by: string | null }
interface RunRow { id: string; process_id: string; started_at: string; started_by: string; done: string }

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

export default function collect(db: DB, user: SessionUser): Collections {
  const access = passwordAccess(db, user);
  const creator = (id: string | null) => creatorName(db, id);

  const pwned = pwnedCheckOn(db);
  const templates = (db.prepare('SELECT * FROM process_templates ORDER BY name COLLATE NOCASE').all() as unknown as TemplateRow[]).map(templateJson);
  const received = new Set((db.prepare("SELECT DISTINCT password_id FROM password_shares WHERE submission <> ''").all() as { password_id: string }[]).map((r) => r.password_id));
  const passwords = db.prepare('SELECT * FROM passwords ORDER BY name COLLATE NOCASE').all().filter((r) => access.has((r as unknown as PasswordRow).company_id)).map((r) => {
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
      synced: linkJson(db, p.id),
      created: p.created_at,
      updated: p.updated_at,
      createdBy: creator(p.created_by),
    };
  });

  const vault = db.prepare('SELECT * FROM vault WHERE user_id = ? ORDER BY name COLLATE NOCASE').all(user.id).map((r) => {
    const v = r as unknown as VaultRow;
    return { id: v.id, name: v.name, username: v.username, url: v.url, notes: v.notes, hasPassword: v.secret !== '', created: v.created_at, updated: v.updated_at, createdBy: creator(v.created_by) };
  });

  const articles = db.prepare('SELECT * FROM articles ORDER BY name COLLATE NOCASE').all().map((r) => {
    const a = r as unknown as ArticleRow;
    return {
      id: a.id,
      company: a.company_id ?? '',
      name: a.name,
      folder: a.folder,
      html: a.html,
      public: a.public === 1,
      archived: a.archived === 1,
      created: a.created_at,
      updated: a.updated_at,
      createdBy: creator(a.created_by),
    };
  });

  const runs = db.prepare('SELECT * FROM process_runs ORDER BY started_at DESC, id').all().map((r) => {
    const run = r as unknown as RunRow;
    return { id: run.id, process: run.process_id, started: run.started_at, by: run.started_by, done: parseDone(run.done) };
  });

  const processes = db.prepare('SELECT * FROM processes ORDER BY name COLLATE NOCASE').all().map((r) => {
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

  const websites = db.prepare('SELECT * FROM websites ORDER BY name COLLATE NOCASE').all().map((r) => {
    const w = r as { id: string; company_id: string; name: string; notes: string; status: string; monitored_at: string | null; checked_at: string | null; domain_expires: string | null; ssl_expires: string | null };
    return { id: w.id, company: w.company_id, name: w.name, notes: w.notes, status: w.status, monitored: w.monitored_at, checked: w.checked_at, domainExpires: w.domain_expires, sslExpires: w.ssl_expires };
  });

  const networks = db.prepare('SELECT * FROM networks ORDER BY name COLLATE NOCASE').all().map((r) => {
    const n = r as { id: string; company_id: string; name: string; cidr: string; description: string; vlan: string; notes: string; assigned: number };
    const info = parseCidr(n.cidr);
    const subs = db.prepare('SELECT id, cidr, name, description FROM network_subnets WHERE network_id = ? ORDER BY cidr').all(n.id) as { id: string; cidr: string; name: string; description: string }[];
    const assigned = info ? Math.min(n.assigned + subs.reduce((s, x) => s + (parseCidr(x.cidr)?.total ?? 0), 0), info.total) : n.assigned;
    const usable = info ? info.usable : 0, first = info ? firstFree(info, assigned) : null;
    return {
      id: n.id, company: n.company_id, cidr: n.cidr, name: n.name, description: n.description, vlan: n.vlan, notes: n.notes,
      subnets: subs.length, subnetItems: subs, tracked: n.assigned, assigned, firstFree: first ? first : '', utilization: utilization(assigned, usable) + '%',
    };
  });

  const vlans = db.prepare('SELECT id, company_id AS company, name, tag, description, notes FROM vlans ORDER BY tag').all();

  const racks = db.prepare('SELECT * FROM racks ORDER BY name COLLATE NOCASE').all().map((r) => {
    const k = r as { id: string; company_id: string; name: string; height: number; start: number };
    const units = db.prepare('SELECT unit, asset_id, label FROM rack_units WHERE rack_id = ? ORDER BY unit').all(k.id) as { unit: number; asset_id: string | null; label: string | null }[];
    const map: Record<string, { a: string } | { r: string }> = {};
    for (const u of units) map[String(u.unit)] = u.asset_id ? { a: u.asset_id } : { r: u.label ?? '' };
    return { id: k.id, company: k.company_id, name: k.name, height: k.height, start: k.start, units: map, utilization: Math.round((units.length / k.height) * 100) + '%', power: '0%', draw: '0%' };
  });

  return { templates, passwords, passwordTargets: passwordTargets(db).filter((t) => access.has(t.company)), vault, articles, processes, runs, websites, networks, vlans, racks };
}
