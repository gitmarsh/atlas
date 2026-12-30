/* Knowledge base (slice C): articles scoped to a company, or company-less for the Central KB.
   Archived articles are hidden from the default list and restored through /archive. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { randomBytes } from 'node:crypto';
import { newId, nowIso, tx, all, one, run } from '../db.js';
import { fileHeaders, keepInlineImages, openFile, type FileRow } from '../lib/files.js';
import { getSettings } from '../identity/shared.js';
import { ApiError, parse } from '../http.js';
import { removeRecordMeta } from '../records.js';
import { docClash, settleDoc } from '../integrations/doc-sync.js';
import { docJson, refuseCopy } from '../integrations/doc-links.js';
import { docsProvider } from '../integrations/doc-providers.js';
import { asProblem } from '../integrations/types.js';
import { companyName, creatorName, log, meta, requireCompany, params, query } from '../slices/shared.js';

interface ArticleRow {
  id: string;
  company_id: string | null;
  name: string;
  folder: string;
  html: string;
  public: number;
  archived: number;
  share_token: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

export const articleSchema = z.object({
  name: z.string().trim().min(1, 'Title is required').max(300, 'Keep it under 300 characters'),
  folder: z.string().trim().max(200, 'Keep it under 200 characters').default(''),
  html: z.string().max(30_000_000, 'The article is too large').default(''),
  public: z.boolean().default(false),
});

/** Adds an article of a client. Runs inside a transaction of the caller. */
export function insertArticle(db: RequestContext['db'], req: FastifyRequest, companyId: string, body: z.infer<typeof articleSchema>): ArticleRow {
  const now = nowIso(), id = newId('kb');
  const row: ArticleRow = { id, company_id: companyId, name: body.name, folder: body.folder, html: keepInlineImages(db, body.html, 'article', id, req.user!.name), public: body.public ? 1 : 0, archived: 0, share_token: null, created_at: now, updated_at: now, created_by: req.user!.id };
  db.prepare('INSERT INTO articles (id, company_id, name, folder, html, "public", archived, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(row.id, row.company_id, row.name, row.folder, row.html, row.public, row.archived, row.created_at, row.updated_at, row.created_by);
  log(db, req, { action: 'created', title: row.name, record: { type: 'article', id }, companyId });
  return row;
}

function present(db: RequestContext['db'], r: ArticleRow, withCompany: boolean) {
  return {
    id: r.id,
    company: r.company_id,
    name: r.name,
    folder: r.folder,
    html: r.html,
    public: r.public === 1,
    archived: r.archived === 1,
    share: r.share_token,
    synced: docJson(db, 'article', r.id),
    ...(withCompany ? { companyName: companyName(db, r.company_id) } : {}),
    ...meta(r, creatorName(db, r.created_by)),
  };
}

function load(db: RequestContext['db'], id: string): ArticleRow {
  const row = db.prepare('SELECT * FROM articles WHERE id = ?').get(id) as ArticleRow | undefined;
  if (!row) throw ApiError.notFound('Article');
  return row;
}

/** `?archived=` filter: unset or `false` lists active articles, `true` archived ones, `all` both. */
function archivedClause(value: unknown): string {
  if (value === 'true') return 'archived = 1';
  if (value === 'all') return '1 = 1';
  return 'archived = 0';
}

const articles: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx;
  /** Pictures pasted into the text come along with it. */
  const LARGE = { bodyLimit: 40 * 1024 * 1024 };

  app.get('/api/companies/:cid/articles', async (req) => {
    const company = requireCompany(db, params(req).cid);
    const f = archivedClause(query(req).archived);
    const rows = all<ArticleRow>(db, `SELECT * FROM articles WHERE company_id = ? AND ${f} ORDER BY name COLLATE NOCASE`, company.id);
    return { items: rows.map((r) => present(db, r, false)) };
  });

  app.post('/api/companies/:cid/articles', LARGE, async (req, reply) => {
    const company = requireCompany(db, params(req).cid);
    const body = parse(articleSchema, req.body);
    const row = tx(db, () => insertArticle(db, req, company.id, body));
    return reply.code(201).send(present(db, row, false));
  });

  app.get('/api/companies/:cid/article-folders', async (req) => {
    const company = requireCompany(db, params(req).cid);
    const rows = db.prepare('SELECT folder, COUNT(*) AS count FROM articles WHERE company_id = ? AND archived = 0 AND folder <> \'\' GROUP BY folder ORDER BY folder COLLATE NOCASE').all(company.id) as { folder: string; count: number }[];
    return { items: rows.map((r) => ({ name: r.folder, count: r.count })) };
  });

  /* Central KB: articles with no company. */
  app.get('/api/kb', async (req) => {
    const f = archivedClause(query(req).archived);
    const rows = all<ArticleRow>(db, `SELECT * FROM articles WHERE company_id IS NULL AND ${f} ORDER BY name COLLATE NOCASE`);
    return { items: rows.map((r) => present(db, r, false)) };
  });

  app.post('/api/kb', LARGE, async (req, reply) => {
    const body = parse(articleSchema, req.body);
    const id = newId('kb');
    const now = nowIso();
    const row: ArticleRow = {
      id,
      company_id: null,
      name: body.name,
      folder: body.folder,
      html: body.html,
      public: body.public ? 1 : 0,
      archived: 0,
      share_token: null,
      created_at: now,
      updated_at: now,
      created_by: req.user!.id,
    };
    tx(db, () => {
      row.html = keepInlineImages(db, row.html, 'article', id, req.user!.name);
      db.prepare('INSERT INTO articles (id, company_id, name, folder, html, "public", archived, created_at, updated_at, created_by) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.id, row.name, row.folder, row.html, row.public, row.archived, row.created_at, row.updated_at, row.created_by);
      log(db, req, { action: 'created', title: row.name, record: { type: 'article', id } });
    });
    return reply.code(201).send(present(db, row, false));
  });

  /* Global list across every company (the "all articles" view). */
  app.get('/api/global/articles', async (req) => {
    const f = archivedClause(query(req).archived);
    const rows = all<ArticleRow>(db, `SELECT * FROM articles WHERE ${f} ORDER BY name COLLATE NOCASE`);
    return { items: rows.map((r) => present(db, r, true)) };
  });

  app.get('/api/articles/:id', async (req) => present(db, load(db, params(req).id), true));

  app.put('/api/articles/:id', LARGE, async (req) => {
    const body = parse(articleSchema.partial(), req.body);
    const row = load(db, params(req).id);
    const next: ArticleRow = {
      ...row,
      name: body.name ?? row.name,
      folder: body.folder ?? row.folder,
      html: body.html ?? row.html,
      public: body.public === undefined ? row.public : body.public ? 1 : 0,
      updated_at: nowIso(),
    };
    // Whether the client sees it in the portal stays up to Atlas, also for a copy.
    if (next.name !== row.name || next.folder !== row.folder || next.html !== row.html) refuseCopy(db, 'article', row.id);
    tx(db, () => {
      if (body.html !== undefined) next.html = keepInlineImages(db, next.html, 'article', row.id, req.user!.name);
      db.prepare('UPDATE articles SET name = ?, folder = ?, html = ?, "public" = ?, updated_at = ? WHERE id = ?')
        .run(next.name, next.folder, next.html, next.public, next.updated_at, next.id);
      log(db, req, { action: 'updated', title: next.name, record: { type: 'article', id: next.id }, companyId: next.company_id });
    });
    return present(db, next, true);
  });

  app.post('/api/articles/:id/archive', async (req) => {
    const body = parse(z.object({ archived: z.boolean() }), req.body);
    const row = load(db, params(req).id);
    refuseCopy(db, 'article', row.id);
    tx(db, () => {
      db.prepare('UPDATE articles SET archived = ?, updated_at = ? WHERE id = ?').run(body.archived ? 1 : 0, nowIso(), row.id);
      log(db, req, { action: body.archived ? 'archived' : 'restored', title: row.name, record: { type: 'article', id: row.id }, companyId: row.company_id });
    });
    row.archived = body.archived ? 1 : 0;
    row.updated_at = nowIso();
    return present(db, row, true);
  });

  app.delete('/api/articles/:id', async (req) => {
    const row = load(db, params(req).id);
    tx(db, () => {
      db.prepare('DELETE FROM articles WHERE id = ?').run(row.id);
      removeRecordMeta(db, 'article', row.id);
      log(db, req, { action: 'deleted', title: row.name, record: { type: 'article', id: row.id }, companyId: row.company_id });
    });
    return { ok: true };
  });

  /* ---------- in step with the documentation of a provider ---------- */

  app.get('/api/articles/:id/sync', async (req) => docClash(db, 'article', load(db, params(req).id).id, docsProvider).catch(asProblem));
  app.post('/api/articles/:id/sync', async (req) => {
    const { keep } = parse(z.object({ keep: z.enum(['atlas', 'theirs']).optional() }), req.body ?? {}), row = load(db, params(req).id);
    await settleDoc(db, 'article', row.id, docsProvider, keep).catch(asProblem);
    if (keep) log(db, req, { action: `kept the ${keep === 'atlas' ? 'Atlas' : 'synced'} version of`, title: row.name, record: { type: 'article', id: row.id }, companyId: row.company_id });
    return present(db, load(db, row.id), true);
  });

  /* ---------- public link: anybody who has it can read the article ---------- */

  const sharing = () => getSettings<{ sharing?: boolean }>(db, 'security')?.sharing !== false;

  app.post('/api/articles/:id/share', async (req) => {
    if (!sharing()) throw ApiError.forbidden('An administrator turned off sharing outside Atlas');
    const row = load(db, params(req).id), token = row.share_token ?? randomBytes(24).toString('base64url');
    tx(db, () => {
      run(db, 'UPDATE articles SET share_token = ? WHERE id = ?', token, row.id);
      if (!row.share_token) log(db, req, { action: 'made a public link for', title: row.name, record: { type: 'article', id: row.id }, companyId: row.company_id });
    });
    return { share: token };
  });
  app.delete('/api/articles/:id/share', async (req) => {
    const row = load(db, params(req).id);
    tx(db, () => {
      run(db, 'UPDATE articles SET share_token = NULL WHERE id = ?', row.id);
      log(db, req, { action: 'removed the public link of', title: row.name, record: { type: 'article', id: row.id }, companyId: row.company_id });
    });
    return { ok: true };
  });

  const shared = (token: unknown): ArticleRow => {
    const row = sharing() && typeof token === 'string' && token.length > 20 ? one<ArticleRow>(db, 'SELECT * FROM articles WHERE share_token = ? AND archived = 0', token) : undefined;
    if (!row) throw new ApiError(404, 'not_found', 'This article is no longer shared');
    return row;
  };
  ctx.publicPaths.add('/api/public/article');
  ctx.publicPaths.add('/api/public/article/file');
  app.get('/api/public/article', async (req, reply) => {
    const { token } = query(req), a = shared(token);
    const html = a.html.replace(/\/api\/files\/(file_[\w-]+)/g, (_m, id: string) => `/api/public/article/file?token=${token}&id=${id}`);
    return reply.header('Cache-Control', 'no-store').send({ name: a.name, html, updated: a.updated_at });
  });
  /** Only pictures that belong to the shared article. */
  app.get('/api/public/article/file', async (req, reply) => {
    const { token, id } = query(req), f = one<FileRow>(db, "SELECT * FROM files WHERE id = ? AND record_type = 'article' AND record_id = ? AND kind = 'inline'", id ?? '', shared(token).id);
    if (!f) throw ApiError.notFound('File');
    return reply.headers({ ...fileHeaders(f), 'Cache-Control': 'private, max-age=300' }).send(openFile(db, f));
  });
};

export default articles;
