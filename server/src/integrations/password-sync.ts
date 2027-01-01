/* Keeps password records in step with a Bitwarden / Vaultwarden account.

   One way (the default): Bitwarden is right, and Atlas holds read-only copies of every login in a mapped collection
   or folder. Both ways (config.push): a change goes to the side that does not have it yet. Each link remembers what
   both sides last agreed on, so a field changed on one side follows, and a field changed on both waits for somebody
   to decide. With config.sendNew, passwords that exist only in Atlas are created in Bitwarden too.

   An edit in Atlas is sent at once. When Bitwarden cannot be reached it is kept here, marked as waiting, and sent
   later. The secrets are encrypted at rest like every other password, and so is what a link remembers. */
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import type { SessionUser } from '../auth.js';
import { ApiError } from '../http.js';
import { passwordAccess } from '../identity/access.js';
import { flatMapSeq } from '../lib/seq.js';
import { logActivity, removeRecordMeta } from '../records.js';
import { decryptSecret, encryptSecret, usesDevSecret } from '../slices/crypto.js';
import { rememberPassword } from '../slices/password-history.js';
import { short } from './adapters/assets.js';
import { older, vaultBusy, withVault, type Bw } from './bitwarden-cli.js';
import { EMPTY, KEYS, fieldsOf, foreign, heard, merge, same, unread, writeItem, type Fields, type Item, type Key, type Merged } from './password-merge.js';
import { configOf, contextFor, type IntegrationRow } from './runner.js';
import { refreshSources, sources, type SourceRow } from './sources.js';
import { ConnectError, type ConnectContext } from './types.js';

export type { Fields } from './password-merge.js';

interface Container { id: string | null; name: string; organizationId?: string | null }
interface PasswordRow { id: string; company_id: string; name: string; username: string; secret: string; url: string; notes: string; otp: string }
interface LinkRow extends PasswordRow { password_id: string; integration_id: string; item_id: string; revision: string; base: string; clash: string; waiting: number; problem: string; places: string; held: number }
interface DeleteRow { item_id: string; revision: string; name: string; company_id: string }
interface Clash { keys: Key[]; theirs: Partial<Fields>; gone?: boolean }

const LOGIN = 1, SSH_KEY = 5;
/** Logins created in Bitwarden in one run. Each takes the CLI a second or two; the rest follows in the next run. */
const SEND_AT_ONCE = 40;
/** Logins missing from the lists that are asked for one by one in a run; copies of the rest stay until the next. */
const ASK_AT_ONCE = 40;
/** A place with this many logins that loses more than half of them at once was most likely closed to the account. */
const MANY = 5;
/** Bitwarden supports the current version of its CLI and the two before it; one comes about every month. */
const OLD_AFTER_MONTHS = 4;
const RETRY_MS = 5 * 60_000;
/** How long one command may take while somebody waits for a save. */
const PATIENCE_MS = 20_000;
const COLS = 'p.id, p.company_id, p.name, p.username, p.secret, p.url, p.notes, p.otp';
const LINKS = `SELECT l.*, ${COLS} FROM password_links l JOIN passwords p ON p.id = l.password_id`;

/** Bitwarden understood and said no: trying again will not help. */
class Refused extends ConnectError {}

const both = (i: IntegrationRow) => configOf(i).push === true && i.status !== 'paused';
const local = (r: PasswordRow): Fields => ({ name: r.name, username: r.username, password: decryptSecret(r.secret), url: r.url, notes: r.notes, otp: decryptSecret(r.otp) });
/** A link from before Atlas remembered this: Bitwarden was right then, and never heard of the one-time key. */
const baseOf = (r: LinkRow): Fields => (r.base ? (JSON.parse(decryptSecret(r.base)) as Fields) : { ...local(r), otp: '' });
const clashOf = (r: { clash: string }): Clash | null => (r.clash ? (JSON.parse(decryptSecret(r.clash)) as Clash) : null);
const pack = (x: object) => encryptSecret(JSON.stringify(x));
const linksOf = (db: DB, integrationId: string, itemId: string) => all<LinkRow>(db, `${LINKS} WHERE l.integration_id = ? AND l.item_id = ?`, integrationId, itemId);

/** Vault secrets must not sit in the database under the key that is printed in this repository. */
export function requireOwnSecret(): void {
  if (usesDevSecret()) throw new ConnectError('Set ATLAS_SECRET on the Atlas server first; without it passwords are stored under a publicly known key');
}

export async function testVault(ctx: ConnectContext): Promise<string> {
  requireOwnSecret();
  const version = await withVault(ctx, (bw) => bw<string>(['--version'])), [year = NaN, month = NaN] = version.split('.').map(Number), now = new Date();
  const age = now.getUTCFullYear() * 12 + now.getUTCMonth() + 1 - (year * 12 + month);
  return `Connected with version ${version} of the Bitwarden CLI${age >= OLD_AFTER_MONTHS ? `. It is ${age} months old, and Bitwarden supports only the current version and the two before it: update it on the Atlas server` : ''}`;
}

/* ---------- talking to the vault ---------- */

function list<T>(bw: Bw, what: string, ...options: string[]): Promise<T[]> {
  return bw<{ data?: T[] }>(['list', what, ...options]).then((r) => r.data ?? []);
}
/** For what a sync can do without. */
const orElse = <T>(none: T) => (e: Error): T => { if (e instanceof ConnectError) return none; throw e; };
/** A command that changes the vault. Whatever is not a connection problem is a refusal. */
async function change<T>(bw: Bw, args: string[], input?: unknown): Promise<T> {
  try { return await bw<T>(args, input); } catch (e) {
    if (e instanceof ConnectError && !/fetch|network|socket|ECONN|ENOTFOUND|EAI_AGAIN|timed? ?out|in time|gateway|unavailable|too many|\b(429|5\d\d)\b/i.test(e.message)) throw new Refused(e.message);
    throw e;
  }
}
/** The item, or null when it is gone or in the trash. */
async function fetchItem(bw: Bw, id: string): Promise<Item | null> {
  try { const item = await bw<Item>(['get', 'item', id]); return item.deletedDate ? null : item; } catch (e) {
    if (e instanceof ConnectError && /not found/i.test(e.message)) return null;
    throw e;
  }
}
async function editItem(bw: Bw, item: Item, out: Partial<Fields>): Promise<Item> {
  // These versions show a hidden password as null and write that null back, which would empty it in Bitwarden.
  if (unread(item).length) {
    const version = await bw<string>(['--version']);
    if (!older(version, '2026.4.0') && older(version, '2026.8.0')) throw new Refused(`This account cannot read the password of “${item.name}”, and version ${version} of the Bitwarden CLI would empty it. Update the CLI on the Atlas server`);
  }
  return await change<Item>(bw, ['edit', 'item', item.id], writeItem(item, out));
}
const newItem = (f: Fields, t: { kind: string; id: string; organizationId: string | null }) => ({
  type: LOGIN, name: f.name, notes: f.notes || null, favorite: false, fields: [], reprompt: 0,
  organizationId: t.kind === 'collection' ? t.organizationId : null, collectionIds: t.kind === 'collection' ? [t.id] : null, folderId: t.kind === 'collection' ? null : t.id,
  login: { username: f.username || null, password: f.password || null, totp: f.otp || null, uris: f.url ? [{ match: null, uri: f.url }] : [] },
});

/* ---------- writing records and links ---------- */

async function writeCopy(db: DB, id: string, before: string, f: Fields, at: string, by: string): Promise<void> {
  if (before !== f.password) await rememberPassword(db, id, before, by);
  await run(db, 'UPDATE passwords SET name = ?, username = ?, secret = ?, url = ?, notes = ?, otp = ?, updated_at = ?, password_changed_at = CASE WHEN ? THEN ? ELSE password_changed_at END WHERE id = ?',
    f.name, f.username, encryptSecret(f.password), f.url, f.notes, encryptSecret(f.otp), at, before !== f.password ? 1 : 0, at, id);
}
/** Gives every copy of an item the merged values and remembers where both sides stand. Returns how many copies changed. */
async function keep(db: DB, rows: LinkRow[], m: Merged, theirs: Fields, revision: string, at: string, by: string): Promise<number> {
  const clash = m.clash.length ? pack({ keys: m.clash, theirs: Object.fromEntries(m.clash.map((k) => [k, theirs[k]])) } satisfies Clash) : '';
  let changed = 0;
  for (const r of rows) {
    const now = local(r);
    if (KEYS.some((k) => now[k] !== m.fields[k])) { await writeCopy(db, r.password_id, now.password, m.fields, at, by); changed++; }
    await run(db, "UPDATE password_links SET base = ?, clash = ?, waiting = ?, problem = '', revision = ? WHERE password_id = ?", pack(m.base), clash, Object.keys(m.out).length ? 1 : 0, revision, r.password_id);
  }
  return changed;
}
/** The copy that has something to say: all copies of one login are changed together, so one of them speaks for all. */
const speaker = (rows: LinkRow[]) => rows.find((r) => { const m = local(r), b = baseOf(r); return KEYS.some((k) => !same(k, m[k], b[k])); }) ?? rows[0]!;

async function markGone(db: DB, rows: LinkRow[]): Promise<void> {
  for (const r of rows) await run(db, "UPDATE password_links SET clash = ?, waiting = 0, problem = '' WHERE password_id = ?", pack({ keys: [], theirs: {}, gone: true } satisfies Clash), r.password_id);
}
async function removeCopy(db: DB, passwordId: string): Promise<void> {
  await run(db, 'DELETE FROM passwords WHERE id = ?', passwordId);
  await removeRecordMeta(db, 'password', passwordId);
}
async function link(db: DB, passwordId: string, integrationId: string, itemId: string, revision: string, base: Fields): Promise<void> {
  await run(db, 'INSERT INTO password_links (password_id, integration_id, item_id, revision, base) VALUES (?, ?, ?, ?, ?)', passwordId, integrationId, itemId, revision, pack(base));
}

/* ---------- telling Bitwarden ---------- */

/** Sends one item's changes. False when Bitwarden refused; the change stays in Atlas and says why. */
async function sendChange(db: DB, bw: Bw, integration: IntegrationRow, item: Item, out: Partial<Fields>): Promise<boolean> {
  let saved: Item;
  try { saved = await editItem(bw, item, out); } catch (e) {
    if (!(e instanceof Refused)) throw e;
    await run(db, 'UPDATE password_links SET waiting = 2, problem = ? WHERE integration_id = ? AND item_id = ?', e.message, integration.id, item.id);
    return false;
  }
  await tx(db, () => agree(db, integration.id, saved, out));
  return true;
}
/** After a write: what Bitwarden holds now is what both sides agree on, except where a decision is still open. */
async function agree(db: DB, integrationId: string, saved: Item, sent: Partial<Fields>): Promise<void> {
  const theirs = heard(saved, sent), skip = [...foreign(saved), ...unread(saved).filter((k) => sent[k] === undefined)];
  for (const r of await linksOf(db, integrationId, saved.id)) {
    const now = local(r), open = clashOf(r)?.keys ?? [], base = baseOf(r);
    for (const k of KEYS) if (!open.includes(k) && !skip.includes(k)) base[k] = theirs[k];
    // Somebody may have edited the record while the command ran; that change is still to be sent.
    const left = KEYS.some((k) => !open.includes(k) && !skip.includes(k) && !same(k, now[k], base[k]));
    await run(db, "UPDATE password_links SET base = ?, waiting = ?, problem = '', revision = ? WHERE password_id = ?", pack(base), left ? 1 : 0, saved.revisionDate, r.password_id);
  }
}
/** Deletes an item that was deleted in Atlas. */
async function sendDelete(db: DB, bw: Bw, integrationId: string, d: DeleteRow): Promise<boolean> {
  let done = true;
  try { await change(bw, ['delete', 'item', d.item_id]); } catch (e) { if (!(e instanceof Refused)) throw e; done = /not found/i.test(e.message); }
  await run(db, 'DELETE FROM password_deletes WHERE integration_id = ? AND item_id = ?', integrationId, d.item_id);
  return done;
}

/* ---------- a sync ---------- */

export interface Entry { name: string; client: string }
/** What a sync does, by name only. The preview is the same thing without doing it. */
export interface Report {
  here: { added: Entry[]; changed: Entry[]; removed: Entry[] };
  there: { added: Entry[]; changed: Entry[]; removed: Entry[] };
  /** Changed on both sides; somebody has to decide. */
  clashes: Entry[];
  /** Only in Atlas, and it is not clear which collection they belong in. */
  noPlace: Entry[];
  unmapped: number;
  reprompt: number;
  /** Deleted in Atlas, but changed in Bitwarden afterwards. */
  back: number;
  /** No longer in Bitwarden, or not shown any more; their copies stay. */
  kept: Entry[];
  /** Came without a password: there is none, or this account may not see it. */
  unread: Entry[];
  /** What Atlas does not copy. */
  extras: { fields: number; sshKeys: number };
  /** Said in the run, as it is. */
  warnings: string[];
}
interface Plan { report: Report; deletes: DeleteRow[]; changes: { item: Item; out: Partial<Fields> }[]; creates: { row: PasswordRow; place: Place }[] }

const moreToSend = new Set<string>();

/** Where an item is, as `kind:id`. */
const placesOf = (i: Pick<Item, 'collectionIds' | 'folderId'>) => [...(i.collectionIds ?? []).map((c) => `collection:${c}`), ...(i.folderId ? [`folder:${i.folderId}`] : [])];

async function readVault(db: DB, integrationId: string, bw: Bw) {
  // What this account archived is in a list of its own. Without that feature the same list comes twice, or an error.
  const listed = new Map([...(await list<Item>(bw, 'items')), ...(await list<Item>(bw, 'items', '--archived').catch(orElse<Item[]>([])))].filter((i) => !i.deletedDate).map((i) => [i.id, i]));
  const items = [...listed.values()].filter((i) => i.type === LOGIN), unsure = new Set<string>();
  // A login that a list leaves out is not always gone, so each is asked for before its copy is removed.
  const missing = items.length ? (await all<{ item_id: string }>(db, 'SELECT DISTINCT item_id FROM password_links WHERE integration_id = ? AND held = 0', integrationId)).map((l) => l.item_id).filter((id) => !listed.has(id)) : [];
  for (const [n, id] of missing.entries()) {
    const item = n < ASK_AT_ONCE ? await fetchItem(bw, id).catch(orElse(undefined)) : undefined;
    if (item === undefined) unsure.add(id); else if (item?.type === LOGIN) items.push(item);
  }
  const organizations = new Map((await list<{ id: string; name: string }>(bw, 'organizations').catch(orElse<{ id: string; name: string }[]>([]))).map((o) => [o.id, o.name]));
  const collections = (await list<Container>(bw, 'collections')).map((c) => { const of = organizations.get(c.organizationId ?? ''); return of ? { ...c, name: `${of} / ${c.name}` } : c; });
  return { items, unsure, sshKeys: [...listed.values()].filter((i) => i.type === SSH_KEY).map(placesOf), collections, folders: (await list<Container>(bw, 'folders')).filter((f) => f.id) };
}

export async function syncPasswords(db: DB, integration: IntegrationRow): Promise<{ fetched: number; upserted: number; note: string | null }> {
  requireOwnSecret();
  moreToSend.delete(integration.id);
  return await withVault(contextFor(integration), async (bw) => {
    const vault = await readVault(db, integration.id, bw), { report: r, ...todo } = await tx(db, () => apply(db, integration, vault));
    let refused = 0, sent = 0;
    for (const d of todo.deletes) if (!(await sendDelete(db, bw, integration.id, d))) refused++;
    for (const c of todo.changes) if (!(await sendChange(db, bw, integration, c.item, c.out))) refused++;
    for (const { row, place } of todo.creates.slice(0, SEND_AT_ONCE)) {
      if (await sendNew(db, bw, integration, row, place)) sent++; else refused++;
    }
    const later = todo.creates.length - Math.min(todo.creates.length, SEND_AT_ONCE), { added, changed, removed } = r.here;
    if (later) moreToSend.add(integration.id);
    const n = (count: number, text: string) => (count ? `${count} ${text}` : '');
    const note = [n(added.length, 'added'), n(changed.length, 'updated'), n(removed.length, 'removed'), n(sent, 'created in Bitwarden'), n(r.there.changed.length, 'changed in Bitwarden'), n(r.there.removed.length, 'deleted in Bitwarden'),
      n(refused, 'refused by Bitwarden'), n(later, 'more to create, next run'), n(r.clashes.length, r.clashes.length === 1 ? 'needs a decision' : 'need a decision'), n(r.back, 'came back, changed in Bitwarden after the delete'),
      n(r.noPlace.length, 'only in Atlas, no collection chosen'), n(r.unmapped, 'not mapped to a client'), n(r.reprompt, 'skipped (master password re-prompt)'),
      n(r.unread.length, `without a password this account can read (${someNames(r.unread)})`), n(r.extras.fields, 'with custom fields that are not copied'), n(r.extras.sshKeys, r.extras.sshKeys === 1 ? 'SSH key not copied' : 'SSH keys not copied'), ...r.warnings].filter(Boolean).join(', ');
    return { fetched: vault.items.length, upserted: added.length + changed.length, note: note || null };
  });
}

/** A few of them by name, once each, for the note of a run. Brackets would end the list too early on the page. */
function someNames(list: Entry[], most = 5): string {
  const names = [...new Set(list.map((e) => short(e.name.replace(/[()]/g, ''), 60)))];
  return names.slice(0, most).join(', ') + (names.length > most ? ` and ${names.length - most} more` : '');
}

/** What a sync would do with these settings. It is worked out for real and then taken back; nothing is sent. */
export async function previewPasswords(db: DB, integration: IntegrationRow): Promise<Report> {
  requireOwnSecret();
  return await withVault(contextFor(integration), async (bw) => {
    const vault = await readVault(db, integration.id, bw), undo = new Error('preview');
    let report: Report | null = null;
    try { await tx(db, async () => { report = (await apply(db, integration, vault)).report; throw undo; }); } catch (e) { if (e !== undo) throw e; }
    return report!;
  });
}

/** Where a copy's login was; one linked before Atlas remembered that counts with all logins of its client. */
const placesIn = (l: LinkRow) => (l.places ? l.places.split(' ') : [`client:${l.company_id}`]);
/** Links whose logins vanished together, now or in an earlier run. An access rule or a lost permission looks just like that. */
function lossOf(links: LinkRow[], there: Map<string, Item>) {
  const had = new Map<string, Set<string>>(), lost = new Map<string, Set<string>>(), count = (m: typeof had, p: string) => m.get(p)?.size ?? 0;
  for (const l of links) for (const p of [...placesIn(l), `client:${l.company_id}`]) for (const m of there.has(l.item_id) ? [had] : [had, lost]) m.set(p, (m.get(p) ?? new Set()).add(l.item_id));
  const closed = (p: string) => count(had, p) >= MANY && count(lost, p) * 2 > count(had, p);
  return { links: new Set(links.filter((l) => !there.has(l.item_id) && (l.held || placesIn(l).some(closed)))), placeOf: (l: LinkRow) => placesIn(l).find(closed) ?? placesIn(l)[0]!, size: (p: string) => `${count(lost, p)} of ${count(had, p)}` };
}

async function apply(db: DB, integration: IntegrationRow, { items, unsure, sshKeys, collections, folders }: Awaited<ReturnType<typeof readVault>>): Promise<Plan> {
  const id = integration.id, twoWay = both(integration), at = nowIso();
  const links = await all<LinkRow>(db, `${LINKS} WHERE l.integration_id = ?`, id);
  // An account that lost access answers with an empty vault, not an error. That must not wipe the copies.
  if (!items.length && links.length) throw new ConnectError(`Bitwarden returned no logins, so the ${links.length} copies in Atlas were left alone. Check what this account can see`);

  const there = new Map(items.map((i) => [i.id, i])), before = await sources(db, id), loss = lossOf(links, there);
  // A collection the account no longer sees stays in the list of places, so that somebody can take its client away.
  const shown = new Set([...collections.map((c) => `collection:${c.id}`), ...folders.map((f) => `folder:${f.id}`)]), missed = new Set([...loss.links].flatMap(placesIn));

  const clientOf = await refreshSources(db, id, [
    ...before.filter((s) => !shown.has(`${s.kind}:${s.external_id}`) && missed.has(`${s.kind}:${s.external_id}`)).map((s) => ({ kind: s.kind, id: s.external_id, name: s.name, organizationId: s.organization_id, items: 0 })),
    ...collections.map((c) => ({ kind: 'collection' as const, id: c.id!, name: c.name, organizationId: c.organizationId, items: items.filter((i) => i.collectionIds?.includes(c.id!)).length })),
    ...folders.map((f) => ({ kind: 'folder' as const, id: f.id!, name: f.name, items: items.filter((i) => i.folderId === f.id).length })),
  ]);
  const clientNames = new Map((await all<{ id: string; name: string }>(db, 'SELECT id, name FROM companies')).map((c) => [c.id, c.name]));
  const entry = (name: string, company: string): Entry => ({ name, client: clientNames.get(company) ?? '' });
  const report: Report = { here: { added: [], changed: [], removed: [] }, there: { added: [], changed: [], removed: [] }, clashes: [], noPlace: [], unmapped: 0, reprompt: 0, back: 0, kept: [], unread: [], extras: { fields: 0, sshKeys: 0 }, warnings: [] };
  const plan: Plan = { report, deletes: [], changes: [], creates: [] };

  /* deleted in Atlas */
  const dropped = new Set<string>();
  for (const d of await all<DeleteRow>(db, 'SELECT * FROM password_deletes WHERE integration_id = ?', id)) {
    const item = there.get(d.item_id);
    if (item && twoWay && item.revisionDate === d.revision) { plan.deletes.push(d); dropped.add(item.id); report.there.removed.push(entry(d.name, d.company_id)); continue; }
    if (item) report.back++;
    await run(db, 'DELETE FROM password_deletes WHERE integration_id = ? AND item_id = ?', id, d.item_id);
  }

  /* what Bitwarden has */
  const left = new Map(links.map((l) => [`${l.item_id}|${l.company_id}`, l]));
  const names = new Map<string, number>(), kept = new Set<string>(), nameKey = (s: string) => s.trim().toLowerCase();
  for (const i of items) names.set(nameKey(i.name), (names.get(nameKey(i.name)) ?? 0) + 1);
  const clientsAt = (places: string[]) => {
    const clients = new Set(places.map((p) => clientOf.get(p)).filter((c): c is string => !!c));
    if (!clients.size && integration.company_id) clients.add(integration.company_id);
    return clients;
  };
  report.extras.sshKeys = sshKeys.filter((places) => clientsAt(places).size).length;
  for (const item of items) {
    if (dropped.has(item.id)) continue;
    const places = placesOf(item), clients = clientsAt(places);
    if (!clients.size) { report.unmapped++; continue; }
    // "Master password re-prompt" asks for a check Atlas cannot make, so these stay in Bitwarden only.
    if (item.reprompt) { report.reprompt++; for (const c of clients) kept.add(`${c}|${nameKey(item.name)}`); continue; }
    const theirs = fieldsOf(item), hidden = unread(item), fresh = new Set<string>();
    if (hidden.length) for (const c of clients) report.unread.push(entry(theirs.name, c));
    if (item.fields?.length) report.extras.fields++;
    for (const client of clients) {
      if (left.delete(`${item.id}|${client}`)) continue;
      const twin = await findTwin(db, client, theirs, twoWay && names.get(nameKey(item.name)) === 1), pid = twin?.id ?? newId('pw');
      if (!twin) await run(db, "INSERT INTO passwords (id, company_id, name, secret, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?)", pid, client, theirs.name, at, item.revisionDate);
      // Two records that meet for the first time agree on nothing yet: what only one of them has goes to the other. What is
      // hidden there may well exist, so it is not replaced unasked.
      await link(db, pid, id, item.id, item.revisionDate, twin ? { ...EMPTY, name: twin.name, ...Object.fromEntries(hidden.map((k) => [k, local(twin)[k]])) } : theirs);
      if (!twin) await writeCopy(db, pid, '', theirs, item.revisionDate, 'Bitwarden');
      fresh.add(pid);
      report.here.added.push(entry(theirs.name, client));
    }
    await run(db, 'UPDATE password_links SET places = ?, held = 0 WHERE integration_id = ? AND item_id = ?', places.join(' '), id, item.id);
    const rows = (await linksOf(db, id, item.id)).filter((r) => clients.has(r.company_id)), one = speaker(rows);
    const m = merge(baseOf(one), local(one), theirs, twoWay, foreign(item), hidden);
    for (const r of rows) if (await keep(db, [r], m, theirs, item.revisionDate, item.revisionDate, 'Bitwarden') && !fresh.has(r.password_id)) report.here.changed.push(entry(m.fields.name, r.company_id));
    if (Object.keys(m.out).length) { plan.changes.push({ item, out: m.out }); report.there.changed.push(entry(m.fields.name, one.company_id)); }
    if (m.clash.length) report.clashes.push(entry(m.fields.name, one.company_id));
  }

  /* what Bitwarden no longer has */
  const mapped = new Set([...clientOf.values(), integration.company_id]), torn = new Set<string>(); let unclearYet = 0;
  // Taking the client away from the place is how somebody says that they are really gone.
  const wanted = (l: LinkRow) => (l.places ? clientsAt(placesIn(l)).size > 0 : mapped.has(l.company_id));
  for (const gone of left.values()) {
    const together = loss.links.has(gone);
    if ((together || unsure.has(gone.item_id)) && wanted(gone)) {
      report.kept.push(entry(gone.name, gone.company_id));
      if (together) { await run(db, 'UPDATE password_links SET held = 1 WHERE password_id = ?', gone.password_id); torn.add(loss.placeOf(gone)); } else unclearYet++;
      continue;
    }
    if (twoWay && !there.has(gone.item_id) && (gone.waiting || gone.clash)) { await markGone(db, [gone]); report.clashes.push(entry(gone.name, gone.company_id)); continue; }
    await removeCopy(db, gone.password_id);
    await logActivity(db, { actorName: integration.name, action: 'removed (no longer synced from Bitwarden)', title: gone.name, record: { type: 'password', id: gone.password_id }, companyId: gone.company_id });
    report.here.removed.push(entry(gone.name, gone.company_id));
  }

  for (const p of torn) {
    const name = before.find((x) => `${x.kind}:${x.external_id}` === p)?.name ?? clientNames.get(p.replace(/^client:/, '')) ?? 'A collection';
    report.warnings.push(`“${name}”: ${loss.size(p)} logins vanished at once and were most likely hidden from this account. Their copies stay. If they are really gone then take the client away from it under Clients`);
  }
  if (unclearYet) report.warnings.push(`copies kept because Bitwarden did not say whether their logins still exist: ${unclearYet}`);

  /* what only Atlas has */
  if (sendsNew(integration)) {
    const { homes, unclear } = await places(db, integration);
    for (const row of await all<PasswordRow>(db, `SELECT ${COLS} FROM passwords p JOIN companies c ON c.id = p.company_id LEFT JOIN password_links l ON l.password_id = p.id WHERE l.password_id IS NULL AND p.atlas_only = 0 AND p.archived_at IS NULL AND c.archived = 0 ORDER BY p.created_at`)) {
      if (kept.has(`${row.company_id}|${nameKey(row.name)}`)) continue;
      const place = homes.get(row.company_id);
      if (place) { plan.creates.push({ row, place }); report.there.added.push(entry(row.name, row.company_id)); } else if (unclear.has(row.company_id)) report.noPlace.push(entry(row.name, row.company_id));
    }
  }
  return plan;
}

/** An unlinked record that is this login is linked instead of duplicated. By default only when no value would be lost;
    `meet`: also when values differ, which then waits for a decision. */
async function findTwin(db: DB, companyId: string, f: Fields, meet: boolean): Promise<PasswordRow | undefined> {
  const rows = await all<PasswordRow>(db, `SELECT ${COLS} FROM passwords p LEFT JOIN password_links l ON l.password_id = p.id WHERE l.password_id IS NULL AND p.atlas_only = 0 AND p.company_id = ? AND LOWER(TRIM(p.name)) = LOWER(TRIM(?)) ORDER BY p.created_at, p.id`, companyId, f.name);
  const fits = (k: Key, mine: string) => mine === '' || same(k, mine, f[k]);
  const exact = rows.find((r) => { const m = local(r); return KEYS.every((k) => k === 'name' || (k === 'otp' && !f.otp) || fits(k, m[k])); });
  if (exact || !meet) return exact;
  const near = rows.filter((r) => fits('username', r.username) || !f.username);
  return near.length === 1 ? near[0] : undefined;
}

/** Creates a login in Bitwarden for a record of Atlas and links the two. */
async function sendNew(db: DB, bw: Bw, integration: IntegrationRow, row: PasswordRow, place: Place): Promise<boolean> {
  // The record may have been changed, linked or deleted since the plan was made.
  const now = await one<PasswordRow>(db, `SELECT ${COLS} FROM passwords p LEFT JOIN password_links l ON l.password_id = p.id WHERE p.id = ? AND l.password_id IS NULL`, row.id);
  if (!now) return true;
  const sent = local(now); let saved: Item;
  try { saved = await change<Item>(bw, ['create', 'item'], newItem(sent, place)); } catch (e) { if (e instanceof Refused) return false; throw e; }
  await tx(db, async () => {
    if (!await one(db, 'SELECT id FROM passwords WHERE id = ?', row.id)) { await run(db, 'INSERT INTO password_deletes (integration_id, item_id, revision, name, company_id) VALUES (?, ?, ?, ?, ?)', integration.id, saved.id, saved.revisionDate, row.name, row.company_id); return; }
    await link(db, row.id, integration.id, saved.id, saved.revisionDate, heard(saved, sent));
    await agree(db, integration.id, saved, sent);
  });
  return true;
}

/* ---------- places: where a password made in Atlas goes ---------- */

export interface Place { integrationId: string; kind: string; id: string; organizationId: string | null; company: string; label: string; home: boolean }

const sendsNew = (i: IntegrationRow) => both(i) && configOf(i).sendNew === true;

async function places(db: DB, integration: IntegrationRow) {
  const byClient = new Map<string, SourceRow[]>(), homes = new Map<string, Place>(), unclear = new Set<string>();
  for (const s of await sources(db, integration.id)) { const c = s.client_id ?? integration.company_id; if (c) byClient.set(c, [...(byClient.get(c) ?? []), s]); }
  const all_: Place[] = [];
  for (const [company, list] of byClient) {
    const home = list.length === 1 ? list[0] : list.find((s) => s.is_home);
    if (!home) unclear.add(company);
    for (const s of list) {
      const p: Place = { integrationId: integration.id, kind: s.kind, id: s.external_id, organizationId: s.organization_id, company, label: `${integration.name}: ${s.name}`, home: s === home };
      all_.push(p); if (p.home) homes.set(company, p);
    }
  }
  return { homes, unclear, all: all_ };
}
const connections = (db: DB) => all<IntegrationRow>(db, "SELECT * FROM integrations WHERE provider = 'bitwarden' ORDER BY name");

/** Where a new password can be created, for connections that go both ways. */
export const passwordTargets = async (db: DB): Promise<Place[]> => (await flatMapSeq((await connections(db)).filter(both), async (i) => (await places(db, i)).all)).sort((a, b) => Number(b.home) - Number(a.home));

/** For clients whose passwords go to Bitwarden by themselves: the connection they go to. */
export async function sendingClients(db: DB): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const i of (await connections(db)).filter(sendsNew)) for (const c of (await places(db, i)).homes.keys()) if (!out.has(c)) out.set(c, i.name);
  return out;
}

/* ---------- what the API says about a synced record ---------- */

export interface PasswordLink { integration: IntegrationRow; itemId: string; writable: boolean }

export async function linkOf(db: DB, passwordId: string): Promise<PasswordLink | null> {
  const l = await one<{ integration_id: string; item_id: string }>(db, 'SELECT integration_id, item_id FROM password_links WHERE password_id = ?', passwordId);
  if (!l) return null;
  const integration = (await one<IntegrationRow>(db, 'SELECT * FROM integrations WHERE id = ?', l.integration_id))!;
  return { integration, itemId: l.item_id, writable: both(integration) };
}
/** The clients that hold a copy of the same login. */
const clientsOf = async (db: DB, link: PasswordLink): Promise<string[]> => [...new Set((await linksOf(db, link.integration.id, link.itemId)).map((r) => r.company_id))];

/** `clients` is how many of them a change reaches; `clash` names the fields somebody has to decide on, `gone` says that
    Bitwarden no longer has the login; `waiting` that a change made here is not there yet, and `problem` why. */
export const linkJson = async (db: DB, passwordId: string) => (await linksJson(db, [passwordId])).get(passwordId) ?? null;
/** For many at once; those that are not synced are left out. */
export async function linksJson(db: DB, passwordIds: string[]) {
  const connected = new Map((await all<IntegrationRow>(db, 'SELECT * FROM integrations')).map((i) => [i.id, i]));
  const rows = await all<LinkRow & { clients: number }>(db, `SELECT l.*, (SELECT COUNT(DISTINCT p.company_id) FROM password_links o JOIN passwords p ON p.id = o.password_id WHERE o.integration_id = l.integration_id AND o.item_id = l.item_id) AS clients
    FROM password_links l WHERE l.password_id IN (SELECT jsonb_array_elements_text(?::jsonb))`, JSON.stringify(passwordIds));
  return new Map(rows.map((r) => {
    const i = connected.get(r.integration_id)!, clash = clashOf(r);
    return [r.password_id, { name: i.name, writable: both(i), clients: r.clients, waiting: r.waiting > 0, problem: r.problem, clash: clash?.keys ?? [], gone: !!clash?.gone }];
  }));
}
/** For the list of connections: how many changes wait, and which records need a decision. */
export async function syncState(db: DB, integrationId: string) {
  const n = async (sql: string) => (await one<{ n: number }>(db, `SELECT COUNT(DISTINCT item_id) n FROM ${sql}`, integrationId))!.n;
  return {
    waiting: await n('password_links WHERE integration_id = ? AND waiting = 1') + await n('password_deletes WHERE integration_id = ?'),
    refused: await n('password_links WHERE integration_id = ? AND waiting = 2'),
    clashes: await all<{ id: string; name: string; client: string }>(db, "SELECT id, name, client FROM (SELECT DISTINCT ON (l.item_id) p.id, p.name, c.name AS client FROM password_links l JOIN passwords p ON p.id = l.password_id JOIN companies c ON c.id = p.company_id WHERE l.integration_id = ? AND (l.clash <> '' OR l.waiting = 2) ORDER BY l.item_id, p.id) x ORDER BY name COLLATE NOCASE LIMIT 200", integrationId),
  };
}

/* ---------- a change made in Atlas ---------- */

/** A login in several collections is one login: changing or deleting it does so for every client that has it. */
export async function requireAllCopies(db: DB, user: SessionUser, link: PasswordLink): Promise<void> {
  const access = await passwordAccess(db, user);
  if (!(await clientsOf(db, link)).every((c) => access.has(c))) throw new ApiError(403, 'shared_login', 'Other clients share this login in Bitwarden, and you do not have access to all of them. Ask an administrator to change it');
}
function requireWritable(link: PasswordLink): void {
  if (!link.writable) throw new ApiError(409, 'managed_elsewhere', `“${link.integration.name}” manages this password. Change it in Bitwarden, or let the connection work both ways`);
  try { requireOwnSecret(); } catch (e) { throw new ApiError(502, 'bitwarden', (e as Error).message); }
}
/** Keeps a change in Atlas that Bitwarden has not heard of yet. */
async function saveHere(db: DB, link: PasswordLink, edit: Partial<Fields>, by: string, problem: string): Promise<void> {
  await tx(db, async () => {
    for (const r of await linksOf(db, link.integration.id, link.itemId)) {
      const now = local(r);
      await writeCopy(db, r.password_id, now.password, { ...now, ...edit }, nowIso(), by);
      await run(db, 'UPDATE password_links SET base = ?, waiting = 1, problem = ? WHERE password_id = ?', pack(baseOf(r)), problem, r.password_id);
    }
  });
}

/** Changes a synced login on both sides. A refusal changes nothing; without a connection it is kept here and sent later. */
export async function pushEdit(db: DB, passwordId: string, link: PasswordLink, edit: Partial<Fields>, by: string): Promise<void> {
  requireWritable(link);
  const { integration, itemId } = link;
  // A long sync has the vault. Waiting for it would block the person; the change is picked up right after it.
  if (vaultBusy(integration.id)) { await saveHere(db, link, edit, by, ''); soon(db, integration.id); return; }
  try {
    await withVault(contextFor(integration), async (bw) => {
      const item = await fetchItem(bw, itemId), rows = await linksOf(db, integration.id, itemId), row = rows.find((r) => r.password_id === passwordId);
      if (!row) throw ApiError.notFound('Password');
      if (!item) { await saveHere(db, link, edit, by, ''); await markGone(db, rows); return; }
      const m = merge(baseOf(row), { ...local(row), ...edit }, fieldsOf(item), true, foreign(item), unread(item));
      const saved = Object.keys(m.out).length ? await editItem(bw, item, m.out) : null;
      await tx(db, async () => {
        await keep(db, await linksOf(db, integration.id, itemId), m, fieldsOf(item), item.revisionDate, nowIso(), by);
        if (saved) await agree(db, integration.id, saved, m.out);
      });
    }, PATIENCE_MS);
  } catch (e) {
    if (e instanceof Refused) throw new ApiError(502, 'bitwarden', e.message);
    if (!(e instanceof ConnectError)) throw e;
    await saveHere(db, link, edit, by, e.message);
  }
}

/** Moves the item to Bitwarden's trash (restorable there) and removes every copy. */
export async function pushDelete(db: DB, link: PasswordLink): Promise<void> {
  requireWritable(link);
  const { integration, itemId } = link;
  const removeHere = (tellLater: boolean) => tx(db, async () => {
    const rows = await linksOf(db, integration.id, itemId);
    if (tellLater && rows[0]) await run(db, 'INSERT INTO password_deletes (integration_id, item_id, revision, name, company_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT (integration_id, item_id) DO UPDATE SET revision = excluded.revision, name = excluded.name, company_id = excluded.company_id', integration.id, itemId, rows[0].revision, rows[0].name, rows[0].company_id);
    for (const r of rows) await removeCopy(db, r.password_id);
  });
  if (vaultBusy(integration.id)) { await removeHere(true); soon(db, integration.id); return; }
  try {
    await withVault(contextFor(integration), async (bw) => {
      if (await fetchItem(bw, itemId)) await change(bw, ['delete', 'item', itemId]);
      await removeHere(false);
    }, PATIENCE_MS);
  } catch (e) {
    if (e instanceof Refused) throw new ApiError(502, 'bitwarden', e.message);
    if (!(e instanceof ConnectError)) throw e;
    await removeHere(true);
  }
}

/** Creates the login in a collection or folder that belongs to `companyId`; returns the new record's id. */
export async function pushCreate(db: DB, companyId: string, target: { integrationId: string; kind: string; id: string }, f: Fields): Promise<string | null> {
  const t = (await passwordTargets(db)).find((x) => x.integrationId === target.integrationId && x.kind === target.kind && x.id === target.id && x.company === companyId);
  if (!t) throw ApiError.badRequest('Validation failed', { target: 'This client has no such place in Bitwarden' });
  const integration = (await one<IntegrationRow>(db, 'SELECT * FROM integrations WHERE id = ?', t.integrationId))!;
  requireWritable({ integration, itemId: '', writable: true });
  // Passwords of this client go there by themselves, so it can also be made here first.
  const follows = t.home && sendsNew(integration);
  if (follows && vaultBusy(integration.id)) { moreToSend.add(integration.id); return null; }
  try {
    return await withVault(contextFor(integration), async (bw) => {
      const saved = await change<Item>(bw, ['create', 'item'], newItem(f, t)), id = newId('pw'), theirs = heard(saved, f);
      await tx(db, async () => {
        await run(db, "INSERT INTO passwords (id, company_id, name, secret, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?)", id, companyId, f.name, nowIso(), saved.revisionDate);
        await writeCopy(db, id, '', { ...theirs, url: theirs.url || f.url }, saved.revisionDate, 'Bitwarden');
        await link(db, id, integration.id, saved.id, saved.revisionDate, theirs);
      });
      return id;
    }, PATIENCE_MS);
  } catch (e) {
    if (!(e instanceof ConnectError)) throw e;
    if (follows && !(e instanceof Refused)) { moreToSend.add(integration.id); return null; }
    throw new ApiError(502, 'bitwarden', e.message);
  }
}

/* ---------- decisions ---------- */

/** Both values of every field that was changed on both sides. Secrets only when asked for. */
export async function clashJson(db: DB, passwordId: string, secrets: boolean) {
  const r = await one<LinkRow>(db, `${LINKS} WHERE l.password_id = ?`, passwordId), clash = r && clashOf(r);
  if (!r || !clash) return null;
  const mine = local(r), secret = (k: Key) => k === 'password' || k === 'otp';
  return { gone: !!clash.gone, fields: clash.keys.map((k) => ({ field: k, secret: secret(k), ...(secret(k) && !secrets ? {} : { atlas: mine[k], bitwarden: clash.theirs[k] ?? '' }) })) };
}
/** Settles it for every copy of the login. Returns false when the record itself is gone afterwards. */
export async function decide(db: DB, passwordId: string, link: PasswordLink, side: 'atlas' | 'bitwarden', by: string): Promise<boolean> {
  requireWritable(link);
  const { integration, itemId } = link, rows = await linksOf(db, integration.id, itemId), clash = rows[0] && clashOf(rows[0]);
  if (!clash) throw new ApiError(409, 'conflict', 'There is nothing to decide any more');
  if (clash.gone) {
    await tx(db, async () => { for (const r of rows) if (side === 'bitwarden') await removeCopy(db, r.password_id); else await run(db, 'DELETE FROM password_links WHERE password_id = ?', r.password_id); });
    if (side === 'atlas' && sendsNew(integration)) moreToSend.add(integration.id);
    return side === 'atlas';
  }
  await tx(db, async () => {
    for (const r of rows) {
      const base = { ...baseOf(r), ...clash.theirs }, mine = local(r);
      if (side === 'atlas' && clash.theirs.password) await rememberPassword(db, r.password_id, clash.theirs.password, 'Bitwarden');
      if (side === 'bitwarden') await writeCopy(db, r.password_id, mine.password, { ...mine, ...clash.theirs }, nowIso(), by);
      await run(db, "UPDATE password_links SET base = ?, clash = '', waiting = ? WHERE password_id = ?", pack(base), side === 'atlas' ? 1 : r.waiting, r.password_id);
    }
  });
  if (side === 'atlas') { if (vaultBusy(integration.id)) soon(db, integration.id); else await flush(db, integration.id).catch((e: Error) => { if (!(e instanceof ConnectError)) throw e; }); }
  return true;
}

/* ---------- sending what waits ---------- */

const triedAt = new Map<string, number>();

/** Sends the edits and deletes that wait, without a full sync. */
export async function flush(db: DB, integrationId: string): Promise<void> {
  triedAt.set(integrationId, Date.now());
  const integration = await one<IntegrationRow>(db, 'SELECT * FROM integrations WHERE id = ?', integrationId);
  if (!integration || !both(integration)) return;
  requireOwnSecret();
  try {
    await withVault(contextFor(integration), async (bw) => {
      for (const d of await all<DeleteRow>(db, 'SELECT * FROM password_deletes WHERE integration_id = ?', integrationId)) {
        const item = await fetchItem(bw, d.item_id);
        if (item && item.revisionDate === d.revision) await sendDelete(db, bw, integrationId, d);
        else await run(db, 'DELETE FROM password_deletes WHERE integration_id = ? AND item_id = ?', integrationId, d.item_id);
      }
      for (const { item_id } of await all<{ item_id: string }>(db, 'SELECT DISTINCT item_id FROM password_links WHERE integration_id = ? AND waiting = 1', integrationId)) {
        const item = await fetchItem(bw, item_id), rows = await linksOf(db, integrationId, item_id);
        if (!rows.length) continue;
        if (!item) { await markGone(db, rows); continue; }
        const mine = speaker(rows), theirs = fieldsOf(item), m = merge(baseOf(mine), local(mine), theirs, true, foreign(item), unread(item));
        await tx(db, () => keep(db, rows, m, theirs, item.revisionDate, item.revisionDate, 'Bitwarden'));
        if (Object.keys(m.out).length) await sendChange(db, bw, integration, item, m.out);
      }
    });
  } catch (e) {
    if (e instanceof ConnectError) await run(db, 'UPDATE password_links SET problem = ? WHERE integration_id = ? AND waiting = 1', e.message, integrationId);
    throw e;
  }
}
/** The same on request, for one record, also when Bitwarden refused it before. */
export async function sendWaiting(db: DB, passwordId: string, link: PasswordLink): Promise<void> {
  requireWritable(link);
  await run(db, 'UPDATE password_links SET waiting = 1 WHERE integration_id = ? AND item_id = (SELECT item_id FROM password_links WHERE password_id = ?) AND waiting = 2', link.integration.id, passwordId);
  await flush(db, link.integration.id).catch((e: Error) => { if (!(e instanceof ConnectError)) throw e; });
}
/** Right after whatever has the vault now. The scheduler tries again when it does not work out. */
function soon(db: DB, integrationId: string): void { void flush(db, integrationId).catch(() => {}); }

/** For the scheduler: sends what waits every few minutes, whatever the schedule of the connection. */
export async function retryWaiting(db: DB, now = Date.now()): Promise<number> {
  let n = 0;
  for (const i of (await connections(db)).filter(both)) {
    if (now - (triedAt.get(i.id) ?? 0) < RETRY_MS || vaultBusy(i.id) || !(await syncState(db, i.id)).waiting) continue;
    n++;
    await flush(db, i.id).catch(() => {});
  }
  return n;
}
/** Whether a run was cut short, or something new came up, so the next one should not wait for its time. */
export const wantsRun = (integrationId: string): boolean => moreToSend.has(integrationId);
