/* Passwords (slice C): company password records whose secret is encrypted at rest and only ever
   returned by /reveal. Vault entries live in vault.routes.ts. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { newId, nowIso, tx, type DB, all, one } from '../db.js';
import type { SessionUser } from '../auth.js';
import { ApiError, parse } from '../http.js';
import { passwordAccess, requirePasswordAccess } from '../identity/access.js';
import { removeRecordMeta } from '../records.js';
import { passwordHistory, rememberPassword } from '../slices/password-history.js';
import { clashJson, decide, linkJson, linkOf, passwordTargets, pushCreate, pushDelete, requireAllCopies, pushEdit, sendWaiting, type Fields } from '../integrations/password-sync.js';
import { addField, canHaveFields, dropField, fieldsOfPassword, fieldTargets, settleField } from '../integrations/password-fields.js';
import { asProblem } from '../integrations/types.js';
import { decryptSecret, encryptSecret } from '../slices/crypto.js';
import { otpCode, parseOtp } from '../slices/totp.js';
import { assetName as assetLabel, companyName, creatorName, log, meta, requireAsset, requireCompany, params, query } from '../slices/shared.js';

interface PasswordRow {
  id: string;
  company_id: string;
  name: string;
  username: string;
  secret: string;
  url: string;
  notes: string;
  asset_id: string | null;
  folder: string;
  otp: string;
  password_changed_at: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  atlas_only: number;
}

const optionalText = z.string().trim().max(2000, 'Keep it under 2000 characters').optional();
const optionalUrl = z.string().trim().url('Enter a full URL starting with http:// or https://').max(2000).optional();

export const createSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200, 'Keep it under 200 characters'),
  username: optionalText,
  password: z.string().max(2000, 'Keep it under 2000 characters').optional(),
  url: z.union([z.literal(''), optionalUrl]).optional(),
  notes: z.string().trim().max(10000, 'Keep it under 10000 characters').optional(),
  assetId: z.string().trim().min(1).nullable().optional(),
  /** Atlas's own, like the parent asset: a synced password keeps its folder here. */
  folder: z.string().trim().max(120, 'Keep it under 120 characters').optional(),
  /** One-time password key: Base32 or an otpauth:// address; empty removes it. */
  otp: z.string().trim().max(1000).refine((v) => v === '' || parseOtp(v) !== null, 'Enter the Base32 key (A to Z, 2 to 7) or the otpauth:// address').optional(),
  /** Never sent to Bitwarden, even when the client's passwords go there by themselves. */
  atlasOnly: z.boolean().optional(),
  /** Create the login in Bitwarden too: one of GET /api/password-targets. */
  target: z.object({ integrationId: z.string(), kind: z.enum(['collection', 'folder']), id: z.string() }).nullable().optional(),
});
const updateSchema = createSchema.omit({ target: true }).partial();

/** Adds a password of a client, in Atlas only. Runs inside a transaction of the caller. */
export function insertPassword(db: DB, req: FastifyRequest, companyId: string, body: z.infer<typeof createSchema>): PasswordRow {
  const id = newId('pw'), now = nowIso();
  const row: PasswordRow = {
    id, company_id: companyId, name: body.name, username: body.username ?? '', secret: encryptSecret(body.password ?? ''), url: body.url ?? '', notes: body.notes ?? '', asset_id: body.assetId ?? null, folder: body.folder ?? '',
    otp: encryptSecret(body.otp ?? ''), password_changed_at: body.password ? now : null, created_at: now, updated_at: now, created_by: req.user!.id, atlas_only: body.atlasOnly ? 1 : 0,
  };
  db.prepare('INSERT INTO passwords (id, company_id, name, username, secret, url, notes, asset_id, folder, otp, password_changed_at, created_at, updated_at, created_by, atlas_only) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(row.id, row.company_id, row.name, row.username, row.secret, row.url, row.notes, row.asset_id, row.folder, row.otp, row.password_changed_at, row.created_at, row.updated_at, row.created_by, row.atlas_only);
  log(db, req, { action: 'created', title: row.name, record: { type: 'password', id }, companyId });
  return row;
}

function present(db: DB, r: PasswordRow) {
  return {
    id: r.id,
    company: r.company_id,
    name: r.name,
    username: r.username,
    url: r.url,
    notes: r.notes,
    folder: r.folder,
    assetId: r.asset_id,
    assetName: r.asset_id ? assetLabel(db, r.asset_id) : null,
    hasPassword: r.secret !== '',
    hasOtp: r.otp !== '',
    passwordChanged: r.password_changed_at,
    synced: linkJson(db, r.id),
    atlasOnly: r.atlas_only === 1,
    ...meta(r, creatorName(db, r.created_by)),
  };
}

/** 404 for a record the user may not see, exactly like one that does not exist. */
function load(db: DB, id: string, user: SessionUser): PasswordRow {
  const row = db.prepare('SELECT * FROM passwords WHERE id = ?').get(id) as PasswordRow | undefined;
  if (!row || !passwordAccess(db, user).has(row.company_id)) throw ApiError.notFound('Password');
  return row;
}

const passwords: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx;

  app.get('/api/companies/:cid/passwords', async (req) => {
    requirePasswordAccess(db, req.user!, requireCompany(db, params(req).cid).id);
    const rows = all<PasswordRow>(db, 'SELECT * FROM passwords WHERE archived_at IS NULL AND company_id = ? ORDER BY name COLLATE NOCASE', params(req).cid);
    return { items: rows.map((r) => present(db, r)) };
  });

  app.get('/api/global/passwords', async (req) => {
    const access = passwordAccess(db, req.user!);
    const rows = all<PasswordRow>(db, 'SELECT * FROM passwords WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE');
    return { items: rows.filter((r) => access.has(r.company_id)).map((r) => ({ ...present(db, r), companyName: companyName(db, r.company_id) ?? '' })) };
  });

  app.get('/api/password-targets', async (req) => {
    const access = passwordAccess(db, req.user!);
    return { items: passwordTargets(db).filter((t) => access.has(t.company)) };
  });

  app.get('/api/passwords/:id', async (req) => present(db, load(db, params(req).id, req.user!)));

  app.post('/api/companies/:cid/passwords', async (req, reply) => {
    const company = requireCompany(db, params(req).cid);
    requirePasswordAccess(db, req.user!, company.id);
    const body = parse(createSchema, req.body);
    requireAsset(db, body.assetId ?? null, company.id);
    if (body.target) {
      // Null: Bitwarden cannot be reached now, but this client's passwords go there by themselves later.
      const id = await pushCreate(db, company.id, body.target, { name: body.name, username: body.username ?? '', password: body.password ?? '', url: body.url ?? '', notes: body.notes ?? '', otp: body.otp ?? '' });
      if (id) tx(db, () => {
        db.prepare('UPDATE passwords SET asset_id = ?, folder = ?, created_by = ? WHERE id = ?').run(body.assetId ?? null, body.folder ?? '', req.user!.id, id);
        log(db, req, { action: 'created', title: body.name, record: { type: 'password', id }, companyId: company.id });
      });
      if (id) return reply.code(201).send(present(db, load(db, id, req.user!)));
    }
    const row = tx(db, () => insertPassword(db, req, company.id, body));
    return reply.code(201).send(present(db, row));
  });

  app.put('/api/passwords/:id', async (req) => {
    const body = parse(updateSchema, req.body);
    let row = load(db, params(req).id, req.user!);
    requireAsset(db, body.assetId ?? null, row.company_id);
    const link = linkOf(db, row.id);
    if (link) {
      // The parent asset and the folder are Atlas's own; the rest is shared with Bitwarden, and only real changes go there.
      // Without a way back only Atlas knows a one-time key that is entered here.
      const now: Fields = { name: row.name, username: row.username, password: decryptSecret(row.secret), url: row.url, notes: row.notes, otp: decryptSecret(row.otp) };
      const change = Object.fromEntries((Object.keys(now) as (keyof Fields)[]).filter((k) => body[k] !== undefined && body[k] !== now[k] && (k !== 'otp' || link.writable)).map((k) => [k, body[k]])) as Partial<Fields>;
      if (Object.keys(change).length) { requireAllCopies(db, req.user!, link); await pushEdit(db, row.id, link, change, req.user!.name); row = load(db, row.id, req.user!); }
      for (const k of Object.keys(now) as (keyof Fields)[]) if (k !== 'otp' || link.writable) delete body[k];
    }
    if (body.assetId === undefined) body.assetId = row.asset_id;
    const next: PasswordRow = {
      ...row,
      name: body.name ?? row.name,
      username: body.username ?? row.username,
      secret: body.password !== undefined ? encryptSecret(body.password) : row.secret,
      url: body.url ?? row.url,
      notes: body.notes ?? row.notes,
      asset_id: body.assetId ?? null,
      folder: body.folder ?? row.folder,
      otp: body.otp !== undefined ? encryptSecret(body.otp) : row.otp,
      password_changed_at: body.password !== undefined && body.password !== decryptSecret(row.secret) ? nowIso() : row.password_changed_at,
      updated_at: nowIso(),
      atlas_only: body.atlasOnly === undefined ? row.atlas_only : body.atlasOnly ? 1 : 0,
    };
    tx(db, () => {
      const before = decryptSecret(row.secret);
      if (body.password !== undefined && body.password !== before) rememberPassword(db, row.id, before, req.user!.name);
      db.prepare('UPDATE passwords SET name = ?, username = ?, secret = ?, url = ?, notes = ?, asset_id = ?, folder = ?, otp = ?, password_changed_at = ?, updated_at = ?, atlas_only = ? WHERE id = ?')
        .run(next.name, next.username, next.secret, next.url, next.notes, next.asset_id, next.folder, next.otp, next.password_changed_at, next.updated_at, next.atlas_only, next.id);
      log(db, req, { action: 'updated', title: next.name, record: { type: 'password', id: next.id }, companyId: next.company_id });
    });
    return present(db, next);
  });

  app.delete('/api/passwords/:id', async (req) => {
    const row = load(db, params(req).id, req.user!);
    const link = linkOf(db, row.id);
    if (link) { requireAllCopies(db, req.user!, link); await pushDelete(db, link); }
    tx(db, () => {
      db.prepare('DELETE FROM passwords WHERE id = ?').run(row.id);
      removeRecordMeta(db, 'password', row.id);
      log(db, req, { action: 'deleted', title: row.name, record: { type: 'password', id: row.id }, companyId: row.company_id });
    });
    return { ok: true };
  });

  /** A synced login that was changed in Atlas and in Bitwarden: what differs, and the decision. */
  app.get('/api/passwords/:id/clash', async (req, reply) => {
    const row = load(db, params(req).id, req.user!), secrets = (req.query as { reveal?: string }).reveal === '1', clash = clashJson(db, row.id, secrets);
    if (!clash) throw ApiError.notFound('Decision');
    if (secrets) tx(db, () => log(db, req, { action: 'compared with Bitwarden', title: row.name, record: { type: 'password', id: row.id }, companyId: row.company_id }));
    return reply.header('Cache-Control', 'no-store').send(clash);
  });
  app.post('/api/passwords/:id/clash', async (req) => {
    const row = load(db, params(req).id, req.user!), { keep } = parse(z.object({ keep: z.enum(['atlas', 'bitwarden']) }), req.body), link = linkOf(db, row.id);
    if (!link) throw ApiError.notFound('Decision');
    requireAllCopies(db, req.user!, link);
    const stays = await decide(db, row.id, link, keep, req.user!.name);
    tx(db, () => log(db, req, { action: keep === 'atlas' ? 'kept the version of Atlas of' : 'took the version of Bitwarden of', title: row.name, record: { type: 'password', id: row.id }, companyId: row.company_id }));
    return stays ? present(db, load(db, row.id, req.user!)) : { deleted: true };
  });

  /** Sends a change that waits, without waiting for the next sync. */
  app.post('/api/passwords/:id/send', async (req) => {
    const row = load(db, params(req).id, req.user!), link = linkOf(db, row.id);
    if (!link) throw ApiError.notFound('Bitwarden login');
    await sendWaiting(db, row.id, link);
    return present(db, load(db, row.id, req.user!));
  });

  /* ---------- a secret field in NinjaOne that is this password, for scripts there ---------- */

  const fieldsJson = (req: FastifyRequest, row: PasswordRow) => ({ items: fieldsOfPassword(db, row.id), possible: req.user!.role === 'admin' && canHaveFields(db, row.company_id) });
  /** It reads and writes secrets in NinjaOne with the rights of whoever signed in there, so choosing a field is for administrators. */
  const onlyAdmin = (req: FastifyRequest) => { if (req.user!.role !== 'admin') throw ApiError.forbidden('Only an administrator can connect a password with a field in NinjaOne'); };
  const wish = z.object({ integrationId: z.string().min(1), entity: z.string().regex(/^(organization|location|node):\d+$/, 'Choose a place'), field: z.string().min(1, 'Choose a field').max(200), replace: z.enum(['atlas', 'theirs']).optional() });
  app.get('/api/passwords/:id/fields', async (req) => fieldsJson(req, load(db, params(req).id, req.user!)));
  app.get('/api/passwords/:id/field-targets', async (req) => { onlyAdmin(req); return { items: await fieldTargets(db, load(db, params(req).id, req.user!).company_id).catch(asProblem) }; });
  app.post('/api/passwords/:id/fields', async (req) => {
    onlyAdmin(req);
    const row = load(db, params(req).id, req.user!), body = parse(wish, req.body);
    await addField(db, row.id, body, req.user!.name).catch(asProblem);
    tx(db, () => log(db, req, { action: 'connected with a NinjaOne field:', title: row.name, record: { type: 'password', id: row.id }, companyId: row.company_id }));
    return fieldsJson(req, row);
  });
  app.post('/api/passwords/:id/fields/:fid', async (req) => {
    const row = load(db, params(req).id, req.user!), { keep } = parse(z.object({ keep: z.enum(['atlas', 'theirs']).optional() }), req.body ?? {}), bw = linkOf(db, row.id);
    if (bw) requireAllCopies(db, req.user!, bw);
    await settleField(db, row.id, (req.params as { fid: string }).fid, req.user!.name, keep).catch(asProblem);
    if (keep) tx(db, () => log(db, req, { action: keep === 'atlas' ? 'kept the version of Atlas of' : 'took the version of NinjaOne of', title: row.name, record: { type: 'password', id: row.id }, companyId: row.company_id }));
    return fieldsJson(req, row);
  });
  app.delete('/api/passwords/:id/fields/:fid', async (req) => {
    onlyAdmin(req);
    const row = load(db, params(req).id, req.user!); dropField(db, row.id, (req.params as { fid: string }).fid);
    tx(db, () => log(db, req, { action: 'disconnected from a NinjaOne field:', title: row.name, record: { type: 'password', id: row.id }, companyId: row.company_id }));
    return fieldsJson(req, row);
  });

  /** The current code only; the key itself never leaves the server again. */
  app.get('/api/passwords/:id/otp', async (req) => {
    const row = load(db, params(req).id, req.user!), otp = parseOtp(decryptSecret(row.otp));
    if (!otp) throw ApiError.notFound('One-time password');
    return otpCode(otp);
  });

  /** When it was changed and by whom; the old values one by one, each written to the activity log like the current one. */
  app.get('/api/passwords/:id/history', async (req) => ({ items: passwordHistory(db, load(db, params(req).id, req.user!).id).map((h) => ({ id: h.id, until: h.until, by: h.changed_by })) }));
  app.get('/api/passwords/:id/history/:hid/reveal', async (req, reply) => {
    const row = load(db, params(req).id, req.user!), h = passwordHistory(db, row.id).find((x) => x.id === (req.params as { hid: string }).hid);
    if (!h) throw ApiError.notFound('Earlier password');
    tx(db, () => log(db, req, { action: 'revealed an earlier password of', title: row.name, record: { type: 'password', id: row.id }, companyId: row.company_id }));
    return reply.header('Cache-Control', 'no-store').send({ password: decryptSecret(h.secret) });
  });

  app.get('/api/passwords/:id/reveal', async (req) => {
    const row = load(db, params(req).id, req.user!);
    const password = decryptSecret(row.secret);
    tx(db, () => log(db, req, { action: 'revealed', title: row.name, record: { type: 'password', id: row.id }, companyId: row.company_id }));
    return { password };
  });
};

export default passwords;
