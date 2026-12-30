/* Assets: per-company and global lists, create / update / delete, comments, expirations, CSV import and export. */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import type { SessionUser } from '../auth.js';
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError, parse } from '../http.js';
import { logActivity, removeRecordMeta } from '../records.js';
import { coerceFieldValue, looksLikeHtml, parseDateValue, plainText, templateRows, type Layout } from '../lib/asset-fields.js';
import { requirePasswordAccess } from '../identity/access.js';
import { decryptSecret, encryptSecret } from '../slices/crypto.js';
import { keepInlineImages } from '../lib/files.js';
import { parseCsv, toCsv } from '../lib/csv.js';
import { companyName } from '../lib/record-lookup.js';
import { docClash, settleDoc } from '../integrations/doc-sync.js';
import { docJson, kindMode, linksOf, ownerOf, refuseCopy, wantsSecrets } from '../integrations/doc-links.js';
import { docsProvider } from '../integrations/doc-providers.js';
import { isSecret } from '../integrations/doc-merge.js';
import { DocLayouts, readDoc } from '../integrations/doc-records.js';
import { asProblem } from '../integrations/types.js';
import { getCompany } from './companies.routes.js';
import { fieldsOf, getLayout, layoutFields } from './asset-layouts.routes.js';

/** The connections that keep an asset up to date, by name. */
const syncedBy = (db: DB, assetId: string) => all<{ name: string }>(db, 'SELECT DISTINCT i.name FROM asset_links l JOIN integrations i ON i.id = l.integration_id WHERE l.asset_id = ? ORDER BY i.name', assetId).map((r) => r.name).join(' and ') || null;

export interface AssetRow {
  id: string;
  company_id: string | null;
  layout_id: string;
  name: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
}

export interface FieldRow {
  field_id: string | null;
  heading: string | null;
  label: string | null;
  value: string;
  full: number;
  href: string | null;
  html: string | null;
}

const COLS = 'id, company_id, layout_id, name, created_at, updated_at, created_by, updated_by';

export function getAsset(db: DB, id: string): AssetRow {
  const row = one<AssetRow>(db, `SELECT ${COLS} FROM assets WHERE id = ?`, id);
  if (!row) throw ApiError.notFound('Asset');
  return row;
}

/** The prototype's `fields` shape: `{h}` heading rows and `{l, v, full, href?, html?}` value rows, in the order of the
    layout as it is now; values whose field is gone come last. `t` names the type where it matters for showing the
    value. A secret comes as `{t: 'secret', f, has}` without its value. */
export function assetFields(db: DB, assetId: string, layoutId: string) {
  const rows = all<FieldRow>(db, 'SELECT field_id, heading, label, value, full, href, html FROM asset_fields WHERE asset_id = ? ORDER BY position', assetId);
  const fields = fieldsOf(db, layoutId), left = new Map(rows.filter((r) => r.heading === null).map((r) => [r.field_id ?? r.label ?? '', r]));
  const value = (r: FieldRow | undefined, label: string, wide: boolean) => ({ l: label, v: r?.value ?? '', full: wide || r?.full ? 1 : 0, ...(r?.href ? { href: r.href } : {}), ...(r?.html ? { html: r.html } : {}) });
  const out: Record<string, unknown>[] = templateRows(fields).map((t) => {
    if ('h' in t) return t;
    const f = t.field, r = left.get(f.id) ?? left.get(f.label);
    left.delete(f.id); left.delete(f.label);
    if (f.type === 'secret') return { l: f.label, v: '', full: 0, t: 'secret', f: f.id, has: !!r?.value };
    return { ...value(r, f.label, f.wide), ...(['email', 'phone', 'asset', 'date', 'rich'].includes(f.type) ? { t: f.type } : {}) };
  });
  // A leftover that is encrypted belonged to a secret field: it is not shown.
  for (const r of left.values()) if (r.value && !r.value.startsWith('v1:')) out.push(value(r, r.label ?? '', false));
  return out;
}

export function assetJson(db: DB, row: AssetRow, withCompany = true) {
  const comments = all<{ id: string; who: string; text: string; created_at: string }>(db, 'SELECT id, who, text, created_at FROM asset_comments WHERE asset_id = ? ORDER BY created_at DESC, id DESC', row.id);
  const flags = db.prepare('SELECT id, flag_type_id AS flagTypeId, description FROM flags WHERE record_type = ? AND record_id = ? ORDER BY created_at DESC').all('asset', row.id);
  return {
    id: row.id,
    company: row.company_id,
    layout: row.layout_id,
    name: row.name,
    fields: assetFields(db, row.id, row.layout_id),
    created: row.created_at,
    updated: row.updated_at,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    /* The connection that keeps this asset up to date, if any. */
    synced: syncedBy(db, row.id),
    /* The document of a provider this asset is. */
    doc: docJson(db, 'asset', row.id),
    comments: comments.map((c) => ({ id: c.id, who: c.who, text: c.text, at: c.created_at })),
    flags,
    ...(withCompany ? { companyName: row.company_id ? companyName(db, row.company_id) : '' } : {}),
  };
}

/** `was`: what the field held when the sender opened the record. Somebody else's change since then is not written over. */
export const fieldsInput = z.array(z.object({ fieldId: z.string().min(1), value: z.union([z.string(), z.number(), z.boolean()]).optional(), was: z.string().optional() }));

export const assetCreate = z.object({
  layoutId: z.string().min(1, 'Choose a layout'),
  name: z.string().trim().min(1, 'Name is required'),
  fields: fieldsInput.optional(),
});
export const assetUpdate = z.object({
  name: z.string().trim().min(1, 'Name is required').optional(),
  fields: fieldsInput.optional(),
});

/** The id of an asset of the same client, given its id or its exact name (as in a CSV file). */
function linkedAsset(db: DB, assetId: string, value: string): string {
  const hit = one<{ id: string }>(db, 'SELECT id FROM assets WHERE company_id = (SELECT company_id FROM assets WHERE id = ?) AND (id = ? OR name = ? COLLATE NOCASE) ORDER BY id = ? DESC', assetId, value, value, value);
  if (!hit) throw new Error('This client has no such asset');
  return hit.id;
}

/** A secret field is set, changed or emptied only by people who may see this client's passwords. */
function requireSecretAccess(db: DB, user: SessionUser, companyId: string, layout: Layout, input: Array<{ fieldId: string; value?: string | number | boolean }>, isNew: boolean): void {
  const secret = new Set(layout.fields.filter((f) => f.type === 'secret').map((f) => f.id));
  if (input.some((f) => secret.has(f.fieldId) && !(isNew && String(f.value ?? '') === ''))) requirePasswordAccess(db, user, companyId);
}

/** What is stored for a field. Older rows know only the label. */
const storedIn = (rows: FieldRow[], f: { id: string; label: string }) => rows.find((r) => r.field_id === f.id) ?? rows.find((r) => r.heading === null && r.field_id === null && r.label === f.label);

/** `untouched`: these keep what they have, also when an admin gave the field another type since. */
function storeFields(db: DB, assetId: string, layout: Layout, input: Array<{ fieldId: string; value?: string | number | boolean }>, previous?: FieldRow[], untouched?: ReadonlySet<string>) {
  const details: Record<string, string> = {};
  const byId = new Map(layout.fields.map((f) => [f.id, f]));
  const given = new Map<string, string>();
  input.forEach((f, i) => {
    if (!byId.has(f.fieldId)) { details[`fields.${i}.fieldId`] = `No field "${f.fieldId}" in layout ${layout.name}`; return; }
    given.set(f.fieldId, String(f.value ?? ''));
  });
  const prevById = new Map<string, FieldRow>();
  for (const f of layout.fields) { const p = storedIn(previous ?? [], f); if (p) prevById.set(f.id, p); }

  const rows = templateRows(layout.fields);
  const out: Array<{ position: number; heading: string | null; label: string | null; value: string; full: number; href: string | null; html: string | null; fieldId: string | null; expiry: string | null }> = [];
  rows.forEach((row, position) => {
    if ('h' in row) { out.push({ position, heading: row.h, label: null, value: '', full: 0, href: null, html: null, fieldId: null, expiry: null }); return; }
    const field = row.field;
    const old = prevById.get(field.id);
    const raw = given.get(field.id);
    if (old && untouched?.has(field.id)) { out.push({ position, heading: null, label: field.label, value: old.value, full: old.full, href: old.href, html: old.html, fieldId: field.id, expiry: field.expiry ? parseDateValue(old.value) : null }); return; }
    try {
      // A secret that was not sent stays as it is; an empty one is removed.
      let value = field.type === 'secret' ? (raw === undefined ? old?.value ?? '' : encryptSecret(raw)) : coerceFieldValue(field, raw);
      if (field.type === 'asset' && value) value = linkedAsset(db, assetId, value);
      if (field.type === 'rich') {
        // Sent with tags: the formatting goes to `html`, the words to `value`. Plain text stays plain.
        const rich = looksLikeHtml(value) ? value : null, same = !rich && old?.html && old.value === value;
        out.push({ position, heading: null, label: field.label, value: rich ? plainText(rich) : value, full: 1, href: null, html: same ? old.html : rich, fieldId: field.id, expiry: null });
        return;
      }
      const changed = !old || old.value !== value;
      const html = !changed && old?.html && field.type !== 'secret' ? old.html : null;
      const href = html ? null : !changed && old?.href ? old.href : /^https?:\/\/\S+$/.test(value) ? value : null;
      const expiry = field.expiry ? parseDateValue(value) : null;
      out.push({ position, heading: null, label: field.label, value, full: field.wide ? 1 : 0, href, html, fieldId: field.id, expiry });
    } catch (e) {
      details[`fields.${field.id}`] = (e as Error).message;
    }
  });
  if (Object.keys(details).length) throw ApiError.badRequest('Validation failed', details);
  // What a field held that is no longer in the layout stays, for when it comes back.
  const labels = new Set(layout.fields.map((f) => f.label));
  for (const p of previous ?? []) if (p.heading === null && p.value && !(p.field_id ? byId.has(p.field_id) : labels.has(p.label ?? ''))) out.push({ position: out.length, heading: null, label: p.label, value: p.value, full: p.full, href: p.href, html: p.html, fieldId: p.field_id, expiry: null });
  // All formatted fields together: a picture stays as long as one of them shows it.
  const mark = '\u0000', texts = keepInlineImages(db, out.map((r) => r.html ?? '').join(mark), 'asset', assetId, null).split(mark);
  out.forEach((r, i) => { if (r.html) r.html = texts[i]!; });
  run(db, 'DELETE FROM asset_fields WHERE asset_id = ?', assetId);
  const ins = db.prepare(
    'INSERT INTO asset_fields (id, asset_id, position, heading, label, value, full, href, html, field_id, expiry_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const r of out) ins.run(newId('af'), assetId, r.position, r.heading, r.label, r.value, r.full, r.href, r.html, r.fieldId, r.expiry);
}

const storedFields = (db: DB, assetId: string) => all<FieldRow>(db, 'SELECT field_id, heading, label, value, full, href, html FROM asset_fields WHERE asset_id = ? ORDER BY position', assetId);

/** Refuses when somebody else changed one of these fields since the sender opened the asset. Secrets are left out: nobody was shown them. */
function refuseStaleFields(db: DB, assetId: string, layout: Layout, input: z.infer<typeof fieldsInput>): void {
  const stored = storedFields(db, assetId), details: Record<string, string> = {};
  for (const i of input) {
    const f = layout.fields.find((x) => x.id === i.fieldId);
    if (!f || f.type === 'secret' || i.was === undefined) continue;
    const r = storedIn(stored, f), now = r?.html ?? r?.value ?? '', mine = String(i.value ?? '');
    if (now === i.was || now === mine || (r?.value ?? '') === mine) continue;
    const said = f.type === 'asset' ? one<{ name: string }>(db, 'SELECT name FROM assets WHERE id = ?', r?.value ?? '')?.name ?? '' : (r?.value ?? '').replace(/\s+/g, ' ');
    details[`fields.${f.id}`] = `Somebody else ${said ? `changed this to “${said.length > 80 ? said.slice(0, 80) + '…' : said}”` : 'emptied this'} while you had it open. Save again to put yours in its place`;
  }
  if (Object.keys(details).length) throw new ApiError(409, 'conflict', 'Somebody else changed this asset while you had it open', details);
}

/** Changes these fields and leaves the others as they are, secrets included. */
export function patchFields(db: DB, assetId: string, layout: Layout, changes: Map<string, string>): void {
  const previous = storedFields(db, assetId), others = layout.fields.map((f) => f.id).filter((id) => !changes.has(id));
  storeFields(db, assetId, layout, [...changes].map(([fieldId, value]) => ({ fieldId, value })), previous, new Set(others));
}

/** The values of an asset that are copies: all of a document, or its fields when it stands on a record of its own. */
const copies = (db: DB, id: string) => JSON.stringify(linksOf(db, 'asset', id).filter((l) => !l.resting).map((l) => {
  const i = one<{ id: string; config: string }>(db, 'SELECT id, config FROM integrations WHERE id = ?', l.integration_id)!; if (kindMode(i, l.kind) !== 'in') return null;
  const v = { ...readDoc(db, new DocLayouts(db, i.id, wantsSecrets(i)), l)?.values }; if (l.guest) delete v.name;
  return v;
}));

/** Runs a change of an asset. In a read-only copy of a provider only fields that are Atlas's own may change. */
export function changeAsset(db: DB, id: string, change: () => void): void {
  const before = ownerOf(db, 'asset', id) ? copies(db, id) : '';
  change();
  if (before && copies(db, id) !== before) refuseCopy(db, 'asset', id);
}

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  const LARGE = { bodyLimit: 40 * 1024 * 1024 };
  const listFor = (where: string, args: string[], withCompany = true) => ({
    items: all<AssetRow>(db, `SELECT ${COLS} FROM assets ${where} ORDER BY name COLLATE NOCASE`, ...args).map((r) => assetJson(db, r, withCompany)),
  });

  app.get('/api/companies/:cid/assets/:layoutId', async (req) => {
    const { cid, layoutId } = req.params as { cid: string; layoutId: string };
    getCompany(db, cid);
    getLayout(db, layoutId);
    return listFor('WHERE archived_at IS NULL AND company_id = ? AND layout_id = ?', [cid, layoutId]);
  });

  app.get('/api/global/assets/:layoutId', async (req) => {
    const { layoutId } = req.params as { layoutId: string };
    getLayout(db, layoutId);
    return listFor('WHERE archived_at IS NULL AND layout_id = ?', [layoutId], true);
  });

  app.post('/api/companies/:cid/assets', LARGE, async (req, rep: FastifyReply) => {
    const { cid } = req.params as { cid: string };
    const body = parse(assetCreate, req.body);
    getCompany(db, cid);
    const layout = layoutFields(db, body.layoutId);
    const user = req.user!;
    requireSecretAccess(db, user, cid, layout, body.fields ?? [], true);
    const id = newId('ast');
    const now = nowIso();
    tx(db, () => {
      db.prepare('INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, cid, layout.id, body.name, now, now, user.name);
      storeFields(db, id, layout, body.fields ?? []);
      logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'created', title: body.name, record: { type: 'asset', id }, companyId: cid });
    });
    return rep.code(201).send(assetJson(db, getAsset(db, id)));
  });

  app.get('/api/assets/:id', async (req) => assetJson(db, getAsset(db, (req.params as { id: string }).id)));

  app.put('/api/assets/:id', LARGE, async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(assetUpdate, req.body);
    const row = getAsset(db, id);
    if (body.name === undefined && body.fields === undefined) throw ApiError.badRequest('Nothing to update');
    const layout = layoutFields(db, row.layout_id);
    const user = req.user!;
    requireSecretAccess(db, user, row.company_id ?? '', layout, body.fields ?? [], false);
    refuseStaleFields(db, id, layout, body.fields ?? []);
    tx(db, () => {
      changeAsset(db, id, () => {
        if (body.name !== undefined) run(db, 'UPDATE assets SET name = ? WHERE id = ?', body.name, id);
        if (body.fields?.length) patchFields(db, id, layout, new Map(body.fields.map((f) => [f.fieldId, String(f.value ?? '')])));
      });
      run(db, 'UPDATE assets SET updated_at = ?, updated_by = ? WHERE id = ?', nowIso(), user.name, id);
      logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'updated', title: body.name ?? row.name, record: { type: 'asset', id }, companyId: row.company_id });
    });
    return assetJson(db, getAsset(db, id));
  });

  /* In step with the documentation of a provider: what differs, and the decision. */
  app.get('/api/assets/:id/sync', async (req) => {
    const row = getAsset(db, (req.params as { id: string }).id), reveal = (req.query as { reveal?: string }).reveal === '1';
    if (reveal) { requirePasswordAccess(db, req.user!, row.company_id ?? ''); logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'compared the passwords of', title: row.name, record: { type: 'asset', id: row.id }, companyId: row.company_id }); }
    return docClash(db, 'asset', row.id, docsProvider, reveal).catch(asProblem);
  });
  app.post('/api/assets/:id/sync', async (req) => {
    const { keep } = parse(z.object({ keep: z.enum(['atlas', 'theirs']).optional() }), req.body ?? {}), row = getAsset(db, (req.params as { id: string }).id);
    await settleDoc(db, 'asset', row.id, docsProvider, keep, (clash) => { if (clash.some(isSecret)) requirePasswordAccess(db, req.user!, row.company_id ?? ''); }).catch(asProblem);
    if (keep) logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: `kept the ${keep === 'atlas' ? 'Atlas' : 'synced'} version of`, title: row.name, record: { type: 'asset', id: row.id }, companyId: row.company_id });
    return assetJson(db, getAsset(db, row.id));
  });

  /** One secret field, for people who may see this client's passwords. */
  app.get('/api/assets/:id/fields/:fieldId/reveal', async (req) => {
    const { id, fieldId } = req.params as { id: string; fieldId: string };
    const row = getAsset(db, id), field = fieldsOf(db, row.layout_id).find((f) => f.id === fieldId && f.type === 'secret');
    if (!field) throw ApiError.notFound('Field');
    requirePasswordAccess(db, req.user!, row.company_id ?? '');
    const stored = one<{ value: string }>(db, 'SELECT value FROM asset_fields WHERE asset_id = ? AND field_id = ?', id, fieldId)?.value ?? '';
    logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: `viewed ${field.label} of`, title: row.name, record: { type: 'asset', id }, companyId: row.company_id });
    return { value: decryptSecret(stored) };
  });

  app.delete('/api/assets/:id', async (req, rep: FastifyReply) => {
    const { id } = req.params as { id: string };
    const row = getAsset(db, id);
    const user = req.user!;
    if (user.role !== 'admin') throw ApiError.forbidden('Only an administrator can delete an asset for good. Archive it instead');
    tx(db, () => {
      removeRecordMeta(db, 'asset', id);
      run(db, 'DELETE FROM asset_fields WHERE asset_id = ?', id);
      run(db, 'DELETE FROM asset_comments WHERE asset_id = ?', id);
      run(db, 'DELETE FROM assets WHERE id = ?', id);
      logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'deleted', title: row.name, companyId: row.company_id });
    });
    return rep.code(204).send();
  });

  /* ---------- comments ---------- */
  app.get('/api/assets/:id/comments', async (req) => {
    const row = getAsset(db, (req.params as { id: string }).id);
    return { items: assetJson(db, row, false).comments };
  });

  app.post('/api/assets/:id/comments', async (req, rep: FastifyReply) => {
    const { id } = req.params as { id: string };
    const body = parse(z.object({ text: z.string().trim().min(1, 'Comment is required') }), req.body);
    const row = getAsset(db, id);
    const user = req.user!;
    const commentId = newId('cmt');
    const at = nowIso();
    tx(db, () => {
      db.prepare('INSERT INTO asset_comments (id, asset_id, who, text, created_at) VALUES (?, ?, ?, ?, ?)').run(commentId, id, user.name, body.text, at);
      logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'commented', title: row.name, record: { type: 'asset', id }, companyId: row.company_id });
    });
    return rep.code(201).send({ item: { id: commentId, who: user.name, text: body.text, at } });
  });

  app.delete('/api/assets/:id/comments/:commentId', async (req, rep: FastifyReply) => {
    const { id, commentId } = req.params as { id: string; commentId: string };
    getAsset(db, id);
    if (!run(db, 'DELETE FROM asset_comments WHERE id = ? AND asset_id = ?', commentId, id)) throw ApiError.notFound('Comment');
    return rep.code(204).send();
  });

  /* ---------- expirations (derived from expiry fields) ---------- */
  app.get('/api/expirations', async (req) => {
    const q = parse(z.object({ days: z.coerce.number().int().min(0).max(3650).optional(), companyId: z.string().min(1).optional() }), req.query);
    const args: string[] = [];
    let where = 'WHERE af.expiry_date IS NOT NULL AND a.archived_at IS NULL';
    if (q.days !== undefined) { where += ' AND af.expiry_date BETWEEN ? AND ?'; args.push(todayIso(), addDays(todayIso(), q.days)); }
    if (q.companyId) { where += ' AND a.company_id = ?'; args.push(q.companyId); }
    const rows = all<{ asset_id: string; name: string; company_id: string | null; label: string; expiry_date: string }>(
      db,
      `SELECT af.asset_id, a.name, a.company_id, af.label, af.expiry_date FROM asset_fields af JOIN assets a ON a.id = af.asset_id ${where} ORDER BY af.expiry_date, a.name`,
      ...args,
    );
    return {
      items: rows.map((r) => ({
        asset: r.asset_id,
        assetName: r.name,
        type: r.label,
        date: r.expiry_date,
        days: Math.round((Date.parse(r.expiry_date) - Date.parse(todayIso())) / 86400000),
        companyId: r.company_id,
        companyName: r.company_id ? companyName(db, r.company_id) : '',
      })),
    };
  });

  /* ---------- CSV ---------- */
  app.post('/api/companies/:cid/assets/import', async (req) => {
    const { cid } = req.params as { cid: string };
    const body = parse(z.object({ layoutId: z.string().min(1, 'Choose a layout'), csv: z.string().min(1, 'Paste CSV text') }), req.body);
    getCompany(db, cid);
    const layout = layoutFields(db, body.layoutId);
    const rows = parseCsv(body.csv);
    if (rows.length < 2) throw ApiError.badRequest('Paste a header row and at least one data row', { csv: 'Paste a header row and at least one data row' });
    const head = rows[0]!.map((h) => h.trim().toLowerCase());
    if (!head.includes('name')) throw ApiError.badRequest('The header row needs a "name" column', { csv: 'The header row needs a "name" column' });
    const byLabel = new Map(layout.fields.map((f) => [f.label.toLowerCase(), f]));
    const shown = new Map<string, string>();
    head.forEach((h, j) => shown.set(h, rows[0]![j] ?? h));
    const problems: Record<string, string> = {};
    const parsed: Array<{ row: number; name: string; values: Array<{ fieldId: string; value: string }> }> = [];
    rows.slice(1).forEach((r, i) => {
      const cells = new Map<string, string>();
      head.forEach((h, j) => cells.set(h, byLabel.get(h)?.type === 'secret' ? r[j] ?? '' : (r[j] ?? '').trim())); // a secret keeps its spaces
      const name = cells.get('name') ?? '';
      if (!name) { problems[`row${i + 2}.name`] = 'Name is required'; return; }
      const values: Array<{ fieldId: string; value: string }> = [];
      for (const [h, v] of cells) {
        if (h === 'name' || !v) continue;
        const f = byLabel.get(h);
        if (!f) continue;
        try { coerceFieldValue(f, v); } catch (e) { problems[`row${i + 2}.${shown.get(h) ?? h}`] = (e as Error).message; }
        values.push({ fieldId: f.id, value: v });
      }
      parsed.push({ row: i + 2, name, values });
    });
    if (Object.keys(problems).length) throw ApiError.badRequest('Some rows do not match the layout', problems);
    if (!parsed.length) throw ApiError.badRequest('No rows with a name were found', { csv: 'No rows with a name were found' });
    const user = req.user!;
    for (const p of parsed) requireSecretAccess(db, user, cid, layout, p.values, true);
    const now = nowIso();
    tx(db, () => {
      for (const p of parsed) {
        const id = newId('ast');
        db.prepare('INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, cid, layout.id, p.name, now, now, user.name);
        try { storeFields(db, id, layout, p.values); } catch (e) {
          if (!(e instanceof ApiError) || !e.details) throw e;
          for (const [k, v] of Object.entries(e.details)) { const label = layout.fields.find((f) => k === `fields.${f.id}`)?.label ?? k; problems[`row${p.row}.${shown.get(label.toLowerCase()) ?? label}`] = v; }
        }
      }
      if (Object.keys(problems).length) throw ApiError.badRequest('Some rows do not match the layout', problems); // and none is kept
      logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'imported', title: `${parsed.length} ${layout.name} rows`, companyId: cid });
    });
    return { imported: parsed.length };
  });

  app.get('/api/companies/:cid/assets/:layoutId/export.csv', async (req, rep: FastifyReply) => {
    const { cid, layoutId } = req.params as { cid: string; layoutId: string };
    const company = getCompany(db, cid);
    const layout = layoutFields(db, layoutId);
    const valueFields = layout.fields.map((f) => f.label);
    const rows = all<{ id: string }>(db, 'SELECT id FROM assets WHERE archived_at IS NULL AND company_id = ? AND layout_id = ? ORDER BY name COLLATE NOCASE', cid, layoutId)
      .map((r) => [getAsset(db, r.id).name, ...assetFieldValues(db, r.id, layout.fields.map((f) => f.id))]);
    const csv = toCsv([['name', ...valueFields], ...rows]);
    return rep.code(200).headers({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${slugify(company.name)}-${slugify(layout.name)}.csv"` }).send(csv);
  });
};

function assetFieldValues(db: DB, assetId: string, fieldIds: string[]): string[] {
  const byId = new Map(all<{ field_id: string | null; value: string }>(db, 'SELECT field_id, value FROM asset_fields WHERE asset_id = ?', assetId).map((r) => [r.field_id, r.value.startsWith('v1:') ? '' : r.value])); // secrets stay out of exports
  return fieldIds.map((id) => byId.get(id) ?? '');
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1) + n * 86400000);
  return t.toISOString().slice(0, 10);
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'export';
}

export default routes;
