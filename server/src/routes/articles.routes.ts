/* Knowledge base (slice C): articles scoped to a company, or company-less for the Central KB.
   Archived articles are hidden from the default list and restored through /archive. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';
import { newId, nowIso, tx, all, one, run } from '../db.js';
import { changeText, presence, type ArticleText } from '../lib/article-text.js';
import { fileHeaders, keepInlineImages, openFile, storeUpload, type FileRow } from '../lib/files.js';
import { getSettings } from '../identity/shared.js';
import { ApiError, parse } from '../http.js';
import { mapSeq } from '../lib/seq.js';
import { removeRecordMeta } from '../records.js';
import { docClash, settleDoc } from '../integrations/doc-sync.js';
import { docJson, refuseCopy } from '../integrations/doc-links.js';
import { docsProvider } from '../integrations/doc-providers.js';
import { asProblem } from '../integrations/types.js';
import { companyName, conflict, creatorName, log, meta, requireCompany, params, query } from '../slices/shared.js';

interface ArticleRow extends ArticleText {
  company_id: string | null;
  folder: string;
  public: number;
  archived: number;
  share_token: string | null;
  created_at: string;
  created_by: string | null;
}

export const articleSchema = z.object({
  name: z.string().trim().min(1, 'Title is required').max(300, 'Keep it under 300 characters'),
  folder: z.string().trim().max(200, 'Keep it under 200 characters').default(''),
  html: z.string().max(30_000_000, 'The article is too large').default(''),
  public: z.boolean().default(false),
});
/** `rev`: the version the sender started from. `auto`: saved by itself while somebody writes. */
const changeSchema = articleSchema.partial().extend({ rev: z.number().int().optional(), auto: z.boolean().default(false) });
interface VersionRow { id: string; name: string; html: string; saved_at: string; saved_by: string }

/** Adds an article of a client. Runs inside a transaction of the caller. */
export async function insertArticle(db: RequestContext['db'], req: FastifyRequest, companyId: string, body: z.infer<typeof articleSchema>): Promise<ArticleRow> {
  const now = nowIso(), id = newId('kb');
  const row: ArticleRow = { id, company_id: companyId, name: body.name, folder: body.folder, html: await keepInlineImages(db, body.html, 'article', id, req.user!.name), public: body.public ? 1 : 0, archived: 0, share_token: null, created_at: now, updated_at: now, created_by: req.user!.id, rev: 1, text_at: now, text_by: req.user!.name, run_at: now };
  await db.prepare('INSERT INTO articles (id, company_id, name, folder, html, "public", archived, created_at, updated_at, created_by, text_at, text_by, run_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(row.id, row.company_id, row.name, row.folder, row.html, row.public, row.archived, row.created_at, row.updated_at, row.created_by, row.text_at, row.text_by, row.run_at);
  await log(db, req, { action: 'created', title: row.name, record: { type: 'article', id }, companyId });
  return row;
}

async function present(db: RequestContext['db'], r: ArticleRow, withCompany: boolean) {
  return {
    id: r.id,
    company: r.company_id,
    name: r.name,
    folder: r.folder,
    html: r.html,
    rev: r.rev,
    textBy: r.text_by,
    public: r.public === 1,
    archived: r.archived === 1,
    share: r.share_token,
    synced: await docJson(db, 'article', r.id),
    ...(withCompany ? { companyName: await companyName(db, r.company_id) } : {}),
    ...meta(r, await creatorName(db, r.created_by)),
  };
}

async function load(db: RequestContext['db'], id: string): Promise<ArticleRow> {
  const row = await db.prepare('SELECT * FROM articles WHERE id = ?').get(id) as ArticleRow | undefined;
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
  // A picture stays a stream: storeUpload counts it and stops at the limit.
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));

  app.get('/api/companies/:cid/articles', async (req) => {
    const company = await requireCompany(db, params(req).cid);
    const f = archivedClause(query(req).archived);
    const rows = await all<ArticleRow>(db, `SELECT * FROM articles WHERE company_id = ? AND ${f} ORDER BY name COLLATE NOCASE`, company.id);
    return { items: await mapSeq(rows, (r) => present(db, r, false)) };
  });

  app.post('/api/companies/:cid/articles', LARGE, async (req, reply) => {
    const company = await requireCompany(db, params(req).cid);
    const body = parse(articleSchema, req.body);
    const row = await tx(db, () => insertArticle(db, req, company.id, body));
    return reply.code(201).send(await present(db, row, false));
  });

  app.get('/api/companies/:cid/article-folders', async (req) => {
    const company = await requireCompany(db, params(req).cid);
    const rows = await db.prepare('SELECT folder, COUNT(*) AS count FROM articles WHERE company_id = ? AND archived = 0 AND folder <> \'\' GROUP BY folder ORDER BY folder COLLATE NOCASE').all(company.id) as { folder: string; count: number }[];
    return { items: rows.map((r) => ({ name: r.folder, count: r.count })) };
  });

  /* Central KB: articles with no company. */
  app.get('/api/kb', async (req) => {
    const f = archivedClause(query(req).archived);
    const rows = await all<ArticleRow>(db, `SELECT * FROM articles WHERE company_id IS NULL AND ${f} ORDER BY name COLLATE NOCASE`);
    return { items: await mapSeq(rows, (r) => present(db, r, false)) };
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
      rev: 1, text_at: now, text_by: req.user!.name, run_at: now,
    };
    await tx(db, async () => {
      row.html = await keepInlineImages(db, row.html, 'article', id, req.user!.name);
      await db.prepare('INSERT INTO articles (id, company_id, name, folder, html, "public", archived, created_at, updated_at, created_by, text_at, text_by, run_at) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.id, row.name, row.folder, row.html, row.public, row.archived, row.created_at, row.updated_at, row.created_by, row.text_at, row.text_by, row.run_at);
      await log(db, req, { action: 'created', title: row.name, record: { type: 'article', id } });
    });
    return reply.code(201).send(await present(db, row, false));
  });

  /* Global list across every company (the "all articles" view). */
  app.get('/api/global/articles', async (req) => {
    const f = archivedClause(query(req).archived);
    const rows = await all<ArticleRow>(db, `SELECT * FROM articles WHERE ${f} ORDER BY name COLLATE NOCASE`);
    return { items: await mapSeq(rows, (r) => present(db, r, true)) };
  });

  app.get('/api/articles/:id', async (req) => present(db, await load(db, params(req).id), true));

  app.put('/api/articles/:id', LARGE, async (req) => tx(db, async () => {
    const body = parse(changeSchema, req.body);
    const row = await load(db, params(req).id);
    const next: ArticleRow = {
      ...row,
      name: body.name ?? row.name,
      folder: body.folder ?? row.folder,
      html: body.html ?? row.html,
      public: body.public === undefined ? row.public : body.public ? 1 : 0,
      updated_at: nowIso(),
    };
    // Whether the client sees it in the portal stays up to Atlas, also for a copy.
    if (next.name !== row.name || next.folder !== row.folder || next.html !== row.html) await refuseCopy(db, 'article', row.id);
    if (body.rev !== undefined && body.rev !== row.rev && (next.name !== row.name || next.html !== row.html)) throw conflict(`${row.text_by || 'Somebody'} changed this article while you were writing`);
    // Before the pictures are sorted out: those of the version this makes have to stay.
    const began = await changeText(db, row, next, req.user!.name, body.auto);
    Object.assign(next, { rev: row.rev, text_at: row.text_at, text_by: row.text_by, run_at: row.run_at });
    if (body.html !== undefined) next.html = await keepInlineImages(db, next.html, 'article', row.id, req.user!.name);
    await db.prepare('UPDATE articles SET name = ?, folder = ?, html = ?, "public" = ?, updated_at = ? WHERE id = ?')
      .run(next.name, next.folder, next.html, next.public, next.updated_at, next.id);
    if (began || !body.auto) await log(db, req, { action: 'updated', title: next.name, record: { type: 'article', id: next.id }, companyId: next.company_id });
    return await present(db, next, true);
  }));

  /* ---------- earlier versions ---------- */

  app.get('/api/articles/:id/versions', async (req) => ({ items: (await all<VersionRow>(db, 'SELECT id, name, saved_at, saved_by FROM article_versions WHERE article_id = ? ORDER BY saved_at DESC, rowid DESC', (await load(db, params(req).id)).id)).map((v) => ({ id: v.id, name: v.name, at: v.saved_at, by: v.saved_by })) }));
  app.get('/api/articles/:id/versions/:vid', async (req) => {
    const v = await one<VersionRow>(db, 'SELECT * FROM article_versions WHERE id = ? AND article_id = ?', (req.params as { vid: string }).vid, (await load(db, params(req).id)).id);
    if (!v) throw ApiError.notFound('Version');
    return { id: v.id, name: v.name, html: v.html, at: v.saved_at, by: v.saved_by };
  });

  /* ---------- while somebody writes ---------- */

  const writing = presence();
  app.post('/api/articles/:id/editing', async (req) => {
    const b = parse(z.object({ tab: z.string().min(1).max(60), done: z.boolean().default(false) }), req.body), row = await load(db, params(req).id);
    return { rev: row.rev, by: row.text_by, others: writing(row.id, b.tab, req.user!, b.done) };
  });
  /** A picture on its way into the text. One that never gets there goes with a later save. */
  app.post('/api/articles/:id/pictures', async (req, reply) => {
    const row = await load(db, params(req).id); await refuseCopy(db, 'article', row.id);
    if (typeof (req.body as Readable | null)?.pipe !== 'function') throw ApiError.badRequest('Send the picture itself, as application/octet-stream');
    const f = await storeUpload(db, req.body as Readable, { kind: 'inline', record_type: 'article', record_id: row.id, name: query(req).name || 'picture', created_by: req.user!.name }, true);
    return reply.code(201).send({ url: `/api/files/${f.id}` });
  });

  app.post('/api/articles/:id/archive', async (req) => tx(db, async () => {
    const body = parse(z.object({ archived: z.boolean() }), req.body);
    const row = await load(db, params(req).id);
    await refuseCopy(db, 'article', row.id);
    await db.prepare('UPDATE articles SET archived = ?, updated_at = ? WHERE id = ?').run(body.archived ? 1 : 0, nowIso(), row.id);
    await log(db, req, { action: body.archived ? 'archived' : 'restored', title: row.name, record: { type: 'article', id: row.id }, companyId: row.company_id });
    row.archived = body.archived ? 1 : 0;
    row.updated_at = nowIso();
    return await present(db, row, true);
  }));

  app.delete('/api/articles/:id', async (req) => tx(db, async () => {
    const row = await load(db, params(req).id);
    await db.prepare('DELETE FROM articles WHERE id = ?').run(row.id);
    await removeRecordMeta(db, 'article', row.id);
    await log(db, req, { action: 'deleted', title: row.name, record: { type: 'article', id: row.id }, companyId: row.company_id });
    return { ok: true };
  }));

  /* ---------- in step with the documentation of a provider ---------- */

  app.get('/api/articles/:id/sync', async (req) => docClash(db, 'article', (await load(db, params(req).id)).id, docsProvider).catch(asProblem));
  app.post('/api/articles/:id/sync', async (req) => {
    const { keep } = parse(z.object({ keep: z.enum(['atlas', 'theirs']).optional() }), req.body ?? {}), row = await load(db, params(req).id);
    await settleDoc(db, 'article', row.id, docsProvider, keep).catch(asProblem);
    if (keep) await log(db, req, { action: `kept the ${keep === 'atlas' ? 'Atlas' : 'synced'} version of`, title: row.name, record: { type: 'article', id: row.id }, companyId: row.company_id });
    return await present(db, await load(db, row.id), true);
  });

  /* ---------- public link: anybody who has it can read the article ---------- */

  const sharing = async () => (await getSettings<{ sharing?: boolean }>(db, 'security'))?.sharing !== false;

  app.post('/api/articles/:id/share', async (req) => tx(db, async () => {
    if (!await sharing()) throw ApiError.forbidden('An administrator turned off sharing outside Atlas');
    const row = await load(db, params(req).id), token = row.share_token ?? randomBytes(24).toString('base64url');
    await run(db, 'UPDATE articles SET share_token = ? WHERE id = ?', token, row.id);
    if (!row.share_token) await log(db, req, { action: 'made a public link for', title: row.name, record: { type: 'article', id: row.id }, companyId: row.company_id });
    return { share: token };
  }));
  app.delete('/api/articles/:id/share', async (req) => tx(db, async () => {
    const row = await load(db, params(req).id);
    await run(db, 'UPDATE articles SET share_token = NULL WHERE id = ?', row.id);
    await log(db, req, { action: 'removed the public link of', title: row.name, record: { type: 'article', id: row.id }, companyId: row.company_id });
    return { ok: true };
  }));

  const shared = async (token: unknown): Promise<ArticleRow> => {
    const row = await sharing() && typeof token === 'string' && token.length > 20 ? await one<ArticleRow>(db, 'SELECT * FROM articles WHERE share_token = ? AND archived = 0', token) : undefined;
    if (!row) throw new ApiError(404, 'not_found', 'This article is no longer shared');
    return row;
  };
  ctx.publicPaths.add('/api/public/article');
  ctx.publicPaths.add('/api/public/article/file');
  app.get('/api/public/article', async (req, reply) => {
    const { token } = query(req), a = await shared(token);
    const html = a.html.replace(/\/api\/files\/(file_[\w-]+)/g, (_m, id: string) => `/api/public/article/file?token=${token}&id=${id}`);
    return reply.header('Cache-Control', 'no-store').send({ name: a.name, html, updated: a.updated_at });
  });
  /** Only pictures the shared article shows now, not those of its earlier versions. */
  app.get('/api/public/article/file', async (req, reply) => {
    const { token, id } = query(req), a = await shared(token), f = await one<FileRow>(db, "SELECT * FROM files WHERE id = ? AND record_type = 'article' AND record_id = ? AND kind = 'inline'", id ?? '', a.id);
    if (!f || !a.html.includes(`/api/files/${f.id}`)) throw ApiError.notFound('File');
    return reply.headers({ ...fileHeaders(f), 'Cache-Control': 'private, max-age=300' }).send(await openFile(db, f));
  });
};

export default articles;
