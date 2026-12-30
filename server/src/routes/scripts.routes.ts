/* Scripts: a library for everybody, and those of each client. Atlas keeps them, it never runs one. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { ask } from '../assistant/ask.js';
import { LANGUAGES, scriptPrompt, scriptTurns, splitAnswer, type Language } from '../assistant/scripts.js';
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError, parse } from '../http.js';
import { getSettings } from '../identity/shared.js';
import { findSecrets, Mask } from '../lib/script-secrets.js';
import { removeRecordMeta } from '../records.js';
import { companyName, creatorName, log, meta, params, requireCompany } from '../slices/shared.js';

export interface ScriptRow { id: string; company_id: string | null; name: string; language: Language; folder: string; description: string; body: string; from_id: string | null; from_at: string | null; archived_at: string | null; created_at: string; updated_at: string; created_by: string | null; updated_by: string }
interface VersionRow { id: string; script_id: string; body: string; saved_at: string; saved_by: string }

const KEEP = 50, MOST = 400_000;
const language = z.enum(Object.keys(LANGUAGES) as [Language, ...Language[]]);
const text = z.string().max(MOST, 'The script is too long').transform((s) => s.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, ''));
const schema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200, 'Keep it under 200 characters'),
  language: language.default('powershell'),
  folder: z.string().trim().max(120, 'Keep it under 120 characters').default(''),
  description: z.string().trim().max(2000, 'Keep it under 2000 characters').default(''),
  body: text.default(''),
});
const changeSchema = z.object({ name: schema.shape.name, language, folder: z.string().trim().max(120), description: z.string().trim().max(2000), body: text }).partial().extend({
  /** `updated` of the version that was edited. When somebody saved in between, the answer is 409 instead of losing their work. */
  was: z.string().optional(),
  /** The text now is that of the library script this one came from. */
  current: z.boolean().optional(),
});

export function scriptJson(db: DB, r: ScriptRow) {
  return {
    id: r.id, company: r.company_id ?? '', name: r.name, language: r.language, folder: r.folder, description: r.description, body: r.body, from: r.from_id, fromAt: r.from_at,
    versions: one<{ n: number }>(db, 'SELECT COUNT(*) n FROM script_versions WHERE script_id = ?', r.id)!.n,
    secrets: findSecrets(r.body).map((s) => ({ line: s.line, what: s.what })), updatedBy: r.updated_by, ...meta(r, creatorName(db, r.created_by)),
  };
}

const FILE: Record<Language, { ext: string; crlf: boolean; bom: boolean }> = {
  // Windows PowerShell 5.1 takes a file without a BOM for the old system code page, which breaks every umlaut and dash.
  powershell: { ext: 'ps1', crlf: true, bom: true }, batch: { ext: 'cmd', crlf: true, bom: false }, bash: { ext: 'sh', crlf: false, bom: false }, python: { ext: 'py', crlf: false, bom: false }, text: { ext: 'txt', crlf: false, bom: false },
};

const scripts: (app: FastifyInstance, ctx: RequestContext) => void = (app, { db }) => {
  const LARGE = { bodyLimit: 4 * 1024 * 1024 };
  const load = (id: string): ScriptRow => { const r = one<ScriptRow>(db, 'SELECT * FROM scripts WHERE id = ?', id); if (!r) throw ApiError.notFound('Script'); return r; };
  const list = (where: string, ...args: string[]) => ({ items: all<ScriptRow>(db, `SELECT * FROM scripts WHERE archived_at IS NULL AND ${where} ORDER BY name COLLATE NOCASE`, ...args).map((r) => scriptJson(db, r)) });
  const create = (user: { id: string; name: string }, companyId: string | null, b: z.infer<typeof schema>, from: ScriptRow | null = null): ScriptRow => {
    const id = newId('scr'), now = nowIso();
    run(db, 'INSERT INTO scripts (id, company_id, name, language, folder, description, body, from_id, from_at, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, companyId, b.name, b.language, b.folder, b.description, b.body, from?.id ?? null, from?.updated_at ?? null, now, now, user.id, user.name);
    return load(id);
  };

  app.get('/api/companies/:cid/scripts', async (req) => list('company_id = ?', requireCompany(db, params(req).cid).id));
  app.get('/api/scripts', async () => list('company_id IS NULL'));
  app.get('/api/global/scripts', async () => list('1 = 1'));

  for (const [url, client] of [['/api/companies/:cid/scripts', true], ['/api/scripts', false]] as const) {
    app.post(url, LARGE, async (req, reply) => {
      const companyId = client ? requireCompany(db, params(req).cid).id : null, body = parse(schema, req.body);
      const row = tx(db, () => { const r = create(req.user!, companyId, body); log(db, req, { action: 'created', title: r.name, record: { type: 'script', id: r.id }, companyId }); return r; });
      return reply.code(201).send(scriptJson(db, row));
    });
  }

  app.get('/api/scripts/:id', async (req) => scriptJson(db, load(params(req).id)));

  app.put('/api/scripts/:id', LARGE, async (req) => {
    const b = parse(changeSchema, req.body), user = req.user!;
    return tx(db, () => {
      const row = load(params(req).id);
      if (b.was && b.was !== row.updated_at) throw new ApiError(409, 'conflict', `${row.updated_by || 'Somebody'} saved this script while you were working on it`);
      const source = b.current && row.from_id ? one<ScriptRow>(db, 'SELECT * FROM scripts WHERE id = ?', row.from_id) : null;
      if (b.body !== undefined && b.body !== row.body && row.body.trim()) {
        run(db, 'INSERT INTO script_versions (id, script_id, body, saved_at, saved_by) VALUES (?, ?, ?, ?, ?)', newId('sv'), row.id, row.body, row.updated_at, row.updated_by);
        run(db, 'DELETE FROM script_versions WHERE script_id = ? AND id NOT IN (SELECT id FROM script_versions WHERE script_id = ? ORDER BY saved_at DESC, rowid DESC LIMIT ?)', row.id, row.id, KEEP);
      }
      run(db, 'UPDATE scripts SET name = ?, language = ?, folder = ?, description = ?, body = ?, from_at = ?, updated_at = ?, updated_by = ? WHERE id = ?',
        b.name ?? row.name, b.language ?? row.language, b.folder ?? row.folder, b.description ?? row.description, b.body ?? row.body, source?.updated_at ?? row.from_at, nowIso(), user.name, row.id);
      const next = load(row.id);
      log(db, req, { action: 'updated', title: next.name, record: { type: 'script', id: row.id }, companyId: row.company_id });
      return scriptJson(db, next);
    });
  });

  app.delete('/api/scripts/:id', async (req) => {
    const row = load(params(req).id);
    tx(db, () => {
      run(db, 'DELETE FROM scripts WHERE id = ?', row.id);
      removeRecordMeta(db, 'script', row.id);
      log(db, req, { action: 'deleted', title: row.name, record: { type: 'script', id: row.id }, companyId: row.company_id });
    });
    return { ok: true };
  });

  /** A client gets a script of its own, which can then differ. */
  app.post('/api/scripts/:id/copy', async (req, reply) => {
    const row = load(params(req).id), { companyId, name } = parse(z.object({ companyId: z.string().nullable(), name: schema.shape.name.optional() }), req.body), to = companyId ? requireCompany(db, companyId) : null;
    const made = tx(db, () => {
      const r = create(req.user!, to?.id ?? null, { ...row, name: name ?? row.name }, to && !row.company_id ? row : null);
      log(db, req, { action: `copied to ${to?.name ?? 'the script library'}`, title: row.name, record: { type: 'script', id: r.id }, companyId: to?.id ?? null });
      return r;
    });
    return reply.code(201).send(scriptJson(db, made));
  });

  app.get('/api/scripts/:id/versions', async (req) => ({ items: all<VersionRow & { lines: number }>(db, "SELECT id, saved_at, saved_by, length(body) - length(replace(body, char(10), '')) + 1 AS lines FROM script_versions WHERE script_id = ? ORDER BY saved_at DESC, rowid DESC", load(params(req).id).id).map((v) => ({ id: v.id, at: v.saved_at, by: v.saved_by, lines: v.lines })) }));
  app.get('/api/scripts/:id/versions/:vid', async (req) => {
    const v = one<VersionRow>(db, 'SELECT * FROM script_versions WHERE id = ? AND script_id = ?', (req.params as { vid: string }).vid, load(params(req).id).id);
    if (!v) throw ApiError.notFound('Version');
    return { id: v.id, at: v.saved_at, by: v.saved_by, body: v.body };
  });

  app.get('/api/scripts/:id/download', async (req, reply) => {
    const row = load(params(req).id), f = FILE[row.language], base = row.name.replace(/\.(ps1|sh|py|cmd|bat|txt)$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim() || 'script', name = `${base}.${f.ext}`;
    const body = (f.bom ? '\uFEFF' : '') + (f.crlf ? row.body.replace(/\n/g, '\r\n') : row.body);
    return reply.header('Content-Type', 'application/octet-stream').header('Cache-Control', 'no-store').header('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`).send(Buffer.from(body, 'utf8'));
  });

  /* ---------- the assistant beside the editor ---------- */
  const askSchema = z.object({
    name: z.string().max(200).default(''), language, body: text.default(''), selection: z.string().max(100_000).default(''), companyId: z.string().nullable().default(null),
    turns: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().min(1).max(30_000) })).min(1).max(20).refine((t) => t[0]!.role === 'user' && t[t.length - 1]!.role === 'user', 'Say what you need'),
  });
  app.post('/api/assistant/script', LARGE, async (req) => {
    const b = parse(askSchema, req.body), user = req.user!, mask = new Mask();
    if (b.body.length > 120_000) throw ApiError.badRequest('The script is too long for the assistant. Mark the part it should look at and paste that into a script of its own');
    const prompt = scriptPrompt({ instance: getSettings<{ instance?: string }>(db, 'general')?.instance ?? 'Atlas', person: user.name, client: b.companyId ? companyName(db, b.companyId) : null, language: b.language, today: nowIso().slice(0, 10) });
    // The script first, so that a value it gives away is also hidden where the conversation repeats it.
    const body = mask.hide(b.body), selection = mask.hide(b.selection), turns = b.turns.map((t) => ({ role: t.role, text: mask.hide(t.text) }));
    const res = await ask(db, user, scriptTurns(turns, { name: b.name || 'New script', body, selection }), prompt), parts = splitAnswer(res.text, body);
    return { text: parts.text, code: parts.code === null ? null : mask.show(parts.code), sources: res.sources, hidden: mask.size };
  });
};

export default scripts;
