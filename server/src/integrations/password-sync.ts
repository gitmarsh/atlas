/* Keeps password records in step with a Bitwarden / Vaultwarden account.

   Bitwarden is the source of truth. A sync copies every login of a mapped collection or folder into the client it
   is mapped to, follows changes, and removes copies whose item is gone. When the connection allows it
   (config.push), a change made in Atlas is written to Bitwarden first and then to the copy; otherwise the copies
   are read-only here. The secrets are encrypted at rest like every other password. */
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError } from '../http.js';
import { logActivity, removeRecordMeta } from '../records.js';
import { decryptSecret, encryptSecret, usesDevSecret } from '../slices/crypto.js';
import { withVault, type Bw } from './bitwarden-cli.js';
import { configOf, contextFor, type IntegrationRow } from './runner.js';
import { ConnectError, type ConnectContext } from './types.js';

interface Uri { match?: number | null; uri?: string | null }
interface Item {
  id: string; type: number; name: string; notes?: string | null; reprompt?: number; deletedDate?: string | null;
  organizationId?: string | null; folderId?: string | null; collectionIds?: string[] | null; revisionDate: string;
  login?: { username?: string | null; password?: string | null; uris?: Uri[] | null } | null;
}
interface Container { id: string | null; name: string; organizationId?: string | null }
export interface SourceRow { integration_id: string; kind: 'collection' | 'folder'; external_id: string; organization_id: string | null; name: string; logins: number; client_id: string | null }
interface LinkRow { password_id: string; integration_id: string; item_id: string; revision: string }
interface CopyRow { id: string; company_id: string; name: string; username: string; secret: string; url: string; notes: string }
export interface Fields { name: string; username: string; password: string; url: string; notes: string }

const LOGIN = 1;
const COPY_COLS = 'p.id, p.company_id, p.name, p.username, p.secret, p.url, p.notes';

/** The page links to this value, so only web addresses pass; "nas.local" becomes "https://nas.local". */
export function webUrl(raw: string | null | undefined): string {
  const v = (raw ?? '').trim();
  if (/^https?:\/\/\S+$/i.test(v)) return v;
  return /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(v) ? `https://${v}` : '';
}
function urlIndex(item: Item): number {
  return (item.login?.uris ?? []).findIndex((u) => webUrl(u.uri) !== '');
}
function fieldsOf(item: Item): Fields {
  return {
    name: item.name || '(no name)', username: item.login?.username ?? '', password: item.login?.password ?? '',
    url: webUrl(item.login?.uris?.[urlIndex(item)]?.uri), notes: item.notes ?? '',
  };
}

function list<T>(bw: Bw, what: string): Promise<T[]> {
  return bw<{ data?: T[] }>(['list', what]).then((r) => r.data ?? []);
}

/** Vault secrets must not sit in the database under the key that is printed in this repository. */
export function requireOwnSecret(): void {
  if (usesDevSecret()) throw new ConnectError('Set ATLAS_SECRET on the Atlas server first; without it passwords are stored under a publicly known key');
}

export async function testVault(ctx: ConnectContext): Promise<void> {
  requireOwnSecret();
  await withVault(ctx, async () => {});
}

/* ---------- Bitwarden -> Atlas ---------- */

function writeCopy(db: DB, id: string, f: Fields, revision: string): void {
  run(db, 'UPDATE passwords SET name = ?, username = ?, secret = ?, url = ?, notes = ?, updated_at = ? WHERE id = ?', f.name, f.username, encryptSecret(f.password), f.url, f.notes, revision, id);
}
function sameAs(row: CopyRow, f: Fields): boolean {
  return row.name === f.name && row.username === f.username && row.url === f.url && row.notes === f.notes && decryptSecret(row.secret) === f.password;
}
/** An existing unlinked record that clearly is this login is linked instead of duplicated. It never loses a value. */
function findTwin(db: DB, companyId: string, f: Fields): CopyRow | undefined {
  const fits = (mine: string, theirs: string) => mine === '' || mine === theirs;
  return all<CopyRow>(db, `SELECT ${COPY_COLS} FROM passwords p LEFT JOIN password_links l ON l.password_id = p.id WHERE l.password_id IS NULL AND p.company_id = ? AND LOWER(p.name) = LOWER(?)`, companyId, f.name)
    .find((r) => fits(r.username, f.username) && fits(r.url, f.url) && fits(r.notes, f.notes) && fits(decryptSecret(r.secret), f.password));
}

export async function syncPasswords(db: DB, integration: IntegrationRow): Promise<{ fetched: number; upserted: number; note: string | null }> {
  requireOwnSecret();
  return withVault(contextFor(integration), async (bw) => {
    const items = (await list<Item>(bw, 'items')).filter((i) => i.type === LOGIN && !i.deletedDate);
    const collections = await list<Container>(bw, 'collections');
    const folders = (await list<Container>(bw, 'folders')).filter((f) => f.id);
    return tx(db, () => apply(db, integration, items, collections, folders));
  });
}

function apply(db: DB, integration: IntegrationRow, items: Item[], collections: Container[], folders: Container[]) {
  const id = integration.id;
  const links = all<LinkRow & CopyRow>(db, `SELECT l.*, ${COPY_COLS} FROM password_links l JOIN passwords p ON p.id = l.password_id WHERE l.integration_id = ?`, id);
  // An account that lost access answers with an empty vault, not an error. That must not wipe the copies.
  if (!items.length && links.length) throw new ConnectError(`Bitwarden returned no logins, so the ${links.length} copies in Atlas were left alone. Check what this account can see`);

  /* sources: refresh names and counts, drop the ones that are gone */
  const seen = new Set<string>();
  const upsert = db.prepare(`INSERT INTO password_sources (integration_id, kind, external_id, organization_id, name, logins) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (integration_id, kind, external_id) DO UPDATE SET name = excluded.name, organization_id = excluded.organization_id, logins = excluded.logins`);
  for (const c of collections) { seen.add(`collection:${c.id}`); upsert.run(id, 'collection', c.id, c.organizationId ?? null, c.name, items.filter((i) => i.collectionIds?.includes(c.id!)).length); }
  for (const f of folders) { seen.add(`folder:${f.id}`); upsert.run(id, 'folder', f.id, null, f.name, items.filter((i) => i.folderId === f.id).length); }
  const clientOf = new Map<string, string | null>();
  for (const s of sources(db, id)) {
    const key = `${s.kind}:${s.external_id}`;
    if (seen.has(key)) clientOf.set(key, s.client_id);
    else run(db, 'DELETE FROM password_sources WHERE integration_id = ? AND kind = ? AND external_id = ?', id, s.kind, s.external_id);
  }

  /* copies */
  const existing = new Map(links.map((l) => [`${l.item_id}|${l.company_id}`, l]));
  let created = 0, updated = 0, removed = 0, reprompt = 0, unmapped = 0;
  for (const item of items) {
    const keys = [...(item.collectionIds ?? []).map((c) => `collection:${c}`), ...(item.folderId ? [`folder:${item.folderId}`] : [])];
    const clients = new Set(keys.map((k) => clientOf.get(k)).filter((c): c is string => !!c));
    if (!clients.size && integration.company_id) clients.add(integration.company_id);
    if (!clients.size) { unmapped++; continue; }
    // "Master password re-prompt" asks for a check Atlas cannot make, so these stay in Bitwarden only.
    if (item.reprompt) { reprompt++; continue; }
    const f = fieldsOf(item);
    for (const client of clients) {
      const key = `${item.id}|${client}`, link = existing.get(key);
      existing.delete(key);
      if (link) {
        if (!sameAs(link, f)) { writeCopy(db, link.password_id, f, item.revisionDate); updated++; }
        run(db, 'UPDATE password_links SET revision = ? WHERE password_id = ?', item.revisionDate, link.password_id);
      } else { addCopy(db, id, item, client); created++; }
    }
  }
  for (const gone of existing.values()) {
    removeCopy(db, gone.password_id);
    logActivity(db, { actorName: integration.name, action: 'removed (no longer synced from Bitwarden)', title: gone.name, record: { type: 'password', id: gone.password_id }, companyId: gone.company_id });
    removed++;
  }
  const parts = [created && `${created} added`, updated && `${updated} updated`, removed && `${removed} removed`,
    unmapped && `${unmapped} not mapped to a client`, reprompt && `${reprompt} skipped (master password re-prompt)`].filter(Boolean);
  return { fetched: items.length, upserted: created + updated, note: parts.join(', ') || null };
}

function addCopy(db: DB, integrationId: string, item: Item, companyId: string): string {
  const f = fieldsOf(item), twin = findTwin(db, companyId, f), id = twin?.id ?? newId('pw');
  if (!twin) run(db, "INSERT INTO passwords (id, company_id, name, secret, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?)", id, companyId, f.name, nowIso(), item.revisionDate);
  writeCopy(db, id, f, item.revisionDate);
  run(db, 'INSERT INTO password_links (password_id, integration_id, item_id, revision) VALUES (?, ?, ?, ?)', id, integrationId, item.id, item.revisionDate);
  return id;
}
function removeCopy(db: DB, passwordId: string): void {
  run(db, 'DELETE FROM passwords WHERE id = ?', passwordId);
  removeRecordMeta(db, 'password', passwordId);
}

/* ---------- Atlas -> Bitwarden ---------- */

export interface PasswordLink { integration: IntegrationRow; itemId: string; writable: boolean }

const writable = (i: IntegrationRow) => configOf(i).push === true && i.status !== 'paused';

export function linkOf(db: DB, passwordId: string): PasswordLink | null {
  const l = one<LinkRow>(db, 'SELECT * FROM password_links WHERE password_id = ?', passwordId);
  if (!l) return null;
  const integration = one<IntegrationRow>(db, 'SELECT * FROM integrations WHERE id = ?', l.integration_id)!;
  return { integration, itemId: l.item_id, writable: writable(integration) };
}
/** What the API shows about a synced record. */
export function linkJson(db: DB, passwordId: string): { name: string; writable: boolean } | null {
  const l = linkOf(db, passwordId);
  return l && { name: l.integration.name, writable: l.writable };
}

function requireWritable(link: PasswordLink): void {
  if (!link.writable) throw new ApiError(409, 'managed_elsewhere', `“${link.integration.name}” manages this password. Change it in Bitwarden, or let the connection write changes back`);
}
/** Runs a write against the vault; a Bitwarden refusal reaches the user as a 502 and nothing changes in Atlas. */
async function write<T>(integration: IntegrationRow, fn: (bw: Bw) => Promise<T>): Promise<T> {
  try { requireOwnSecret(); return await withVault(contextFor(integration), fn); } catch (e) {
    if (e instanceof ConnectError) throw new ApiError(502, 'bitwarden', e.message);
    throw e;
  }
}

/** Writes the changed fields to the item, then refreshes every copy of it. */
export async function pushEdit(db: DB, passwordId: string, link: PasswordLink, change: Partial<Fields>): Promise<void> {
  requireWritable(link);
  await write(link.integration, async (bw) => {
    const item = await bw<Item>(['get', 'item', link.itemId]);
    const known = one<LinkRow>(db, 'SELECT * FROM password_links WHERE password_id = ?', passwordId);
    if (!known) throw ApiError.notFound('Password');
    if (item.revisionDate !== known.revision) throw new ApiError(409, 'conflict', 'This login changed in Bitwarden since the last sync. Sync the connection, then make your change again');
    const login = (item.login ??= {});
    if (change.name !== undefined) item.name = change.name;
    if (change.notes !== undefined) item.notes = change.notes || null;
    if (change.username !== undefined) login.username = change.username || null;
    if (change.password !== undefined) login.password = change.password || null;
    if (change.url !== undefined) {
      const uris = (login.uris ??= []), at = urlIndex(item);
      if (at >= 0) { if (change.url) uris[at]!.uri = change.url; else uris.splice(at, 1); } else if (change.url) uris.push({ match: null, uri: change.url });
    }
    const saved = await bw<Item>(['edit', 'item', link.itemId], item);
    tx(db, () => {
      for (const c of all<LinkRow>(db, 'SELECT * FROM password_links WHERE integration_id = ? AND item_id = ?', link.integration.id, link.itemId)) {
        writeCopy(db, c.password_id, fieldsOf(saved), saved.revisionDate);
        run(db, 'UPDATE password_links SET revision = ? WHERE password_id = ?', saved.revisionDate, c.password_id);
      }
    });
  });
}

/** Moves the item to Bitwarden's trash (restorable there) and removes every copy. */
export async function pushDelete(db: DB, link: PasswordLink): Promise<void> {
  requireWritable(link);
  await write(link.integration, async (bw) => {
    await bw(['delete', 'item', link.itemId]);
    tx(db, () => { for (const c of all<LinkRow>(db, 'SELECT * FROM password_links WHERE integration_id = ? AND item_id = ?', link.integration.id, link.itemId)) removeCopy(db, c.password_id); });
  });
}

/** Creates the login in a collection or folder that belongs to `companyId`; returns the new record's id. */
export async function pushCreate(db: DB, companyId: string, target: { integrationId: string; kind: string; id: string }, f: Fields): Promise<string> {
  const t = passwordTargets(db).find((x) => x.integrationId === target.integrationId && x.kind === target.kind && x.id === target.id && x.company === companyId);
  if (!t) throw ApiError.badRequest('Validation failed', { target: 'This client has no such place in Bitwarden' });
  const integration = one<IntegrationRow>(db, 'SELECT * FROM integrations WHERE id = ?', t.integrationId)!;
  const collection = t.kind === 'collection';
  return write(integration, async (bw) => {
    const saved = await bw<Item>(['create', 'item'], {
      type: LOGIN, name: f.name, notes: f.notes || null, favorite: false, fields: [], reprompt: 0,
      organizationId: collection ? t.organizationId : null, collectionIds: collection ? [t.id] : null, folderId: collection ? null : t.id,
      login: { username: f.username || null, password: f.password || null, totp: null, uris: f.url ? [{ match: null, uri: f.url }] : [] },
    });
    return tx(db, () => addCopy(db, integration.id, saved, companyId));
  });
}

/* ---------- sources ---------- */

export function sources(db: DB, integrationId: string): SourceRow[] {
  return all<SourceRow>(db, 'SELECT * FROM password_sources WHERE integration_id = ? ORDER BY kind, name COLLATE NOCASE', integrationId);
}

/** Sources for the mapping dialog. An unmapped one named like a client ("Clients/Acme") carries that as a suggestion. */
export function sourcesJson(db: DB, integrationId: string) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const companies = all<{ id: string; name: string }>(db, 'SELECT id, name FROM companies').map((c) => ({ id: c.id, key: norm(c.name) }));
  return sources(db, integrationId).map((s) => {
    const parts = s.name.split('/').map(norm);
    return { kind: s.kind, id: s.external_id, name: s.name, logins: s.logins, companyId: s.client_id, suggestedCompanyId: s.client_id ? null : companies.find((c) => c.key && parts.includes(c.key))?.id ?? null };
  });
}

export function mapSources(db: DB, integrationId: string, items: { kind: string; id: string; companyId: string | null }[]): void {
  tx(db, () => {
    for (const i of items) {
      if (i.companyId && !one(db, 'SELECT id FROM companies WHERE id = ?', i.companyId)) throw ApiError.notFound('Company');
      if (!run(db, 'UPDATE password_sources SET client_id = ? WHERE integration_id = ? AND kind = ? AND external_id = ?', i.companyId, integrationId, i.kind, i.id)) throw ApiError.notFound('Collection');
    }
  });
}

/** Where a new password can be created, for connections that write back. */
export function passwordTargets(db: DB) {
  return all<IntegrationRow>(db, "SELECT * FROM integrations WHERE provider = 'bitwarden' ORDER BY name").filter(writable).flatMap((i) =>
    sources(db, i.id).map((s) => ({ integrationId: i.id, kind: s.kind, id: s.external_id, organizationId: s.organization_id, company: s.client_id ?? i.company_id, label: `${i.name}: ${s.name}` })).filter((t) => t.company));
}
