/* GET /api/workspace — the whole workspace in the prototype's App.db shape.
   GET /api/search — mirrors App.search from app-core.js (scopes, layout filter, comprehensive deep search).
   GET /api/dashboard — the dashboard blocks. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RoutePlugin } from '../app.js';
import { all } from '../db.js';
import { parse } from '../http.js';
import { passwordAccess, recordFilter } from '../identity/access.js';
import { eachSeq, mapSeq } from '../lib/seq.js';
import { type RecordType } from '../records.js';
import { collectWorkspace } from '../workspace/registry.js';

type Hit = { type: RecordType | 'company'; id: string; name: string; companyId: string | null };

const workspace: RoutePlugin = (app, ctx) => {
  const db = ctx.db;

  app.get('/api/workspace', async (req) => {
    const ws = await collectWorkspace(db, req.user!);
    return ws;
  });

  app.get('/api/search', async (req) => {
    const q = parse(z.object({ q: z.string().max(200).default(''), scope: z.string().optional(), layout: z.string().optional(), comprehensive: z.enum(['1', 'true']).optional(), companyId: z.string().optional() }), req.query ?? {});
    const term = q.q.trim().toLowerCase();
    const access = await passwordAccess(db, req.user!);
    const out: Record<string, Hit[]> = { company: [], asset: [], password: [], article: [], process: [], website: [] };
    if (!term) return out;
    const deep = !!q.comprehensive;
    const hit = (s: unknown) => String(s ?? '').toLowerCase().includes(term);
    const has = async (table: string) => await db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
    const push = (type: RecordType | 'company', row: { id: string; name: string; company_id?: string | null }) => {
      if (q.scope && q.scope !== type) return;
      if (q.companyId && row.company_id !== q.companyId) return;
      if (req.user!.scope && (type === 'company' ? row.id : row.company_id) !== req.user!.scope) return;
      (out[type] ??= []).push({ type, id: row.id, name: row.name, companyId: row.company_id ?? null });
    };
    if (await has('companies')) (await all<{ id: string; name: string; city?: string; id_number?: string }>(db, 'SELECT id, name, city, id_number FROM companies')).forEach((c) => { if (hit(c.name) || (deep && (hit(c.city) || hit(c.id_number)))) push('company', c); });
    if (await has('assets')) {
      await eachSeq((await all<{ id: string; name: string; company_id: string | null; layout_id: string }>(db, 'SELECT id, name, company_id, layout_id FROM assets WHERE archived_at IS NULL')), async (a) => {
        if (q.layout && a.layout_id !== q.layout) return;
        const deepHit = deep && await has('asset_fields') && (await db.prepare('SELECT 1 FROM asset_fields WHERE asset_id = ? AND LOWER(value) LIKE ? AND value NOT LIKE \'v1:%\' LIMIT 1').get(a.id, `%${term}%`) !== undefined);
        if (hit(a.name) || deepHit) push('asset', a);
      });
    }
    if (await has('passwords')) (await all<{ id: string; name: string; username: string; notes: string; company_id: string }>(db, 'SELECT id, name, username, notes, company_id FROM passwords WHERE archived_at IS NULL')).filter((p) => access.has(p.company_id)).forEach((p) => { if (hit(p.name) || hit(p.username) || (deep && hit(p.notes))) push('password', p); });
    if (await has('articles')) (await all<{ id: string; name: string; html: string; company_id: string | null }>(db, 'SELECT id, name, html, company_id FROM articles')).forEach((a) => { if (hit(a.name) || (deep && hit(a.html.replace(/<[^>]+>/g, ' ')))) push('article', a); });
    if (await has('processes')) (await all<{ id: string; name: string; company_id: string }>(db, 'SELECT id, name, company_id FROM processes WHERE archived_at IS NULL')).forEach((p) => { if (hit(p.name)) push('process', p); });
    if (await has('websites')) (await all<{ id: string; name: string; company_id: string }>(db, 'SELECT id, name, company_id FROM websites WHERE archived_at IS NULL')).forEach((w) => { if (hit(w.name)) push('website', w); });
    (await all<{ id: string; name: string; description: string; body: string; company_id: string | null }>(db, 'SELECT id, name, description, body, company_id FROM scripts WHERE archived_at IS NULL')).forEach((s) => { if (hit(s.name) || (deep && (hit(s.description) || hit(s.body)))) push('script', s); });
    (await all<{ id: string; name: string; description: string; body: string; company_id: string | null }>(db, 'SELECT id, name, description, body, company_id FROM ai_assets WHERE archived_at IS NULL')).forEach((s) => { if (hit(s.name) || (deep && (hit(s.description) || hit(s.body)))) push('ai', s); });
    return out;
  });

  app.get('/api/dashboard', async (req) => {
    const userId = req.user!.id, visible = await recordFilter(db, req.user!);
    const has = async (table: string) => await db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
    const count = async (table: string, where = '1=1') => (await has(table) ? (await db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${where}`).get() as { n: number }).n : 0);
    const record = async (type: string, id: string) => {
      if (type === 'company') return (await db.prepare('SELECT id, name, id AS company_id FROM companies WHERE id = ?').get(id) as Record<string, unknown> | undefined) ?? null;
      const table = DASH_TABLES[type];
      if (!table || !await has(table)) return null;
      return (await db.prepare(`SELECT id, name, company_id FROM ${table} WHERE id = ?`).get(id) as Record<string, unknown> | undefined) ?? null;
    };
    const ref = async (type: string, id: string) => {
      const r = visible(type, id) ? await record(type, id) : null;
      if (!r) return null;
      const companyId = type === 'company' ? r.id : r.company_id;
      return { type, id, name: r.name, companyId, companyName: companyId ? (await db.prepare('SELECT name FROM companies WHERE id = ?').get(companyId as string) as { name: string } | undefined)?.name ?? null : null, href: type === 'company' ? `#/c/${id}` : type === 'asset' ? `#/a/${id}` : type === 'password' ? `#/passwords/${id}` : type === 'article' ? `#/kba/${id}` : `#/dashboard` };
    };
    const favorites = (await mapSeq((await all<{ record_type: string; record_id: string }>(db, 'SELECT record_type, record_id FROM favorites WHERE user_id = ? ORDER BY created_at DESC', userId)), (f) => ref(f.record_type, f.record_id))).filter(Boolean);
    const flagged = (await mapSeq((await all<{ id: string; record_type: string; record_id: string; flag_type_id: string; description: string }>(db, 'SELECT id, record_type, record_id, flag_type_id, description FROM flags ORDER BY created_at DESC')), async (f) => ({ id: f.id, record: await ref(f.record_type, f.record_id), flag: await db.prepare('SELECT id, name, color FROM flag_types WHERE id = ?').get(f.flag_type_id) ?? null, description: f.description }))).filter((f) => f.record);
    const horizon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    const expiring = await has('asset_fields') ? await all<{ asset_id: string; name: string; company_id: string | null; label: string; expiry_date: string }>(db, `SELECT af.asset_id, a.name, a.company_id, af.label, af.expiry_date FROM asset_fields af JOIN assets a ON a.id = af.asset_id WHERE af.expiry_date BETWEEN ? AND ? ORDER BY af.expiry_date`, today, horizon) : [];
    const activity = await mapSeq((await all<{ actor_name: string; title: string; action: string; created_at: string; record_type: string | null; record_id: string | null; company_id: string | null }>(db, 'SELECT actor_name, title, action, created_at, record_type, record_id, company_id FROM activity_log ORDER BY created_at DESC, rowid DESC LIMIT 300')).filter((e) => visible(e.record_type, e.record_id, e.company_id)).slice(0, 8), async (e) => ({ who: e.actor_name, title: e.title, action: e.action, at: e.created_at, record: e.record_type && e.record_id ? await ref(e.record_type, e.record_id) : null }));
    const integrations = (await all<{ name: string; next_run: string | null; status: string; last_error: string | null }>(db, 'SELECT name, next_run, status, last_error FROM integrations ORDER BY name')).map((i) => ({ name: i.name, next: i.next_run, status: i.status, error: i.last_error }));
    return {
      user: (await db.prepare('SELECT name, email FROM users WHERE id = ?').get(userId) as { name: string; email: string } | undefined) ?? null,
      counts: { activeClients: await count('companies', 'archived = 0'), activeArticles: await count('articles', 'archived = 0'), activeAssets: await count('assets', 'archived_at IS NULL'), activeWebsites: await count('websites', 'archived_at IS NULL'), quality: [0, 0, 0, 0, await count('companies', 'archived = 0')] },
      favorites, flagged, expiring: await mapSeq(expiring, async (e) => ({ ...e, days: Math.round((Date.parse(e.expiry_date) - Date.parse(today)) / 86400000), companyName: e.company_id ? (await db.prepare('SELECT name FROM companies WHERE id = ?').get(e.company_id) as { name: string } | undefined)?.name ?? null : null, href: `#/a/${e.asset_id}` })), activity, integrations,
    };
  });
};

const DASH_TABLES: Record<string, string> = { asset: 'assets', password: 'passwords', article: 'articles', process: 'processes', website: 'websites', network: 'networks', rack: 'racks', script: 'scripts', ai: 'ai_assets' };

export default workspace;
