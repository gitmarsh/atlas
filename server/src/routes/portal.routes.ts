/* The client portal. A portal account can use these routes and /api/auth, nothing else (see app.ts). Everything here
   starts from the account's own client, never from an id in the request. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { all, one, run, type DB, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { getSettings } from '../identity/shared.js';
import { fileHeaders, openFile, type FileRow } from '../lib/files.js';
import { requireRecord } from '../lib/record-lookup.js';
import { mapSeq } from '../lib/seq.js';
import { logActivity } from '../records.js';
import { decryptSecret } from '../slices/crypto.js';
import { otpCode, parseOtp } from '../slices/totp.js';
import { assetFields } from './assets.routes.js';

interface Company { id: string; name: string; portal_notes: string; logo: string | null }
export const portalSettings = async (db: DB) => ({ layouts: [] as string[], ...await getSettings<{ layouts?: string[] }>(db, 'portal') });

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  const mine = async (req: FastifyRequest): Promise<Company> => {
    const c = req.user?.role === 'portal' ? await one<Company>(db, 'SELECT c.id, c.name, c.portal_notes, c.logo FROM users u JOIN companies c ON c.id = u.portal_company_id WHERE u.id = ? AND c.archived = 0', req.user.id) : null;
    if (!c) throw ApiError.forbidden('This account belongs to no client');
    return c;
  };
  const articles = (cid: string) => all<{ id: string; name: string; folder: string; html: string; updated_at: string; company_id: string | null }>(db, 'SELECT id, name, folder, html, updated_at, company_id FROM articles WHERE "public" = 1 AND archived = 0 AND (company_id = ? OR company_id IS NULL) ORDER BY folder COLLATE NOCASE, name COLLATE NOCASE', cid);
  const shared = async (cid: string, type: 'password' | 'asset') => (await all<{ id: string }>(db, `SELECT r.id FROM ${type}s r JOIN portal_records p ON p.record_type = ? AND p.record_id = r.id WHERE r.company_id = ? AND r.archived_at IS NULL`, type, cid)).map((r) => r.id);
  const local = (html: string) => html.replace(/\/api\/files\//g, '/api/portal/files/');

  app.get('/api/portal', async (req) => {
    const c = await mine(req), layouts = (await portalSettings(db)).layouts, own = new Set(await shared(c.id, 'asset'));
    const assets = (await all<{ id: string; name: string; layout_id: string; layout: string }>(db, 'SELECT a.id, a.name, a.layout_id, l.name AS layout FROM assets a JOIN asset_layouts l ON l.id = a.layout_id WHERE a.company_id = ? AND a.archived_at IS NULL ORDER BY l.name COLLATE NOCASE, a.name COLLATE NOCASE', c.id)).filter((a) => layouts.includes(a.layout_id) || own.has(a.id));
    const names = new Map(assets.map((a) => [a.id, a.name]));
    return {
      user: { name: req.user!.name, email: req.user!.email }, instance: (await getSettings<{ instance?: string }>(db, 'general'))?.instance ?? 'Atlas',
      company: { name: c.name, overview: local(c.portal_notes), logo: c.logo ? `/api/portal/files/${c.logo}` : null },
      articles: (await articles(c.id)).map((a) => ({ id: a.id, name: a.name, folder: a.folder, html: local(a.html), updated: a.updated_at })),
      // Secret fields stay out altogether, and a link to an asset shows only when that asset is visible, too.
      assets: await mapSeq(assets, async (a) => ({ id: a.id, name: a.name, layout: a.layout, fields: (await assetFields(db, a.id, a.layout_id)).filter((f) => f.t !== 'secret' && f.t !== 'asset' || (f.t === 'asset' && names.has(String(f.v)))).map((f) => ({ ...f, ...(f.t === 'asset' ? { v: names.get(String(f.v)) } : {}), ...(f.html ? { html: local(String(f.html)) } : {}) })) })),
      passwords: (await all<{ id: string; name: string; username: string; url: string; otp: string }>(db, `SELECT id, name, username, url, otp FROM passwords WHERE id IN (SELECT jsonb_array_elements_text(?::jsonb)) ORDER BY name COLLATE NOCASE`, JSON.stringify(await shared(c.id, 'password')))).map((p) => ({ id: p.id, name: p.name, username: p.username, url: p.url, hasOtp: p.otp !== '' })),
    };
  });

  const password = async (req: FastifyRequest) => {
    const c = await mine(req), id = (req.params as { id: string }).id;
    if (!(await shared(c.id, 'password')).includes(id)) throw ApiError.notFound('Password');
    return (await one<{ id: string; name: string; company_id: string; secret: string; otp: string }>(db, 'SELECT id, name, company_id, secret, otp FROM passwords WHERE id = ?', id))!;
  };
  app.get('/api/portal/passwords/:id/reveal', async (req) => {
    const p = await password(req);
    await logActivity(db, { actorUserId: req.user!.id, actorName: `${req.user!.name} (portal)`, action: 'revealed', title: p.name, record: { type: 'password', id: p.id }, companyId: p.company_id });
    return { password: decryptSecret(p.secret) };
  });
  app.get('/api/portal/passwords/:id/otp', async (req) => { const otp = parseOtp(decryptSecret((await password(req)).otp)); if (!otp) throw ApiError.notFound('One-time password'); return otpCode(otp); });

  /** Pictures in what the portal shows, and the logo. */
  app.get('/api/portal/files/:id', async (req, rep) => {
    const c = await mine(req), f = await one<FileRow>(db, "SELECT * FROM files WHERE id = ? AND kind = 'inline'", (req.params as { id: string }).id), uses = (html: string) => !!f && html.includes(f.id);
    const layouts = (await portalSettings(db)).layouts, visible = async () => f!.record_type === 'asset' && ((await shared(c.id, 'asset')).includes(f!.record_id) || (await all<{ layout_id: string }>(db, 'SELECT layout_id FROM assets WHERE id = ? AND company_id = ? AND archived_at IS NULL', f!.record_id, c.id)).some((a) => layouts.includes(a.layout_id)));
    if (!f || !(c.logo === f.id || uses(c.portal_notes) || (await articles(c.id)).some((a) => a.id === f.record_id && uses(a.html)) || await visible())) throw ApiError.notFound('File');
    return rep.headers(fileHeaders(f)).send(await openFile(db, f));
  });

  /* ---------- from inside: what the portal shows ---------- */

  app.put('/api/records/:type/:id/portal', async (req) => tx(db, async () => {
    const p = parse(z.object({ type: z.enum(['password', 'asset']), id: z.string() }), req.params), { on } = parse(z.object({ on: z.boolean() }), req.body), r = await requireRecord(db, req.user!, p.type, p.id);
    await run(db, on ? 'INSERT INTO portal_records (record_type, record_id) VALUES (?, ?) ON CONFLICT DO NOTHING' : 'DELETE FROM portal_records WHERE record_type = ? AND record_id = ?', p.type, p.id);
    await logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: on ? 'showed in the portal:' : 'hid from the portal:', title: r.name, record: { type: r.type, id: r.id }, companyId: r.companyId });
    return { on };
  }));
};

export default routes;
