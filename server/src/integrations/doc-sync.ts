/* Keeps documentation in step with a provider that has one (NinjaOne): its articles with the knowledge base, its
   documents with assets.

   config.docs says which way. `in`: the provider is right and Atlas holds read-only copies. `out`: Atlas is right.
   `both`: a change goes to the side that does not have it yet, and what was changed on both waits for a person. With
   config.docsNew, what exists only in Atlas is created there too; until somebody agreed to that, it stays here.

   Nothing is ever deleted: what goes away on one side is archived on the other. An edit in Atlas is sent within a
   minute, everything else follows with the next run of the connection. */
import { all, nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError } from '../http.js';
import { isImage, readFile, sniff, type FileRow } from '../lib/files.js';
import { mapSeq } from '../lib/seq.js';
import { logActivity } from '../records.js';
import { leaveClient } from '../slices/moving.js';
import { baseOf, clashOf, docsMode, dropLink, kindMode, linkOf, linksOf, restLink, templatesLeftOut, wantsSecrets, type DocKind, type DocLink, type DocRecord } from './doc-links.js';
import { alike, decide, hash, HELD, isSecret, type Base, type Decision, type Mode, type Values } from './doc-merge.js';
import { archiveDoc, createDoc, DocLayouts, hasMore, looseDocs, readDoc, writeDoc, type LocalDoc, type Template, type TemplateField } from './doc-records.js';
import { configOf, type IntegrationRow } from './runner.js';
import { sources } from './sources.js';
import { ConnectError } from './types.js';

/** A document as the provider has it. A value it did not tell (a list without the texts) is missing from `values`. */
export interface Remote { kind: DocKind; id: string; source: string; template?: string; name: string; revision: string; archived: boolean; values: Values }
/** `values` by "node:12", "organization:3", "location:4". What has no values at all may be missing. */
export interface FieldReport { /** All there are, chosen or not. */ known: { name: string; label: string; scopes: string[]; script: boolean }[]; fields: Record<'node' | 'organization' | 'location', TemplateField[]>; values: Map<string, Values>; organizations: { id: string; name: string }[]; locations: { id: string; name: string; source: string }[]; /** The organization each device is in now. */ devices: Map<string, string> }
export interface Provider {
  name: string;
  read(sources: string[], global: boolean): Promise<{ found: Remote[]; templates: Template[]; files: number; /** Documents of templates that are not chosen. */ left: Set<string> }>;
  /** `source` is where it was last seen; the answer has the one it is in now. */
  one(kind: DocKind, id: string, source: string): Promise<Remote | null>;
  /** Names of values that cannot be written there. */
  fixed(r: Pick<Remote, 'kind' | 'template'>): ReadonlySet<string>;
  /** Names of the values that are synced at all; null when that is every one. */
  part(r: Pick<Remote, 'kind' | 'template'>): ReadonlySet<string> | null;
  change(r: Remote, values: Values): Promise<Remote>;
  create(kind: DocKind, source: string, template: string | undefined, values: Values): Promise<Remote>;
  archive(kind: DocKind, id: string, on: boolean): Promise<void>;
  /** Why passwords did not come along, or nothing. */
  trouble(): string;
  /** The custom fields of these names, with the values of every device, organization and location. */
  fields(names: string[]): Promise<FieldReport>;
  /** Fresh addresses of the pictures in it. */
  pictures(r: Remote): Promise<Map<string, string>>;
}

/** Documents created there in one run; the rest follows in the next. */
const CREATE_AT_ONCE = 100;
/** Lets others have their turn during a long run: everything here shares one thread with the page. */
function breather() {
  let since = performance.now();
  return async () => { if (performance.now() - since > 20) { await new Promise((next) => setImmediate(next)); since = performance.now(); } };
}
const MAX_PICTURE = 10 * 1024 * 1024;
const GLOBAL = 'global';
const recordType = (kind: DocKind): DocRecord => (kind === 'article' ? 'article' : 'asset');
/** The provider understood and said no: that is about this one document. */
export const refusal = (e: unknown): e is ConnectError => e instanceof ConnectError && [400, 403, 404, 409, 413, 422].includes(e.status ?? 0);

/* ---------- links ---------- */

export async function saveLink(db: DB, l: DocLink): Promise<void> {
  await run(db, `INSERT INTO doc_links (integration_id, kind, external_id, source_id, company_id, record_type, record_id, name, revision, base, clash, problem, pictures, resting, checked_at, template_id, guest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (integration_id, kind, external_id) DO UPDATE SET source_id = excluded.source_id, company_id = excluded.company_id, resting = excluded.resting, name = excluded.name, revision = excluded.revision, base = excluded.base, clash = excluded.clash, problem = excluded.problem, pictures = excluded.pictures, checked_at = excluded.checked_at, template_id = excluded.template_id, guest = excluded.guest`,
    l.integration_id, l.kind, l.external_id, l.source_id, l.company_id, l.record_type, l.record_id, l.name, l.revision, l.base, l.clash, l.problem, l.pictures, l.resting, l.checked_at, l.template_id, l.guest);
}
export const newLink = (i: IntegrationRow, r: Remote, recordId: string, company: string | null): DocLink => ({ integration_id: i.id, kind: r.kind, external_id: r.id, source_id: r.source, company_id: company, record_type: recordType(r.kind), record_id: recordId, name: r.name, revision: r.revision, base: '{}', clash: '', problem: '', pictures: '{}', resting: 0, checked_at: nowIso(), template_id: r.kind === 'document' ? r.template ?? '' : '', guest: 0 });
const wasArchived = (l: DocLink) => baseOf(l).archived?.[0] === '1';
async function markArchived(db: DB, l: DocLink, on: boolean): Promise<void> {
  const base = baseOf(l); base.archived = on ? ['1', '1'] : ['0', '0'];
  l.base = JSON.stringify(base); l.checked_at = nowIso(); await saveLink(db, l);
}

/** The client an organization of the provider belongs to: null for the knowledge base of everybody, undefined for none. */
export async function clientsBySource(db: DB, row: IntegrationRow): Promise<(source: string) => string | null | undefined> {
  const orgs = new Map((await sources(db, row.id)).filter((s) => s.kind === 'organization').map((s) => [s.external_id, s.client_id ?? row.company_id]));
  return (source) => (source === GLOBAL ? (row.company_id ? undefined : null) : orgs.get(source) ?? undefined);
}
/** The organization was given to another client, and the record here is still with the old one. Until a run moved it,
    nothing may go either way: it would end up with the wrong client. */
const strayed = async (db: DB, row: IntegrationRow, r: Remote, mine: LocalDoc) => (await clientsBySource(db, row))(r.source) !== mine.company;
const STRAYED = (name: string) => `It belongs to another client in ${name} now. The next sync moves it`;

/* ---------- pictures ---------- */

const IMG = /<img\b[^>]*?\bsrc="([^"]*)"/gi;
const FILE = /^\/api\/files\/(file_[\w-]+)/;
const SIGNED = /^https:\/\/[^?]+\?.*(signature|x-amz-|sig=|expires|token)/i;
const pictureSources = (html: string) => [...html.matchAll(IMG)].map((m) => m[1]!);
const lossy = (l: DocLink) => (JSON.parse(l.pictures) as Record<string, string>).lost === '1';

/** Pictures behind addresses that expire come along; others stay where they are. */
async function withPictures(p: Provider, r: Remote, html: string): Promise<string> {
  const need = pictureSources(html).filter((s) => /^cid:/i.test(s) || SIGNED.test(s.replace(/&amp;/g, '&')));
  if (!need.length) return html;
  const fresh = await p.pictures(r);
  let out = html;
  for (const src of new Set(need)) {
    const url = fresh.get(src.replace(/&amp;/g, '&').split('?')[0]!) ?? fresh.get(src.replace(/^cid:/i, ''));
    const bytes = url ? await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) }).then(async (a) => (a.ok && Number(a.headers.get('content-length') ?? 0) <= MAX_PICTURE ? Buffer.from(await a.arrayBuffer()) : null), () => null) : null;
    if (bytes && bytes.length <= MAX_PICTURE && isImage(sniff(bytes))) out = out.replaceAll(`src="${src}"`, `src="data:${sniff(bytes)};base64,${bytes.toString('base64')}"`);
  }
  return out;
}
/** Files here -> the addresses the same pictures have there. */
function pictureMap(db: DB, theirs: string, stored: string): string {
  const a = pictureSources(theirs), b = pictureSources(stored), map: Record<string, string> = {};
  if (a.length === b.length) b.forEach((s, i) => { const id = FILE.exec(s)?.[1]; if (id && !a[i]!.startsWith('data:')) map[id] = a[i]!; });
  return JSON.stringify(map);
}
/** The text as the provider can show it: its own pictures by their address there, new ones inside the text. */
async function forThem(db: DB, l: Pick<DocLink, 'pictures' | 'record_type' | 'record_id'>, html: string): Promise<string> {
  const known = JSON.parse(l.pictures) as Record<string, string>;
  // First the files, then the text: a replacement cannot wait for the database.
  const inside = new Map<string, string>();
  for (const [, src] of html.matchAll(IMG)) {
    const id = FILE.exec(src!)?.[1]; if (!id || known[id] || inside.has(id)) continue;
    const f = await one<FileRow>(db, 'SELECT * FROM files WHERE id = ? AND record_type = ? AND record_id = ?', id, l.record_type, l.record_id);
    try { if (f) inside.set(id, `data:${f.type};base64,${(await readFile(db, id)).toString('base64')}`); } catch { /* the file is gone: the text stays as it is */ }
  }
  return html.replace(IMG, (tag, src: string) => { const id = FILE.exec(src)?.[1], to = id && (known[id] ?? inside.get(id)); return to ? tag.replace(src, () => to) : tag; });
}
const outgoing = async (db: DB, l: Pick<DocLink, 'pictures' | 'record_type' | 'record_id'>, v: Values): Promise<Values> => Object.fromEntries(await mapSeq(Object.entries(v), async ([k, x]) => [k, x.includes('/api/files/') ? await forThem(db, l, x) : x] as const));

/* ---------- one document ---------- */

export interface Work { db: DB; row: IntegrationRow; mode: Mode; p: Provider; layouts: DocLayouts }
/** What is compared. An asset for custom fields, or a machine with a document on it, has a name of its own. */
const compared = (l: DocLink, mine: LocalDoc): [string, string][] => Object.entries(mine.values).filter(([k]) => (l.kind !== 'fields' && !l.guest) || k !== 'name');
/** What both sides agreed on. What was typed for one client and not sent yet does not go to the next one by itself. */
function agreed(l: DocLink, mine: LocalDoc): Base {
  const base = baseOf(l);
  if (l.company_id !== mine.company) for (const [k, v] of compared(l, mine)) if (base[k] ? base[k][0] !== hash(v) : v !== '') base[k] = [HELD, HELD];
  return base;
}
export function judge(w: Work, l: DocLink, r: Remote, mine: LocalDoc): Decision {
  const part = w.p.part(r), values = Object.fromEntries(compared(l, mine).filter(([k]) => !part || part.has(k)));
  const d = decide(w.mode, agreed(l, mine), values, r.values, w.p.fixed(r));
  // Their text lost pictures on the way there. It must not come back over the one that has them.
  if (w.mode === 'both' && lossy(l) && d.take.includes('html')) { d.take = d.take.filter((k) => k !== 'html'); d.clash.push('html'); }
  // A decision that is open stays open while nobody can see the other version.
  d.clash.push(...clashOf(l).filter((k) => d.unread.includes(k)));
  return d;
}

/** Brings both versions of a linked document together. `keep` is a person's decision about what both sides changed;
    `may` hears what that is about, and throws when it is not for this person. */
export async function settle(w: Work, l: DocLink, r: Remote, keep?: 'atlas' | 'theirs', may?: (clash: string[]) => void | Promise<void>): Promise<{ took: boolean; sent: boolean; clash: boolean; refused: string }> {
  const { db, p, layouts } = w, done = { took: false, sent: false, clash: false, refused: '' };
  const start = await readDoc(db, layouts, l); if (!start) return done;
  let first = judge(w, l, r, start);
  if (first.unread.length) { r = (await p.one(r.kind, r.id, r.source)) ?? r; first = judge(w, l, r, start); }
  if (keep) await may?.(first.clash);
  const incoming: Values = {};
  for (const k of [...first.take, ...(keep === 'theirs' ? first.clash : [])]) if (r.values[k] !== undefined) incoming[k] = r.values[k]!.includes('<img') ? await withPictures(p, r, r.values[k]!) : r.values[k]!;

  const kept = JSON.stringify({ ...l, checked_at: '' });
  // Somebody may have typed while the pictures came in, so what happens is decided again, on what is there now.
  let toSend: Values = {}, sentFrom: Values = {};
  await tx(db, async () => {
    const mine = await readDoc(db, layouts, l); if (!mine) return;
    const d = judge(w, l, r, mine), base = agreed(l, mine);
    if (keep) { await may?.(d.clash); const seen = (k: string) => (keep === 'atlas' ? r.values[k] : incoming[k]) !== undefined; (keep === 'atlas' ? d.send : d.take).push(...d.clash.filter(seen)); d.clash = d.clash.filter((k) => !seen(k)); }
    const take = Object.fromEntries(d.take.filter((k) => incoming[k] !== undefined).map((k) => [k, incoming[k]!]));
    l.problem = d.unread.length && w.mode !== 'in' ? `What was changed here could not be compared with ${p.name}, so it was not sent` : '';
    const agree = [...d.agree];
    if (Object.keys(take).length) {
      const bad = await writeDoc(db, layouts, l, take, w.row.name);
      if (bad.size) l.problem = unfit(bad);
      // What did not fit is not agreed on: it comes again, until the field can take it.
      const took = Object.keys(take).filter((k) => !bad.has(k)); agree.push(...took); done.took = took.length > 0;
      if (done.took) await logActivity(db, { actorName: w.row.name, action: 'updated', title: take.name || mine.name, record: { type: l.record_type, id: l.record_id }, companyId: mine.company });
    }
    const now = (await readDoc(db, layouts, l))!;
    for (const k of agree) base[k] = [hash(now.values[k]!), hash(r.values[k]!)];
    if (take.html !== undefined) l.pictures = pictureMap(db, r.values.html!, now.values.html!);
    base.archived ??= ['0', '0'];
    for (const k of d.send) sentFrom[k] = now.values[k]!;
    toSend = await outgoing(db, l, sentFrom);
    done.clash = d.clash.length > 0;
    Object.assign(l, { base: JSON.stringify(base), clash: d.clash.length ? JSON.stringify(d.clash) : '', name: now.name, source_id: r.source, company_id: now.company, resting: 0, revision: r.revision });
    if (JSON.stringify({ ...l, checked_at: '' }) === kept) return;
    l.checked_at = nowIso(); await saveLink(db, l);
  });
  if (!Object.keys(toSend).length) return done;
  try {
    const saved = await p.change(r, toSend);
    await agree(w, l, sentFrom, saved, toSend.html); done.sent = true;
  } catch (e) {
    if (!refusal(e)) throw e;
    done.refused = e.message; l.problem = e.message; await saveLink(db, l);
  }
  return done;
}
const unfit = (bad: Map<string, string>) => `The value of ${[...bad.values()].map((b) => `“${b}”`).join(', ')} does not fit the type this field has in Atlas`;
/** After a write: what was sent, and what the provider made of it, is what both sides agree on. */
async function agree(w: Work, l: DocLink, sent: Values, saved: Remote, html?: string, isNew = false): Promise<void> {
  const base = baseOf(l); base.archived ??= ['0', '0'];
  // A password a new document could not take is not agreed on. It is sent once it can be.
  for (const [k, v] of Object.entries(sent)) if (!(isNew && isSecret(k) && saved.values[k] === undefined)) base[k] = [hash(v), hash(saved.values[k] ?? v)];
  if (html !== undefined && saved.values.html !== undefined) {
    const lost = pictureSources(saved.values.html).length < pictureSources(html).length;
    l.pictures = JSON.stringify({ ...(JSON.parse(l.pictures) as object), lost: lost ? '1' : '' });
    if (lost) l.problem = `${w.p.name} did not keep the pictures of this text`;
  }
  l.base = JSON.stringify(base); l.revision = saved.revision; await saveLink(w.db, l);
}

/* ---------- a whole run ---------- */

export interface Entry { name: string; client: string }
export interface DocReport {
  here: { added: Entry[]; changed: Entry[]; archived: Entry[] };
  there: { added: Entry[]; changed: Entry[]; archived: Entry[] };
  clashes: Entry[];
  /** Only in Atlas, and their client has several organizations. */
  noPlace: Entry[];
  /** Uploaded files in the provider's knowledge base, which are not articles. */
  files: number;
  /** Of a template that is not chosen any more: they stay as ordinary records. */
  rested: Entry[];
  /** Deleted in Atlas; a one-way copy does not come back. */
  skipped: number;
}
type Todo =
  | { do: 'import'; r: Remote; client: string | null } | { do: 'meet'; r: Remote; id: string; guest: boolean } | { do: 'fold'; l: DocLink; r: Remote; id: string; client: string | null }
  | { do: 'settle'; l: DocLink; r: Remote; client: string | null }
  | { do: 'hide' | 'show' | 'archive' | 'restore' | 'both-archived' | 'forget'; l: DocLink; r?: Remote; client?: string | null; name: string }
  | { do: 'rest'; l: DocLink } | { do: 'create'; doc: LocalDoc; source: string };

async function plan(w: Work, { found, files, left }: Awaited<ReturnType<Provider['read']>>): Promise<{ todo: Todo[]; report: DocReport }> {
  const { db, row, mode, layouts } = w, id = row.id, todo: Todo[] = [];
  const report: DocReport = { here: { added: [], changed: [], archived: [] }, there: { added: [], changed: [], archived: [] }, clashes: [], noPlace: [], files, rested: [], skipped: 0 };
  const clientOf = await clientsBySource(db, row);
  const names = new Map((await all<{ id: string; name: string }>(db, 'SELECT id, name FROM companies')).map((c) => [c.id, c.name]));
  const entry = (name: string, client: string | null): Entry => ({ name, client: client ? names.get(client) ?? '' : 'Knowledge Base' });
  const links = new Map((await all<DocLink>(db, "SELECT * FROM doc_links WHERE integration_id = ? AND kind <> 'fields'", id)).map((l) => [`${l.kind}:${l.external_id}`, l]));
  for (const d of left) {
    const l = links.get(`document:${d}`); if (!l) continue;
    links.delete(`document:${d}`);
    if (!l.resting) { todo.push({ do: 'rest', l }); report.rested.push(entry(l.name, l.company_id)); }
  }
  const documents = [...links.values()].filter((l) => l.kind === 'document' && !l.resting && !wasArchived(l) && clientOf(l.source_id) !== undefined).length;
  // Somebody who lost access sees an empty list, not an error. That must not empty Atlas.
  if (documents >= 3 && !found.some((r) => r.kind === 'document')) throw new ConnectError(`${w.p.name} returned no documents, so the ${documents} in Atlas were left alone. Check what this API app can see`);

  const not = templatesLeftOut(configOf(row)), loose = (await looseDocs(db, layouts)).filter((d) => !not.has(d.templateId ?? '')), nameKey = (type: string, client: string | null, template: string | undefined, name: string) => [type, client, template ?? '', name.trim().toLowerCase()].join('|');
  const mineByName = new Map<string, LocalDoc[]>(), theirsByName = new Map<string, number>();
  for (const d of loose) { const k = nameKey(d.type, d.company, d.templateId, d.name); mineByName.set(k, [...(mineByName.get(k) ?? []), d]); }
  const remoteKey = (r: Remote, client: string | null) => nameKey(recordType(r.kind), client, r.template, r.name);
  for (const r of found) { const c = clientOf(r.source); if (c !== undefined) theirsByName.set(remoteKey(r, c), (theirsByName.get(remoteKey(r, c)) ?? 0) + 1); }
  const met = new Set<string>(), machine = await machines(db, id);
  /** The machine a document describes, when its template goes onto machines and the name says which one it is. */
  const deviceFor = (r: Remote, client: string | null) => (r.kind === 'document' && layouts.of(r.template!)?.device && theirsByName.get(remoteKey(r, client)) === 1 ? machine(client, r.name) : undefined);

  for (const r of found) {
    const client = clientOf(r.source); if (client === undefined) continue;
    const l = links.get(`${r.kind}:${r.id}`); links.delete(`${r.kind}:${r.id}`);
    if (l) {
      const mine = await readDoc(db, layouts, l);
      // On a machine the document is a guest: it neither archives it, nor brings it back, nor takes it to another client.
      if (l.guest && mine?.archived) continue;
      if (l.guest && (!mine || mine.company !== client)) { todo.push({ do: 'forget', l, name: r.name }); if (mode !== 'out') { todo.push({ do: 'import', r, client }); report.here.added.push(entry(r.name, client)); } continue; }
      if (!mine) {
        if (mode === 'in') { report.skipped++; continue; }
        if (mode === 'out' || r.revision === l.revision) { todo.push({ do: 'archive', l, r, name: r.name }); report.there.archived.push(entry(r.name, client)); continue; }
        todo.push({ do: 'forget', l, name: r.name }, { do: 'import', r, client }); report.here.added.push(entry(r.name, client)); continue;
      }
      if (mine.archived && !(wasArchived(l) && mode !== 'out') && mode !== 'in') { todo.push({ do: 'archive', l, r, name: mine.name }); report.there.archived.push(entry(mine.name, client)); continue; }
      if (mine.archived) { todo.push({ do: 'show', l, r, client, name: mine.name }); report.here.added.push(entry(mine.name, client)); continue; }
      const d = judge(w, l, r, mine), home = l.guest || mine.company !== client || d.send.length || d.clash.length ? undefined : deviceFor(r, client);
      if (home && !await hasMore(db, layouts, l)) { machine.take(home); todo.push({ do: 'fold', l, r, id: home, client }); report.here.changed.push(entry(mine.name, client)); continue; }
      if (d.take.length || mine.company !== client) report.here.changed.push(entry(mine.name, client));
      if (d.send.length) report.there.changed.push(entry(mine.name, client));
      if (d.clash.length) report.clashes.push(entry(mine.name, client));
      todo.push({ do: 'settle', l, r, client });
      continue;
    }
    const home = deviceFor(r, client);
    if (home) {
      machine.take(home); await layouts.onto(r.template!, (await one<{ l: string }>(db, 'SELECT layout_id AS l FROM assets WHERE id = ?', home))!.l);
      if (mode === 'out') continue; // Atlas is right, and says nothing about this document yet
      todo.push({ do: 'meet', r, id: home, guest: true }); report.here.changed.push(entry(r.name, client)); continue;
    }
    const twins = mineByName.get(remoteKey(r, client)) ?? [], twin = twins.length === 1 && theirsByName.get(remoteKey(r, client)) === 1 ? twins[0]! : undefined;
    if (twin) {
      const d = judge(w, newLink(row, r, twin.id, twin.company), r, twin);
      // A one-way copy may not swallow what somebody wrote here: it joins only a record that says the same or nothing.
      if (mode !== 'in' || Object.entries(twin.values).every(([k, v]) => v === '' || r.values[k] === undefined || alike(v, r.values[k]!))) { met.add(twin.id); todo.push({ do: 'meet', r, id: twin.id, guest: r.kind === 'document' && !layouts.of(r.template!)?.own }); if (d.clash.length) report.clashes.push(entry(r.name, client)); else if (d.send.length) report.there.changed.push(entry(r.name, client)); continue; }
    }
    if (mode !== 'out') { todo.push({ do: 'import', r, client }); report.here.added.push(entry(r.name, client)); }
  }

  /* what the provider no longer lists */
  for (const l of links.values()) {
    if (l.resting) continue; // gone while nobody compared it: an ordinary record by now
    const mine = await readDoc(db, layouts, l), client = clientOf(l.source_id);
    if (!mine || client === undefined || l.guest) { todo.push({ do: 'forget', l, name: l.name }); continue; }
    if (mine.archived) { if (!wasArchived(l)) todo.push({ do: 'both-archived', l, name: mine.name }); continue; }
    if (mode === 'out' || (mode === 'both' && wasArchived(l))) { todo.push({ do: 'restore', l, name: mine.name }); report.there.changed.push(entry(mine.name, client)); continue; }
    todo.push({ do: 'hide', l, name: mine.name }); report.here.archived.push(entry(mine.name, client));
  }

  /* what only Atlas has */
  if (mode !== 'in') {
    const places = new Map<string, string[]>(); for (const o of await wanted(db, row)) { const c = clientOf(o); if (c) places.set(c, [...(places.get(c) ?? []), o]); }
    for (const doc of loose) {
      if (met.has(doc.id)) continue;
      const at = doc.company ? places.get(doc.company) ?? [] : row.company_id || doc.type !== 'article' ? [] : [GLOBAL];
      if (at.length > 1) report.noPlace.push(entry(doc.name, doc.company));
      if (at.length !== 1) continue;
      report.there.added.push(entry(doc.name, doc.company));
      if (configOf(row).docsNew === true) todo.push({ do: 'create', doc, source: at[0]! });
    }
  }
  return { todo, report };
}

/** Machines of a client by name: what another sync looks after, and has no document yet. Two with one name are no answer,
    unless this connection knows only one of them, or only one runs the agent: the same server is also listed as a guest or a host. */
async function machines(db: DB, integrationId: string) {
  const byName = new Map<string, { id: string; own: boolean; outside: boolean }[]>(), key = (client: string | null, name: string) => `${client}|${name.trim().toLowerCase()}`;
  for (const r of await all<{ id: string; name: string; company_id: string | null; own: number; type: string | null }>(db, `SELECT a.id, a.name, a.company_id, MAX(CASE WHEN k.integration_id = ? THEN 1 ELSE 0 END) AS own, (SELECT f.value FROM asset_fields f WHERE f.asset_id = a.id AND f.label = 'Device type') AS type FROM assets a JOIN asset_links k ON k.asset_id = a.id JOIN asset_layouts y ON y.id = a.layout_id WHERE a.archived_at IS NULL AND y.category IN ('Devices', 'Network')
    AND NOT EXISTS (SELECT 1 FROM doc_links l WHERE l.record_type = 'asset' AND l.record_id = a.id AND l.kind = 'document') GROUP BY a.id`, integrationId)) { const k = key(r.company_id, r.name); byName.set(k, [...(byName.get(k) ?? []), { id: r.id, own: r.own === 1, outside: /virtual machine$|\bhost$/i.test(r.type ?? '') }]); }
  const gone = new Set<string>();
  const find = (client: string | null, name: string) => { const hits = (byName.get(key(client, name)) ?? []).filter((h) => !gone.has(h.id)), own = hits.filter((h) => h.own), agent = own.filter((h) => !h.outside); return [hits, own, agent].find((l) => l.length === 1)?.[0]!.id; };
  return Object.assign(find, { take: (id: string) => void gone.add(id) });
}

const veiled = (layouts: DocLayouts, r: Remote): Remote => { const h = r.kind === 'document' ? layouts.hidden(r.template ?? '') : null; return h?.size ? { ...r, values: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [h.has(k) ? `p:${k.slice(2)}` : k, v])) } : r; };
/** The same provider, with passwords marked that it keeps as ordinary text: "p:…" for us, "f:…" for them. */
function veil(p: Provider, layouts: DocLayouts): Provider {
  const marked = (keys: Iterable<string>, template?: string) => { const h = layouts.hidden(template ?? ''); return [...keys].map((k) => (h.has(k) ? `p:${k.slice(2)}` : k)); };
  const shown = (r: Remote) => veiled(layouts, r);
  const plain = (v: Values): Values => Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/^p:/, 'f:'), x]));
  return { ...p,
    async one(kind, id, source) { const r = await p.one(kind, id, source); return r && shown(r); },
    fixed: (r) => new Set(marked(p.fixed(r), r.template)), part: (r) => { const list = p.part(r); return list && new Set(marked(list, r.template)); },
    change: async (r, values) => shown(await p.change({ ...r, values: plain(r.values) }, plain(values))),
    create: async (kind, source, template, values) => shown(await p.create(kind, source, template, plain(values))),
  };
}
/** Gives every template that is used its place, and reads the documents accordingly. */
async function arrange(db: DB, row: IntegrationRow, p: Provider, mode: Mode, got: Awaited<ReturnType<Provider['read']>>): Promise<Work> {
  const layouts = await DocLayouts.open(db, row.id, wantsSecrets(row)), used = new Set(got.found.map((f) => f.template)); let shared = false;
  // A device sync found the record of a document: from now on it is a machine.
  await run(db, "UPDATE doc_links SET guest = 1 WHERE integration_id = ? AND kind = 'document' AND guest = 0 AND record_id IN (SELECT asset_id FROM asset_links WHERE asset_id IS NOT NULL)", row.id);
  for (const t of got.templates) if (layouts.of(t.id) || (mode !== 'out' && used.has(t.id))) shared = await layouts.ensure(t) || shared;
  // Records others made stand next to the documents now. Whether those are sent too is asked anew.
  if (shared) await run(db, "UPDATE integrations SET config = (config::json::jsonb - 'docsNew')::text WHERE id = ?", row.id);
  got.found = got.found.map((r) => veiled(layouts, r));
  return { db, row: await one<IntegrationRow>(db, 'SELECT * FROM integrations WHERE id = ?', row.id) ?? row, mode, p: veil(p, layouts), layouts };
}

/** Everything there. An article whose text the list left out is asked for when it is new, or was changed on either side. */
async function readAll(db: DB, row: IntegrationRow, p: Provider) {
  const got = await p.read(await wanted(db, row), !row.company_id), known = new Map((await all<DocLink & { html: string | null }>(db, "SELECT l.*, a.html FROM doc_links l LEFT JOIN articles a ON a.id = l.record_id WHERE l.integration_id = ? AND l.kind = 'article'", row.id)).map((l) => [l.external_id, l]));
  const same = (r: Remote) => { const l = known.get(r.id); return !!l && !!r.revision && l.revision === r.revision && !l.clash && (l.html === null || baseOf(l).html?.[0] === hash(l.html)); };
  for (const [i, r] of got.found.entries()) if (r.kind === 'article' && r.values.html === undefined && !same(r)) got.found[i] = (await p.one(r.kind, r.id, r.source)) ?? r;
  return got;
}
/** The organizations whose documentation is read. */
export const wanted = async (db: DB, row: IntegrationRow) => (await sources(db, row.id)).filter((s) => s.kind === 'organization' && (s.client_id || row.company_id)).map((s) => s.external_id);

export async function syncDocs(db: DB, row: IntegrationRow, p: Provider): Promise<{ fetched: number; upserted: number; note: string | null }> {
  const mode = docsMode(row); if (!mode) return { fetched: 0, upserted: 0, note: null };
  const got = await readAll(db, row, p), w = await tx(db, () => arrange(db, row, p, mode, got)); row = w.row; p = w.p;
  const { todo, report } = await plan(w, got), breathe = breather(), n = { added: 0, updated: 0, archived: 0, made: 0, sent: 0, away: 0, refused: 0 };
  let why = '';
  const refuse = (message: string) => { n.refused++; why ||= message; };
  const added = new Map<string | null, number>(), later: Todo[] = [];

  // First what changes in Atlas. If the API app may not write, that much is done.
  const creates = todo.filter((t): t is Extract<Todo, { do: 'create' }> => t.do === 'create');
  const order = [...todo.filter((t) => t.do === 'forget'), ...todo.filter((t) => t.do === 'import'), ...todo.filter((t) => !['forget', 'import', 'create'].includes(t.do))];
  for (const t of order) {
    await breathe();
    if (t.do === 'rest') await restLink(db, t.l);
    else if (t.do === 'forget') await dropLink(db, t.l);
    else if (t.do === 'import') { await bring(w, t.r, t.client); n.added++; added.set(t.client, (added.get(t.client) ?? 0) + 1); }
    else if (t.do === 'hide') {
      if (t.l.kind === 'article') { const still = await p.one('article', t.l.external_id, t.l.source_id); if (still && !still.archived) continue; }
      await tx(db, async () => { await archiveDoc(db, t.l.record_type, t.l.record_id, true); await markArchived(db, t.l, true); await note(db, row, 'archived (no longer in NinjaOne)', t.l); }); n.archived++;
    } else if (t.do === 'both-archived') await markArchived(db, t.l, true);
    else later.push(t);
  }
  for (const [client, count] of added) await logActivity(db, { actorName: row.name, action: `imported ${count} ${count === 1 ? 'document' : 'documents'} from`, title: p.name, companyId: client });
  for (const t of later) {
    await breathe();
    if (t.do === 'show') { await tx(db, async () => { await archiveDoc(db, t.l.record_type, t.l.record_id, false); await markArchived(db, t.l, false); }); n.updated++; }
    if (t.do === 'archive' || t.do === 'restore') {
      try {
        await p.archive(t.l.kind, t.l.external_id, t.do === 'archive');
        if (t.do === 'archive' && !await readDoc(db, w.layouts, t.l)) await dropLink(db, t.l); else await markArchived(db, t.l, t.do === 'archive');
        if (t.do === 'archive') n.away++; else n.sent++;
      } catch (e) { if (!refusal(e)) throw e; if (e.status === 404) await dropLink(db, t.l); else refuse(e.message); }
      continue;
    }
    let l: DocLink, r: Remote;
    if (t.do === 'meet') { l = { ...newLink(row, t.r, t.id, (await clientsBySource(db, row))(t.r.source) ?? null), guest: t.guest ? 1 : 0 }; r = t.r; if ((await linksOf(db, l.record_type, t.id)).some((x) => x.kind === l.kind)) continue; }
    else if (t.do === 'fold') { l = t.l; r = t.r; await tx(db, () => w.layouts.fold(l, t.id, row.name)); } else if (t.do === 'settle' || t.do === 'show') { l = t.l; r = t.r!; await move(w, l, t.client ?? null); } else continue;
    const res = await settle(w, l, r);
    if (res.took) n.updated++; if (res.sent) n.sent++; if (res.refused) refuse(res.refused);
  }
  for (const { doc, source } of creates.slice(0, CREATE_AT_ONCE)) { const no = await make(w, doc, source); if (no) refuse(no); else n.made++; }

  const s = (count: number, text: string) => (count ? `${count} ${text}` : ''), P = p.name, waiting = report.there.added.length - (configOf(row).docsNew === true ? report.there.added.length : 0);
  const text = [s(n.added, 'added'), s(n.updated, 'updated'), s(n.archived, 'archived'), s(report.rested.length, 'no longer synced'), s(n.made, `created in ${P}`), s(n.sent, `changed in ${P}`), s(n.away, `archived in ${P}`),
    s(report.clashes.length, report.clashes.length === 1 ? 'needs a decision' : 'need a decision'), s(Math.max(0, creates.length - CREATE_AT_ONCE), 'more to create, next run'), s(waiting, 'only in Atlas'), s(report.noPlace.length, 'only in Atlas, client has several organizations'),
    s(n.refused, `refused by ${P} (${why.replace(/[()]/g, '')})`), s(got.files, `uploaded ${got.files === 1 ? 'file stays' : 'files stay'} in ${P}`), s(report.skipped, 'skipped, deleted in Atlas'), p.trouble()].filter(Boolean).join(', ');
  return { fetched: got.found.length, upserted: n.added + n.updated, note: text || null };
}
const note = async (db: DB, row: IntegrationRow, action: string, l: DocLink) => { const r = await one<{ name: string; company_id: string | null }>(db, `SELECT name, company_id FROM ${l.record_type === 'article' ? 'articles' : 'assets'} WHERE id = ?`, l.record_id); if (r) await logActivity(db, { actorName: row.name, action, title: r.name, record: { type: l.record_type, id: l.record_id }, companyId: r.company_id }); };

async function bring(w: Work, r: Remote, client: string | null): Promise<void> {
  const { db, layouts } = w;
  const values: Values = {}; for (const [k, v] of Object.entries(r.values)) values[k] = v.includes('<img') ? await withPictures(w.p, r, v) : v;
  await tx(db, async () => {
    const made = await createDoc(db, layouts, r.kind, client, r.name || 'Untitled', r.template, w.row.name), l = newLink(w.row, r, made.id, client), bad = await writeDoc(db, layouts, l, values, w.row.name), now = (await readDoc(db, layouts, l))!, base: Base = { archived: ['0', '0'] };
    for (const [k, v] of Object.entries(r.values)) if (now.values[k] !== undefined && !bad.has(k)) base[k] = [hash(now.values[k]!), hash(v)];
    if (r.values.html) l.pictures = pictureMap(db, r.values.html, now.values.html!);
    if (bad.size) l.problem = unfit(bad);
    await saveLink(db, { ...l, base: JSON.stringify(base), checked_at: nowIso() });
  });
}
/** The organization was given to another client, or the document moved to another organization. */
export async function move(w: Work, l: DocLink, client: string | null): Promise<void> {
  const { db } = w, table = l.record_type === 'article' ? 'articles' : 'assets', now = await one<{ c: string | null }>(db, `SELECT company_id AS c FROM ${table} WHERE id = ?`, l.record_id);
  if (!now || now.c === client || (!client && l.record_type === 'asset')) return;
  await tx(db, async () => { await leaveClient(db, l.record_type, l.record_id); await run(db, `UPDATE ${table} SET company_id = ? WHERE id = ?`, client, l.record_id); });
}
/** Creates a document of Atlas there. Returns why it was refused, or nothing. */
async function make(w: Work, doc: LocalDoc, source: string): Promise<string> {
  const { db, layouts } = w, now = await readDoc(db, layouts, { record_type: doc.type, record_id: doc.id, kind: doc.type === 'article' ? 'article' : 'document', template_id: doc.templateId ?? '' });
  if (!now || now.archived || await linkOf(db, doc.type, doc.id)) return '';
  const kind: DocKind = doc.type === 'article' ? 'article' : 'document', fixed = w.p.fixed({ kind, template: doc.templateId }), mine: Values = Object.fromEntries(Object.entries(now.values).filter(([k]) => !fixed.has(k)));
  const values = await outgoing(db, { pictures: '{}', record_type: doc.type, record_id: doc.id }, mine);
  let made: Remote;
  try { made = await w.p.create(kind, source, doc.templateId, values); } catch (e) { if (refusal(e)) return e.message; throw e; }
  await agree(w, newLink(w.row, made, doc.id, now.company), mine, made, values.html, true);
  return '';
}

/** What the next run would do with these settings, by name. Nothing is changed on either side. */
export async function previewDocs(db: DB, row: IntegrationRow, p: Provider): Promise<DocReport> {
  const mode = docsMode(row); if (!mode) throw ApiError.badRequest('Documentation is turned off for this connection');
  const got = await readAll(db, row, p), undo = new Error('preview');
  let report: DocReport | null = null;
  try { await tx(db, async () => { report = (await plan(await arrange(db, row, p, mode, got), got)).report; throw undo; }); } catch (e) { if (e !== undo) throw e; }
  return report!;
}

/* ---------- one record, for the page ---------- */

export type Connect = (db: DB, row: IntegrationRow) => Provider;
async function open(db: DB, type: DocRecord, id: string, connect: Connect) {
  const l = await linkOf(db, type, id), row = l && await one<IntegrationRow>(db, 'SELECT * FROM integrations WHERE id = ?', l.integration_id), mode = row && kindMode(row, l.kind);
  if (!l || !row || !mode || l.resting) throw ApiError.notFound('Synced document');
  if (row.status === 'paused') throw new ApiError(409, 'conflict', `“${row.name}” is paused. Resume it first: Admin, Integrations`);
  const layouts = await DocLayouts.open(db, row.id, wantsSecrets(row)), w: Work = { db, row, mode, p: veil(connect(db, row), layouts), layouts };
  const r = await w.p.one(l.kind, l.external_id, l.source_id);
  if (!r || r.archived) throw new ApiError(409, 'conflict', `It is no longer in ${w.p.name}. The next sync takes care of that`);
  const mine = await readDoc(db, w.layouts, l); if (!mine || await strayed(db, row, r, mine)) throw new ApiError(409, 'conflict', STRAYED(w.p.name));
  return { l, w, r };
}
/** What differs, for the person who decides. */
export async function docClash(db: DB, type: DocRecord, id: string, connect: Connect, reveal = false) {
  const { l, w, r } = await open(db, type, id, connect), mine = (await readDoc(db, w.layouts, l))!, d = judge(w, l, r, mine), keys = d.clash;
  if (keys.some((k) => d.unread.includes(k))) throw new ApiError(409, 'conflict', `${w.p.name} does not show its version right now${w.p.trouble() ? `: ${w.p.trouble()}` : ''}`);
  const map = mine.fields ?? {}, layout = type === 'asset' ? (JSON.parse((await one<{ f: string }>(db, 'SELECT l.fields AS f FROM asset_layouts l JOIN assets a ON a.layout_id = l.id WHERE a.id = ?', id))!.f) as { id: string; label: string; type: string }[]) : [];
  const label = (k: string) => ({ name: 'Title', folder: 'Folder', html: 'Text' })[k] ?? layout.find((f) => f.id === map[k])?.label ?? k;
  return { provider: w.p.name, fields: keys.map((k) => ({ field: k, label: label(k), rich: k === 'html' || layout.find((f) => f.id === map[k])?.type === 'rich', secret: isSecret(k), atlas: isSecret(k) && !reveal ? '' : mine.values[k]!, theirs: isSecret(k) && !reveal ? '' : r.values[k] ?? '' })) };
}
export async function settleDoc(db: DB, type: DocRecord, id: string, connect: Connect, keep?: 'atlas' | 'theirs', may?: (clash: string[]) => void | Promise<void>): Promise<void> {
  const { l, w, r } = await open(db, type, id, connect);
  await settle(w, l, r, keep, may);
}

/** Sends what was edited in Atlas since it was last compared. `busy` keeps it off a connection that is syncing. */
export async function sendEdited(db: DB, connect: Connect, busy: { has(id: string): boolean; add(id: string): void; delete(id: string): void }): Promise<void> {
  for (const row of await all<IntegrationRow>(db, "SELECT * FROM integrations WHERE status <> 'paused'")) {
    if (busy.has(row.id) || ![docsMode(row), kindMode(row, 'fields')].some((m) => m === 'out' || m === 'both')) continue;
    const edited = await all<DocLink>(db, `SELECT l.* FROM doc_links l LEFT JOIN articles a ON l.record_type = 'article' AND a.id = l.record_id AND a.archived = 0 LEFT JOIN assets s ON l.record_type = 'asset' AND s.id = l.record_id AND s.archived_at IS NULL
      WHERE l.integration_id = ? AND l.resting = 0 AND COALESCE(a.updated_at, s.updated_at) > l.checked_at LIMIT 50`, row.id);
    if (!edited.length) continue;
    busy.add(row.id);
    try {
      const layouts = await DocLayouts.open(db, row.id, wantsSecrets(row)), p = veil(connect(db, row), layouts), not = templatesLeftOut(configOf(row));
      for (const l of edited) {
        const mode = kindMode(row, l.kind), mine = await readDoc(db, layouts, l), base = baseOf(l);
        // Touched, but not in what is synced: a device was seen again, or a field of Atlas's own was filled in.
        if (!mode || mode === 'in' || !mine || (l.kind === 'document' && not.has(mine.templateId ?? '')) || compared(l, mine).every(([k, v]) => (base[k] ? base[k][0] === hash(v) : v === ''))) { await saveLink(db, { ...l, checked_at: nowIso() }); continue; }
        const w: Work = { db, row, mode, p, layouts };
        const r = await w.p.one(l.kind, l.external_id, l.source_id);
        if (r && !r.archived && await strayed(db, row, r, mine)) await saveLink(db, { ...l, problem: STRAYED(p.name), checked_at: nowIso() });
        else if (r && !r.archived) await settle(w, l, r); else await saveLink(db, { ...l, checked_at: nowIso() });
      }
    } catch (e) {
      // Not reachable: said on the record, and tried again with the next run.
      for (const l of edited) await run(db, "UPDATE doc_links SET problem = ?, checked_at = ? WHERE integration_id = ? AND kind = ? AND external_id = ? AND checked_at = ?", e instanceof Error ? e.message : String(e), nowIso(), l.integration_id, l.kind, l.external_id, l.checked_at);
    } finally { busy.delete(row.id); }
  }
}
