/* A password of Atlas that is a secret custom field in NinjaOne as well: of an organization, a location or a device.
   Scripts there read the field while they run, so the password is never part of a script.

   Both sides stay the same. A new password in Atlas goes to NinjaOne within a minute; one a script writes there (rotating
   the local administrator, for example) comes back with the next run, and the old one is kept under Earlier passwords.
   Changed on both sides, or emptied on one: a person decides. */
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError } from '../http.js';
import { filterSeq } from '../lib/seq.js';
import { logActivity } from '../records.js';
import { clashOf, fieldsMode, wantsSecrets } from './doc-links.js';
import { hash, type Base } from './doc-merge.js';
import { decryptSecret, encryptSecret, fingerprint } from '../slices/crypto.js';
import { rememberPassword } from '../slices/password-history.js';
import { asUser, get, list } from './adapters/ninjaone-api.js';
import { allLocations, customFieldList, homeOf, masked, pathFor, type CustomField, type Locations } from './adapters/ninjaone-docs.js';
import { signedIn, userToken } from './adapters/ninjaone-user.js';
import { refusal } from './doc-sync.js';
import { linkOf, pushEdit } from './password-sync.js';
import { configOf, contextFor, type IntegrationRow } from './runner.js';
import { sources } from './sources.js';
import { ConnectError } from './types.js';

interface FieldLink { id: string; integration_id: string; password_id: string; entity: string; source_id: string; place: string; field: string; base: string; clash: number; problem: string; checked_at: string }
interface Password { id: string; company_id: string; name: string; secret: string; archived_at: string | null }
type Spot = Pick<FieldLink, 'entity' | 'source_id' | 'field'>;
type Keep = 'atlas' | 'theirs';

const passwordOf = (db: DB, id: string) => one<Password>(db, 'SELECT id, company_id, name, secret, archived_at FROM passwords WHERE id = ?', id);
const rowOf = async (db: DB, id: string) => (await one<IntegrationRow>(db, 'SELECT * FROM integrations WHERE id = ?', id))!;
const save = (db: DB, l: FieldLink) => run(db, 'UPDATE password_fields SET source_id = ?, base = ?, clash = ?, problem = ?, checked_at = ? WHERE id = ?', l.source_id, l.base, l.clash, l.problem, l.checked_at, l.id);
const token = (db: DB, id: string) => (fresh?: boolean) => userToken(db, id, fresh);

async function readField(db: DB, row: IntegrationRow, s: Spot): Promise<string> {
  const v = ((await asUser(contextFor(row), token(db, row.id), pathFor(s.entity, s.source_id))) as Record<string, unknown> | null)?.[s.field];
  if (masked(v)) throw new ConnectError('NinjaOne shows only dots to the person who signed in', 403);
  return v === null || v === undefined ? '' : String(v);
}
const writeField = (db: DB, row: IntegrationRow, s: Spot, value: string) => asUser(contextFor(row), token(db, row.id), pathFor(s.entity, s.source_id), { method: 'PATCH', body: { [s.field]: value || null } });

/** What scripts may do with a field, kept for filling in scripts without asking NinjaOne. */
export async function rememberFields(db: DB, integrationId: string, fields: Pick<CustomField, 'name' | 'label' | 'scopes' | 'script'>[]): Promise<void> {
  await tx(db, async () => {
    await run(db, 'DELETE FROM provider_fields WHERE integration_id = ?', integrationId);
    for (const f of fields) await run(db, 'INSERT INTO provider_fields (integration_id, name, label, scopes, script) VALUES (?, ?, ?, ?, ?) ON CONFLICT (integration_id, name) DO UPDATE SET label = excluded.label, scopes = excluded.scopes, script = excluded.script', integrationId, f.name, f.label, JSON.stringify(f.scopes), f.script ? 1 : 0);
  });
}
async function loadFields(db: DB, row: IntegrationRow): Promise<CustomField[]> {
  const fields = customFieldList(await get(contextFor(row), '/v2/device-custom-fields', { scopes: 'all' }));
  await rememberFields(db, row.id, fields);
  return fields.filter((f) => f.type === 'TEXT_ENCRYPTED' && f.readable && f.writable);
}

/* ---------- where a password can go ---------- */

const orgsOf = async (db: DB, row: IntegrationRow, companyId: string) => (await sources(db, row.id)).filter((s) => s.kind === 'organization' && (s.client_id ?? row.company_id) === companyId);
const owns = async (db: DB, row: IntegrationRow, companyId: string, source: string) => (await orgsOf(db, row, companyId)).some((s) => s.external_id === source);
const ELSEWHERE = 'belongs to another client in NinjaOne now', GONE = 'is no longer in NinjaOne';
const connections = async (db: DB, companyId: string) => filterSeq((await all<IntegrationRow>(db, "SELECT * FROM integrations WHERE provider = 'ninjaone' AND status <> 'paused' ORDER BY name")), async (r) => (await orgsOf(db, r, companyId)).length);
export const canHaveFields = async (db: DB, companyId: string) => (await connections(db, companyId)).length > 0;

interface Place { id: string; scope: string; name: string; source: string }
export async function fieldTargets(db: DB, companyId: string) {
  return Promise.all((await connections(db, companyId)).map(async (row) => {
    if (!signedIn(row)) return { id: row.id, name: row.name, signedIn: false, fields: [], places: [] as Place[] };
    const fields = await loadFields(db, row), orgs = await orgsOf(db, row, companyId), ids = new Set(orgs.map((o) => o.external_id));
    const locations = fields.some((f) => f.scopes.includes('location')) ? (await list(contextFor(row), '/v2/locations')).filter((l) => ids.has(String(l.organizationId))) : [];
    const devices = await all<{ id: string; source: string; name: string }>(db, 'SELECT l.external_id AS id, l.source_id AS source, a.name FROM asset_links l JOIN assets a ON a.id = l.asset_id WHERE l.integration_id = ? AND a.company_id = ? AND a.archived_at IS NULL AND l.external_id NOT ILIKE \'%:%\' ORDER BY a.name COLLATE NOCASE', row.id, companyId);
    const places: Place[] = [...orgs.map((o) => ({ id: `organization:${o.external_id}`, scope: 'organization', name: o.name, source: o.external_id })), ...locations.map((l) => ({ id: `location:${l.id}`, scope: 'location', name: String(l.name ?? ''), source: String(l.organizationId) })), ...devices.map((d) => ({ id: `node:${d.id}`, scope: 'node', name: d.name, source: d.source }))];
    return { id: row.id, name: row.name, signedIn: true, fields: fields.map((f) => ({ name: f.name, label: f.label, scopes: f.scopes, script: f.script })), places };
  }));
}

/** Why a script on a device cannot read this field, or nothing. */
function unreadable(entity: string, label: string, def: { script: number | null; scopes: string | null }): string {
  if (def.script === 0) return `NinjaOne does not let scripts read “${label}”. Set its permission for automations to read`;
  if (def.scopes && !entity.startsWith('node:') && !(JSON.parse(def.scopes) as string[]).includes('node')) return `“${label}” is not there on devices in NinjaOne. Add “Device” to its definition scope`;
  return '';
}

type Shown = FieldLink & { connection: string; label: string | null; script: number | null; scopes: string | null };
export const fieldsOfPassword = async (db: DB, passwordId: string) => (await all<Shown>(db, `SELECT f.*, i.name AS connection, p.label, p.script, p.scopes FROM password_fields f JOIN integrations i ON i.id = f.integration_id
  LEFT JOIN provider_fields p ON p.integration_id = f.integration_id AND p.name = f.field WHERE f.password_id = ? ORDER BY f.place`, passwordId))
  .map((l) => ({ id: l.id, connection: l.connection, place: l.place, scope: l.entity.split(':')[0]!, field: l.field, label: l.label ?? l.field, clash: l.clash === 1, problem: l.problem, unreadable: unreadable(l.entity, l.label ?? l.field, l) }));

export async function addField(db: DB, passwordId: string, want: { integrationId: string; entity: string; field: string; replace?: Keep }, by: string): Promise<void> {
  const p = (await passwordOf(db, passwordId))!, target = (await fieldTargets(db, p.company_id)).find((t) => t.id === want.integrationId);
  if (!target) throw ApiError.notFound('Connection');
  if (!target.signedIn) throw new ApiError(409, 'sign_in', 'Sign in to NinjaOne first: Admin, Integrations, “What to sync”');
  const place = target.places.find((x) => x.id === want.entity), field = target.fields.find((f) => f.name === want.field);
  if (!place || !field || !field.scopes.includes(place.scope)) throw ApiError.badRequest('Validation failed', { field: 'Choose a place, and a secret field that exists there' });
  if (await one(db, 'SELECT 1 AS x FROM password_fields WHERE integration_id = ? AND entity = ? AND field = ?', target.id, place.id, field.name)) throw new ApiError(409, 'conflict', 'This field already belongs to a password in Atlas');

  const row = await rowOf(db, target.id), spot: Spot = { entity: place.id, source_id: place.source, field: field.name };
  const home = await homeOf(contextFor(row), place.id);
  if (!home || !await owns(db, row, p.company_id, home)) throw new ApiError(409, 'conflict', home ? `${place.name} ${ELSEWHERE}` : `${place.name} ${GONE}`);
  spot.source_id = home;
  const there = await readField(db, row, spot), here = decryptSecret(p.secret), take = want.replace === 'theirs' || !here;
  if (!want.replace && there && here && there !== here) throw new ApiError(409, 'differs', 'NinjaOne has another password in this field');
  if (take ? !there : !here) throw ApiError.badRequest(here ? 'The field in NinjaOne is empty' : 'This password is empty, and so is the field in NinjaOne');
  // First the value, then the link: nothing is remembered about a write that did not happen.
  if (take && there !== here) await takeOver(db, row, p, there, by); else if (there !== here) await writeField(db, row, spot, here);
  await tx(db, async () => {
    await run(db, "INSERT INTO password_fields (id, integration_id, password_id, entity, source_id, place, field, base, clash, problem, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?)", newId('pf'), row.id, p.id, spot.entity, spot.source_id, place.name, spot.field, fingerprint(take ? there : here), nowIso());
    await setConfig(db, row.id, true);
  });
}
/** They go their own ways from here. The value stays on both sides. */
export async function dropField(db: DB, passwordId: string, id: string): Promise<void> {
  const l = await one<FieldLink>(db, 'SELECT * FROM password_fields WHERE id = ? AND password_id = ?', id, passwordId);
  if (!l) throw ApiError.notFound('Field');
  await tx(db, async () => { await run(db, 'DELETE FROM password_fields WHERE id = ?', id); if (!await one(db, 'SELECT 1 AS x FROM password_fields WHERE integration_id = ?', l.integration_id)) await setConfig(db, l.integration_id, false); });
}
/** Whether a run of the connection has this to do. */
async function setConfig(db: DB, integrationId: string, on: boolean): Promise<void> {
  const { passwordFields: _, ...config } = configOf(await rowOf(db, integrationId));
  await run(db, 'UPDATE integrations SET config = ? WHERE id = ?', JSON.stringify(on ? { ...config, passwordFields: true } : config), integrationId);
}

/* ---------- keeping both the same ---------- */

/** The value of NinjaOne becomes the password, here and in Bitwarden when that goes both ways. */
async function takeOver(db: DB, row: IntegrationRow, p: Password, value: string, by: string): Promise<void> {
  const link = await linkOf(db, p.id);
  if (link) await pushEdit(db, p.id, link, { password: value }, by);
  else await tx(db, async () => { await rememberPassword(db, p.id, decryptSecret(p.secret), by); await run(db, 'UPDATE passwords SET secret = ?, password_changed_at = ?, updated_at = ? WHERE id = ?', encryptSecret(value), nowIso(), nowIso(), p.id); });
  await logActivity(db, { actorName: by, action: `took the password from ${row.name} for`, title: p.name, record: { type: 'password', id: p.id }, companyId: p.company_id });
}

type Result = 'same' | 'sent' | 'took' | 'clash' | 'refused' | 'skipped';
/** `fields`: the secret fields there are now, when they were just read. `locations`: read once for a whole run. */
async function settle(db: DB, row: IntegrationRow, l: FieldLink, by: string, keep?: Keep, fields?: CustomField[], locations?: Locations): Promise<Result> {
  const p = await passwordOf(db, l.password_id); if (!p || p.archived_at) return 'skipped';
  const done = async (what: Result, more: Partial<FieldLink> = {}): Promise<Result> => { await save(db, Object.assign(l, { clash: 0, problem: '', checked_at: nowIso() }, more)); return what; };
  try {
    // Devices and locations move between organizations, and organizations between clients. A password never goes along.
    const home = await homeOf(contextFor(row), l.entity, locations);
    if (!home || !await owns(db, row, p.company_id, home)) return await done('refused', { problem: `“${l.place}” ${home ? ELSEWHERE : GONE}. Take this away${home ? ', and connect the password with a place of its own client' : ''}` });
    l.source_id = home;
    // Made anew as plain text, it would show the password to everybody there.
    if (!(fields ?? (await loadFields(db, row))).some((f) => f.name === l.field)) return await done('refused', { problem: `“${l.field}” is no longer a secret field in NinjaOne that Atlas may read and write`, clash: l.clash });
    const there = await readField(db, row, l), now = await passwordOf(db, p.id);
    // Taken away, moved or mapped anew while NinjaOne was answering.
    if (!now || !await one(db, 'SELECT 1 AS x FROM password_fields WHERE id = ?', l.id) || !await owns(db, row, now.company_id, home)) return 'skipped';
    const here = decryptSecret(now.secret), agreed = fingerprint(here);
    if (here === there) return await done('same', { base: agreed });
    const mineNew = agreed !== l.base, theirsNew = fingerprint(there) !== l.base, link = await linkOf(db, p.id);
    // With Bitwarden in charge of this password nothing else may change it, so what NinjaOne has is put right.
    const fixed = !!link && !link.writable;
    const send = keep === 'atlas' || (!keep && here !== '' && ((mineNew && !theirsNew) || (fixed && there !== '')));
    const take = !send && (keep === 'theirs' || (!keep && there !== '' && theirsNew && !mineNew));
    if (send) { await writeField(db, row, l, here); return await done('sent', { base: agreed }); }
    if (take) { await takeOver(db, row, now, there, by); return await done('took', { base: fingerprint(there) }); }
    return await done('clash', { clash: 1 });
  } catch (e) { if (refusal(e)) return await done('refused', { problem: e.message, clash: l.clash }); throw e; }
}

export async function syncPasswordFields(db: DB, row: IntegrationRow): Promise<{ fetched: number; upserted: number; note: string | null }> {
  const links = await all<FieldLink>(db, 'SELECT * FROM password_fields WHERE integration_id = ?', row.id), n: Record<Result, number> = { same: 0, sent: 0, took: 0, clash: 0, refused: 0, skipped: 0 }; let why = '';
  const fields = links.length ? await loadFields(db, row) : [], locations = allLocations(contextFor(row));
  for (const l of links) { const r = await settle(db, row, l, row.name, undefined, fields, locations); n[r]++; if (r === 'refused') why ||= l.problem; }
  const s = (count: number, words: string, many = words) => (count ? `${count} ${count === 1 ? words : many}` : '');
  const text = [s(n.took, 'password taken from NinjaOne', 'passwords taken from NinjaOne'), s(n.sent, 'password sent to NinjaOne', 'passwords sent to NinjaOne'), s(n.clash, 'needs a decision', 'need a decision'), s(n.refused, `refused by NinjaOne (${why.replace(/[()]/g, '')})`)].filter(Boolean).join(', ');
  return { fetched: links.length, upserted: n.took, note: text || null };
}
export async function settleField(db: DB, passwordId: string, id: string, by: string, keep?: Keep): Promise<void> {
  const l = await one<FieldLink>(db, 'SELECT * FROM password_fields WHERE id = ? AND password_id = ?', id, passwordId); if (!l) throw ApiError.notFound('Field');
  const row = await rowOf(db, l.integration_id); if (row.status === 'paused') throw new ApiError(409, 'conflict', `“${row.name}” is paused. Resume it first: Admin, Integrations`);
  await settle(db, row, l, by, keep);
}
/** Passwords that were changed in Atlas since they were last compared. */
export async function sendPasswordFields(db: DB, busy: { has(id: string): boolean; add(id: string): void; delete(id: string): void }): Promise<void> {
  const links = await all<FieldLink>(db, "SELECT f.* FROM password_fields f JOIN passwords p ON p.id = f.password_id JOIN integrations i ON i.id = f.integration_id WHERE p.updated_at > f.checked_at AND p.archived_at IS NULL AND i.status <> 'paused' LIMIT 50");
  for (const l of links) {
    if (busy.has(l.integration_id)) continue;
    busy.add(l.integration_id);
    const row = await rowOf(db, l.integration_id);
    try { await settle(db, row, l, row.name); } catch (e) { await save(db, { ...l, problem: e instanceof Error ? e.message : String(e), checked_at: nowIso() }); } finally { busy.delete(l.integration_id); }
  }
}

/* ---------- for scripts ---------- */

interface Hit { entity: string; name: string; place: string; label: string | null; scopes: string | null; script: number | null; clash?: number; problem?: string }
/** A secret field of an asset that is itself a custom field in NinjaOne (field-sync.ts). When both are not the same, that is said:
    a script never gets the plain password instead. */
async function assetHit(db: DB, assetId: string, label?: string): Promise<Hit[]> {
  const l = await one<{ integration_id: string; entity: string; place: string; map: string; layout: string; base: string; clash: string; problem: string }>(db, `SELECT l.integration_id, l.base, l.clash, l.problem, l.external_id AS entity, a.name AS place, d.fields AS map, y.fields AS layout FROM doc_links l JOIN assets a ON a.id = l.record_id
    JOIN doc_layouts d ON d.integration_id = l.integration_id AND d.layout_id = a.layout_id AND d.template_id !~ '^[0-9]' JOIN asset_layouts y ON y.id = a.layout_id WHERE l.record_type = 'asset' AND l.record_id = ? AND l.kind = 'fields' AND l.resting = 0`, assetId), row = l && await rowOf(db, l.integration_id);
  const id = l && (JSON.parse(l.layout) as { id: string; label: string }[]).find((f) => f.label === label)?.id, key = l && Object.entries(JSON.parse(l.map) as Record<string, string>).find(([k, v]) => k.startsWith('s:') && v === id)?.[0];
  if (!l || !key || !fieldsMode(row!) || !wantsSecrets(row!)) return [];
  const here = decryptSecret((await one<{ value: string }>(db, 'SELECT value FROM asset_fields WHERE asset_id = ? AND field_id = ?', assetId, id!))?.value ?? '');
  const problem = clashOf(l).includes(key) ? 'NinjaOne has another password in this field. Decide on the asset which one stays' : l.problem || ((JSON.parse(l.base) as Base)[key]?.[0] === hash(here) ? '' : 'The password here is not the one in NinjaOne yet. The next sync compares them');
  const def = await one<Pick<Hit, 'label' | 'scopes' | 'script'>>(db, 'SELECT label, scopes, script FROM provider_fields WHERE integration_id = ? AND name = ?', l.integration_id, key.slice(2));
  return [{ entity: l.entity, name: key.slice(2), place: l.place, label: def?.label ?? null, scopes: def?.scopes ?? null, script: def?.script ?? null, problem }];
}
const WIDEST = ['organization', 'location', 'node'];
/** The NinjaOne field a script can read this secret from. The widest place first: one device alone is little use for a client. */
export async function fieldFor(db: DB, r: { type: string; id: string; field?: string }): Promise<{ name: string; place: string; error: string; device: boolean } | null> {
  const hits = r.type === 'asset' ? await assetHit(db, r.id, r.field) : await all<Hit>(db, "SELECT f.entity, f.field AS name, f.place, p.label, p.scopes, p.script, f.clash, f.problem FROM password_fields f LEFT JOIN provider_fields p ON p.integration_id = f.integration_id AND p.name = f.field WHERE f.password_id = ?", r.id);
  const wide = (h: Hit) => WIDEST.indexOf(h.entity.split(':')[0]!);
  const h = hits.map((x) => ({ ...x, error: x.clash ? 'NinjaOne has another password in its field. Decide on the password which one stays' : x.problem || unreadable(x.entity, x.label ?? x.name, x) })).sort((a, b) => Number(!!a.error) - Number(!!b.error) || wide(a) - wide(b))[0];
  return h ? { name: h.name, place: h.place, error: h.error, device: h.entity.startsWith('node:') } : null;
}
