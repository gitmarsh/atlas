/* Files on records, client photos and their folders, client logos. An upload is the raw file as the request body. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { all, newId, nowIso, one, run, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { cleanName, deleteFile, fileHeaders, fileJson, openFile, storeUpload, type FileRow } from '../lib/files.js';
import { requireRecord } from '../lib/record-lookup.js';
import { logActivity, RECORD_TYPES, type RecordType } from '../records.js';
import { requireCompany } from '../slices/shared.js';

const nameQuery = z.object({ name: z.string().max(500).default('file'), folder: z.string().optional() });

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  // The body stays a stream: storeUpload counts it and stops at the limit.
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));

  const target = async (req: FastifyRequest) => {
    const p = parse(z.object({ type: z.enum(RECORD_TYPES as [RecordType, ...RecordType[]]), id: z.string().min(1) }), req.params);
    return await requireRecord(db, req.user!, p.type, p.id);
  };
  const stream = (req: FastifyRequest): Readable => {
    if (typeof (req.body as Readable | null)?.pipe !== 'function') throw ApiError.badRequest('Send the file itself, as application/octet-stream');
    return req.body as Readable;
  };
  /** A file is as visible as the record it hangs on. */
  const load = async (req: FastifyRequest): Promise<FileRow> => {
    const f = await one<FileRow>(db, 'SELECT * FROM files WHERE id = ?', (req.params as { id: string }).id);
    if (!f) throw ApiError.notFound('File');
    await requireRecord(db, req.user!, f.record_type as RecordType, f.record_id);
    return f;
  };
  const log = (req: FastifyRequest, action: string, info: { type: RecordType; id: string; name: string; companyId: string | null }) =>
    logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action, title: info.name, record: { type: info.type, id: info.id }, companyId: info.companyId });

  app.get('/api/records/:type/:id/files', async (req) => {
    const r = await target(req);
    return { items: (await all<FileRow>(db, "SELECT * FROM files WHERE record_type = ? AND record_id = ? AND kind = 'file' ORDER BY name COLLATE NOCASE", r.type, r.id)).map(fileJson) };
  });

  app.post('/api/records/:type/:id/files', async (req, rep) => {
    const r = await target(req), q = parse(nameQuery, req.query);
    const f = await storeUpload(db, stream(req), { kind: 'file', record_type: r.type, record_id: r.id, name: q.name, created_by: req.user!.name });
    await log(req, `added the file ${f.name} to`, r);
    return rep.code(201).send(fileJson(f));
  });

  app.get('/api/files/:id', async (req, rep) => {
    const f = await load(req);
    return rep.headers(fileHeaders(f, 'download' in (req.query as object))).send(await openFile(db, f));
  });

  app.put('/api/files/:id', async (req) => tx(db, async () => {
    const f = await load(req), body = parse(z.object({ name: z.string().trim().min(1, 'Enter a name').max(200), folder: z.string().nullable() }).partial(), req.body);
    if (body.folder && !await one(db, 'SELECT id FROM photo_folders WHERE id = ? AND company_id = ?', body.folder, f.record_id)) throw ApiError.badRequest('Unknown folder');
    await run(db, 'UPDATE files SET name = ?, folder_id = ? WHERE id = ?', body.name ? cleanName(body.name) : f.name, body.folder === undefined ? f.folder_id : body.folder, f.id);
    return fileJson((await one<FileRow>(db, 'SELECT * FROM files WHERE id = ?', f.id))!);
  }));

  app.delete('/api/files/:id', async (req) => tx(db, async () => {
    const f = await load(req), info = await requireRecord(db, req.user!, f.record_type as RecordType, f.record_id);
    await deleteFile(db, f.id);
    await log(req, `deleted the ${f.kind === 'photo' ? 'photo' : 'file'} ${f.name} of`, info);
    return { ok: true };
  }));

  /* ---------- photos of a client ---------- */

  app.post('/api/companies/:cid/photos', async (req, rep) => {
    const c = await requireCompany(db, (req.params as { cid: string }).cid), q = parse(nameQuery, req.query);
    if (q.folder && !await one(db, 'SELECT id FROM photo_folders WHERE id = ? AND company_id = ?', q.folder, c.id)) throw ApiError.badRequest('Unknown folder');
    const f = await storeUpload(db, stream(req), { kind: 'photo', record_type: 'company', record_id: c.id, folder_id: q.folder ?? null, name: q.name, created_by: req.user!.name }, true);
    await log(req, `added the photo ${f.name} to`, { type: 'company', id: c.id, name: c.name, companyId: c.id });
    return rep.code(201).send(fileJson(f));
  });

  const folderName = z.object({ name: z.string().trim().min(1, 'Enter a name').max(100) });
  const folder = async (req: FastifyRequest) => {
    const row = await one<{ id: string; company_id: string; name: string }>(db, 'SELECT * FROM photo_folders WHERE id = ?', (req.params as { id: string }).id);
    if (!row) throw ApiError.notFound('Folder');
    return row;
  };
  app.post('/api/companies/:cid/photo-folders', async (req, rep) => {
    const c = await requireCompany(db, (req.params as { cid: string }).cid), { name } = parse(folderName, req.body), id = newId('pf');
    await run(db, 'INSERT INTO photo_folders (id, company_id, name, created_at) VALUES (?, ?, ?, ?)', id, c.id, name, nowIso());
    return rep.code(201).send({ id, company: c.id, name });
  });
  app.put('/api/photo-folders/:id', async (req) => tx(db, async () => {
    const f = await folder(req), { name } = parse(folderName, req.body);
    await run(db, 'UPDATE photo_folders SET name = ? WHERE id = ?', name, f.id);
    return { id: f.id, company: f.company_id, name };
  }));
  /** The photos in it stay, without a folder. */
  app.delete('/api/photo-folders/:id', async (req) => tx(db, async () => { await run(db, 'DELETE FROM photo_folders WHERE id = ?', (await folder(req)).id); return { ok: true }; }));

  /* ---------- client logo ---------- */

  app.put('/api/companies/:cid/logo', async (req) => {
    const c = await requireCompany(db, (req.params as { cid: string }).cid);
    const f = await storeUpload(db, stream(req), { kind: 'inline', record_type: 'company', record_id: c.id, name: 'logo', created_by: req.user!.name }, true);
    await setLogo(c.id, f.id);
    return { logo: `/api/files/${f.id}` };
  });
  app.delete('/api/companies/:cid/logo', async (req) => { await setLogo((await requireCompany(db, (req.params as { cid: string }).cid)).id, null); return { ok: true }; });
  const setLogo = (cid: string, id: string | null) => tx(db, async () => {
    const old = (await one<{ logo: string | null }>(db, 'SELECT logo FROM companies WHERE id = ?', cid))?.logo;
    await run(db, 'UPDATE companies SET logo = ?, updated_at = ? WHERE id = ?', id, nowIso(), cid);
    if (old) await deleteFile(db, old);
  });
};

export default routes;
