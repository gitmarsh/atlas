/* Own logos and stylesheet (Admin > Design). They are public, because the sign-in and share pages use them too. */
import type { FastifyInstance } from 'fastify';
import type { Readable } from 'node:stream';
import type { RequestContext } from '../app.js';
import { all, nowIso, one, run, type DB } from '../db.js';
import { ApiError } from '../http.js';
import { requireAdmin } from '../lib/record-lookup.js';
import { isImage, sniff } from '../lib/files.js';
import { logActivity } from '../records.js';

const KEYS = { header: 'header logo', signin: 'sign-in logo', favicon: 'browser icon', dashboard: 'dashboard background', css: 'stylesheet' } as const;
type Key = keyof typeof KEYS;
const MAX = 2 * 1024 * 1024;

/** key -> address with a version, for the parts that were changed. */
export async function brandingUrls(db: DB): Promise<Partial<Record<Key, string>>> {
  return Object.fromEntries((await all<{ key: Key; updated_at: string }>(db, 'SELECT key, updated_at FROM branding')).map((b) => [b.key, `/api/branding/${b.key}?v=${Date.parse(b.updated_at)}`]));
}

const routes = (app: FastifyInstance, ctx: RequestContext) => {
  const { db } = ctx;
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));

  for (const key of Object.keys(KEYS) as Key[]) {
    ctx.publicPaths.add(`/api/branding/${key}`);
    app.get(`/api/branding/${key}`, async (_req, rep) => {
      const b = await one<{ type: string; data: Uint8Array }>(db, 'SELECT type, data FROM branding WHERE key = ?', key);
      if (!b) throw ApiError.notFound('Branding');
      return rep.headers({ 'Content-Type': b.type, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }).send(Buffer.from(b.data));
    });
    app.put(`/api/admin/branding/${key}`, async (req) => {
      requireAdmin(req);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req.body as Readable) {
        size += (c as Buffer).length;
        if (size > MAX) throw new ApiError(413, 'too_large', 'Up to 2 MB');
        chunks.push(c as Buffer);
      }
      const data = Buffer.concat(chunks), type = key === 'css' ? 'text/css; charset=utf-8' : sniff(data);
      if (!size) throw ApiError.badRequest('The file is empty');
      if (key !== 'css' && !isImage(type)) throw ApiError.badRequest('Use a PNG, JPEG, WebP or GIF picture');
      await run(db, 'INSERT INTO branding (key, type, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET type = excluded.type, data = excluded.data, updated_at = excluded.updated_at', key, type, data, nowIso());
      await logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'changed the', title: KEYS[key] });
      return await brandingUrls(db);
    });
    app.delete(`/api/admin/branding/${key}`, async (req) => {
      requireAdmin(req);
      await run(db, 'DELETE FROM branding WHERE key = ?', key);
      return await brandingUrls(db);
    });
  }
};

export default routes;
