/* CSV import of clients, articles and passwords. Every row is checked first: they all come in, or none does and each bad
   one is named. Assets have their own, because their columns come from the layout (assets.routes.ts). */
import type { FastifyRequest } from 'fastify';
import { z, type ZodType } from 'zod';
import type { RoutePlugin } from '../app.js';
import { newId, tx } from '../db.js';
import { ApiError, parse, zodDetails } from '../http.js';
import { requirePasswordAccess } from '../identity/access.js';
import { parseCsv } from '../lib/csv.js';
import { eachSeq } from '../lib/seq.js';
import { params, requireCompany } from '../slices/shared.js';
import { articleSchema, insertArticle } from './articles.routes.js';
import { companyInput, insertCompany } from './companies.routes.js';
import { createSchema, insertPassword } from './passwords.routes.js';

/** Reads the text and checks each row. `columns`: header -> name of the field in the schema. */
function readRows<T>(body: unknown, columns: Record<string, string>, schema: ZodType<T, any, any>, change: (o: Record<string, string>) => Record<string, string> = (o) => o): T[] {
  const { csv } = parse(z.object({ csv: z.string().min(1, 'Paste CSV text') }), body), rows = parseCsv(csv), refuse = (text: string) => ApiError.badRequest(text, { csv: text });
  if (rows.length < 2) throw refuse('Paste a header row and at least one data row');
  const head = rows[0]!.map((h) => h.trim().toLowerCase()), problems: Record<string, string> = {}, out: T[] = [];
  if (!head.includes('name')) throw refuse('The header row needs a "name" column');
  rows.slice(1).forEach((r, i) => {
    const o: Record<string, string> = {};
    head.forEach((h, j) => { if (Object.hasOwn(columns, h)) o[columns[h]!] = (r[j] ?? '').trim(); });
    if (!o.name) { problems[`row${i + 2}.name`] = 'Name is required'; return; }
    const checked = schema.safeParse(change(o));
    if (checked.success) { out.push(checked.data); return; }
    for (const [k, v] of Object.entries(zodDetails(checked.error))) problems[`row${i + 2}.${Object.keys(columns).find((h) => columns[h] === k) ?? k}`] = v;
  });
  if (Object.keys(problems).length) throw ApiError.badRequest('Some rows cannot be imported', problems);
  return out;
}
const paragraphs = (s: string) => s.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${p.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</p>`).join('');

const routes: RoutePlugin = (app, { db }) => {
  const LARGE = { bodyLimit: 40 * 1024 * 1024 };
  const keep = async <T>(rows: T[], add: (row: T) => Promise<unknown>) => { await tx(db, () => eachSeq(rows, add)); return { imported: rows.length }; };
  const clientOf = async (req: FastifyRequest) => (await requireCompany(db, params(req).cid)).id;

  app.post('/api/companies/import', LARGE, async (req) => {
    const rows = readRows(req.body, { name: 'name', type: 'type', id_number: 'idNumber', address: 'address', city: 'city', state: 'state', zip: 'zip', phone: 'phone', website: 'website' }, companyInput);
    return await keep(rows, async (r) => await insertCompany(db, req.user!, newId('cmp'), r));
  });
  app.post('/api/companies/:cid/articles/import', LARGE, async (req) => {
    const cid = await clientOf(req), rows = readRows(req.body, { name: 'name', folder: 'folder', content: 'html' }, articleSchema, (o) => ({ ...o, html: paragraphs(o.html ?? '') }));
    return await keep(rows, async (r) => await insertArticle(db, req, cid, r));
  });
  app.post('/api/companies/:cid/passwords/import', LARGE, async (req) => {
    const cid = await clientOf(req);
    await requirePasswordAccess(db, req.user!, cid);
    return await keep(readRows(req.body, { name: 'name', username: 'username', url: 'url', notes: 'notes' }, createSchema), async (r) => await insertPassword(db, req, cid, r));
  });
};

export default routes;
