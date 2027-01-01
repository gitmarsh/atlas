/* Brings another documentation system over through its REST API. It asks for one page at a time and rests after each answer at
   least as long as that answer took: a small server, or a busy one, sets the pace. What is already in Atlas is linked
   and left as it is, so the import can be stopped, run again, or run while people work. */
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { coerceFieldValue, looksLikeHtml, parseDateValue, plainText, templateRows, type FieldType, type LayoutField } from '../lib/asset-fields.js';
import { eachSeq, findSeq, mapSeq, someSeq } from '../lib/seq.js';
import { encryptNewSecrets } from '../routes/asset-layouts.routes.js';
import { cleanName, isImage, keepInlineImages, sniff, storeBytes } from '../lib/files.js';
import { logActivity, RECORD_TABLES, type RecordType } from '../records.js';
import { contains, ipNumber, parseCidr } from '../slices/cidr.js';
import { encryptSecret } from '../slices/crypto.js';
import { maskedCidr } from '../slices/networks.js';
import { parseOtp } from '../slices/totp.js';

type Row = Record<string, any>;
export interface Progress { step: string; counts: Record<string, number>; notes: string[] }
export interface ImportOptions { url: string; key: string; files: boolean; by: { id: string; name: string } }
class Stopped extends Error {}
const PAGE = 50, MIN_REST = 250, MAX_REST = 10_000, MAX_FILE = 30 * 1024 * 1024;

/** Passwords and confidential values exactly as they are: a space at the end belongs to them. */
const exact = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const stamp = (v: unknown, fallback: string) => { const t = Date.parse(text(v)); return Number.isNaN(t) ? fallback : new Date(t).toISOString(); };
/** The other system sends descriptions of tasks in base64. Text that is not is left alone. */
const decoded = (v: unknown) => {
  const s = text(v); if (s.length < 4 || s.replace(/\s/g, '').length % 4 || !/^[A-Za-z0-9+/\s]+={0,2}\s*$/.test(s)) return s;
  const out = Buffer.from(s, 'base64').toString('utf8'); return /[\uFFFD\x00-\x08\x0e-\x1f]/.test(out) ? s : out;
};
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export class DocumentationImport {
  readonly progress: Progress = { step: '', counts: {}, notes: [] };
  private origin: string;
  private source: string;
  private confidential = new Set<string>();
  private left = new Map<string, { n: number; example: string }>();
  constructor(private db: DB, private o: ImportOptions, private stopped: () => boolean = () => false, private rest: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
    const u = new URL(o.url); this.origin = u.origin; this.source = u.host;
  }

  /* ---------- asking, gently ---------- */

  private async ask(path: string, accept = 'application/json'): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      if (this.stopped()) throw new Stopped();
      const start = Date.now();
      // Never follow a redirect: the key goes to the address that was entered and nowhere else.
      const res = await fetch(`${this.origin}${path}`, { headers: { 'x-api-key': this.o.key, Accept: accept }, redirect: 'manual', signal: AbortSignal.timeout(90_000) }).catch((e: Error & { cause?: { code?: string } }) => { if (attempt < 3) return null; throw new Error(`${this.source} cannot be reached (${e.cause?.code ?? e.message})`); });
      const slow = !res || res.status === 429 || res.status >= 500, asked = Number(res?.headers.get('retry-after')) * 1000;
      await this.rest(slow ? Math.min(60_000, asked > 0 ? asked : 5_000 * 2 ** attempt) : Math.min(MAX_REST, Math.max(MIN_REST, Date.now() - start)));
      if (!slow) return res;
      if (attempt >= 4) throw new Error(`${this.source} answered ${res?.status ?? 'nothing'} again and again. Try later`);
      await res?.arrayBuffer().catch(() => undefined);
    }
  }
  private async json(path: string): Promise<Row> {
    const res = await this.ask(path);
    if (res.status === 401) throw Object.assign(new Error('The other system does not accept this API key'), { denied: true });
    if (res.status === 403) throw Object.assign(new Error('This API key may not read that'), { denied: true });
    if (res.status === 404) throw Object.assign(new Error('Not found'), { missing: true });
    if (!res.ok) throw new Error(`The other system answered ${res.status}. Is the address right?`);
    try { return (await res.json()) as Row; } catch { throw new Error('This address does not answer like a documentation system Atlas can import'); }
  }
  /** All pages of a list. Some lists come bare, others inside an object under their name. */
  private async *list(path: string, name: string, size = PAGE): AsyncGenerator<Row> {
    let before = '';
    for (let page = 1; page < 2000; page++) {
      const res = await this.json(`/api/v1/${path}${path.includes('?') ? '&' : '?'}page=${page}&page_size=${size}`), rows: Row[] = Array.isArray(res) ? res : Array.isArray(res[name]) ? res[name] : (Object.values(res).find(Array.isArray) as Row[] | undefined) ?? [];
      const ids = JSON.stringify(rows); // not the ids: IP addresses may come without
      if (!rows.length || ids === before) return; // a list without pages answers every page alike
      before = ids;
      yield* rows;
      if (rows.length < 25) return; // not PAGE: a server may hand out fewer at once than it was asked for
    }
  }
  /** Archived records are only listed when asked for. A server that does not know the question answers alike twice, and what is known is skipped. */
  private async *both(path: string, name = path): AsyncGenerator<Row> {
    for await (const r of this.list(path, name)) yield r;
    for await (const r of this.list(`${path}?archived=true`, name)) yield { archived: true, ...r };
  }
  /** A part an older version does not have, or this key may not read, is noted and skipped. */
  private async part(step: string, work: () => Promise<void>, needed = false): Promise<void> {
    this.progress.step = step;
    try { await work(); } catch (e) { const f = e as { missing?: boolean; denied?: boolean }; if (needed || e instanceof Stopped || !(f.missing || f.denied)) throw e; this.progress.notes.push(f.denied ? `${step}: this API key may not read them` : `${step}: not available there`); }
  }

  static async check(o: ImportOptions): Promise<{ version: string }> {
    const h = new DocumentationImport(null as unknown as DB, o, undefined, async () => undefined);
    const info = await h.json('/api/v1/api_info').catch((e: Error & { missing?: boolean }) => { if (e.missing) return {} as Row; throw e; });
    const first = await h.json('/api/v1/companies?page=1&page_size=1');
    if (!Array.isArray(first.companies)) throw new Error('This address does not answer like a documentation system Atlas can import');
    return { version: text(info.version) };
  }

  /* ---------- keeping track ---------- */

  private async local(kind: string, id: unknown): Promise<string | undefined> { return id === null || id === undefined ? undefined : (await one<{ l: string }>(this.db, 'SELECT local_id AS l FROM import_links WHERE source = ? AND kind = ? AND external_id = ?', this.source, kind, String(id)))?.l; }
  private async link(kind: string, id: unknown, local: string): Promise<void> { await run(this.db, 'INSERT INTO import_links (source, kind, external_id, local_id) VALUES (?, ?, ?, ?) ON CONFLICT (source, kind, external_id) DO UPDATE SET local_id = excluded.local_id', this.source, kind, String(id), local); }
  private added(kind: string): void { this.progress.counts[kind] = (this.progress.counts[kind] ?? 0) + 1; }
  private skip(why: string, example: string): void { const s = this.left.get(why) ?? { n: 0, example }; s.n++; this.left.set(why, s); }
  /** Whether it came over earlier and is still here, archived or not. What was deleted in Atlas stays deleted. */
  private async known(kind: string, id: unknown): Promise<boolean> { return await this.local(kind, id) !== undefined; }

  /** A record of the same name that is already in Atlas. One that belongs to another record of the source does not count: two printers may both be called "Printer". */
  private async twin(kind: string, sql: string, ...values: (string | number | null)[]): Promise<{ id: string } | undefined> { return await findSeq((await all<{ id: string }>(this.db, sql, ...values)), async (x) => !await one(this.db, 'SELECT 1 AS x FROM import_links WHERE source = ? AND kind = ? AND local_id = ?', this.source, kind, x.id)); }

  async run(): Promise<Progress> {
    const { db } = this;
    await this.part('Lists', () => this.lists());
    await this.part('Layouts', () => this.layouts(), true);
    await this.part('Clients', () => this.companies(), true);
    await this.part('Assets', () => this.assets(), true);
    await this.part('Passwords', () => this.passwords());
    await this.part('Articles', () => this.articles());
    await this.part('Websites', () => this.websites());
    await this.part('Processes', () => this.processes());
    await this.part('VLANs', () => this.vlans());
    await this.part('Networks', () => this.networks());
    await this.part('Racks', () => this.racks());
    await this.part('Relations', () => this.relations());
    await this.part('Flags', () => this.flags());
    await this.part('Labels', () => this.labels());
    if (this.o.files) { await this.part('Files', () => this.files()); await this.part('Photos', () => this.photos()); }
    for (const [why, { n, example }] of this.left) this.progress.notes.push(`${n} × ${why}, for example “${example}”`);
    const total = Object.values(this.progress.counts).reduce((a, b) => a + b, 0);
    await logActivity(db, { actorUserId: this.o.by.id, actorName: this.o.by.name, action: `imported ${total} records from`, title: this.source });
    this.progress.step = 'Done';
    return this.progress;
  }

  /* ---------- lists and layouts ---------- */

  private async makeList(name: string, items: { id?: unknown; name: string }[]): Promise<string> {
    const mine = await one<{ id: string }>(this.db, 'SELECT id FROM lists WHERE LOWER(name) = LOWER(?)', name), id = mine?.id ?? newId('list'), have = await all<{ id: string; name: string }>(this.db, 'SELECT id, name FROM list_items WHERE list_id = ?', id);
    if (!mine) await run(this.db, 'INSERT INTO lists (id, name, created_at) VALUES (?, ?, ?)', id, name, nowIso());
    await eachSeq(items, async (i, n) => {
      if (!i.name) return;
      let item = have.find((h) => same(h.name, i.name));
      if (!item) { item = { id: newId('itm'), name: i.name }; have.push(item); await run(this.db, 'INSERT INTO list_items (id, list_id, name, position) VALUES (?, ?, ?, ?)', item.id, id, i.name, have.length + n); }
      if (i.id !== undefined) await this.link('list_item', i.id, item.name);
    });
    return id;
  }
  private async lists(): Promise<void> {
    for await (const l of this.list('lists', 'lists')) await tx(this.db, async () => { const isNew = !await this.known('list', l.id); await this.link('list', l.id, await this.makeList(text(l.name), ((l.list_items ?? []) as Row[]).map((i) => ({ id: i.id, name: text(i.name) })))); if (isNew) this.added('Lists'); });
  }

  private static TYPES: Record<string, FieldType> = { text: 'text', richtext: 'rich', checkbox: 'checkbox', website: 'url', password: 'secret', confidentialtext: 'secret', email: 'email', number: 'number', date: 'date', phone: 'phone', assettag: 'asset', assetlink: 'asset', listselect: 'list', dropdown: 'list', embed: 'textarea', copyabletext: 'text', link: 'url' };
  private async layouts(): Promise<void> {
    for await (const l of this.list('asset_layouts', 'asset_layouts')) await tx(this.db, async () => {
      const name = text(l.name), mine = await one<{ id: string; fields: string }>(this.db, 'SELECT id, fields FROM asset_layouts WHERE id = ? OR LOWER(name) = LOWER(?) ORDER BY id = ? DESC', await this.local('layout', l.id) ?? '', name, await this.local('layout', l.id) ?? ''), fields = mine ? (JSON.parse(mine.fields) as LayoutField[]) : [], columns: string[] = [];
      let section: string | null = null, changed = !mine;
      for (const f of ((l.fields ?? []) as Row[]).filter((x) => !x.is_destroyed).sort((a, b) => Number(a.position) - Number(b.position))) {
        const label = text(f.label), kind = text(f.field_type).toLowerCase().replace(/[^a-z]/g, '');
        if (!label) continue;
        if (kind === 'heading') { section = label; continue; }
        if (f.show_in_list) columns.push(label);
        let field = fields.find((x) => same(x.label, label));
        if (!field) {
          const type = DocumentationImport.TYPES[kind] ?? 'text', listId = type === 'list' ? await this.local('list', f.list_id) ?? await this.makeList(`${name}: ${label}`, text(f.options).split(/\r?\n/).map((o) => ({ name: o.trim() }))) : undefined;
          field = { id: newId('fld'), label, section, type, ...(listId ? { listId } : {}), wide: type === 'rich' || type === 'textarea', expiry: type === 'date' && f.expiration === true };
          fields.push(field); changed = true;
        }
        if (DocumentationImport.TYPES[kind] === 'secret') {
          this.confidential.add(field.id);
          // Never the other way round: a field that is confidential there becomes secret here, with what it holds already.
          if (field.type !== 'secret' && field.type !== 'asset') {
            const before = [{ ...field }]; Object.assign(field, { type: 'secret', wide: false, expiry: false }); delete field.listId;
            await encryptNewSecrets(this.db, [field], before); changed = true;
            this.progress.notes.push(`“${label}” in ${name} is a secret field now, because it is confidential in the other system`);
          }
        }
        await this.link('field', f.id, field.id);
      }
      const id = mine?.id ?? newId('lay'), now = nowIso();
      if (!mine) { await run(this.db, `INSERT INTO asset_layouts (id, name, icon, "desc", position, list_columns, fields, created_at, updated_at, created_by) VALUES (?, ?, 'circle', '', (SELECT COALESCE(MAX(position), -1) + 1 FROM asset_layouts), ?, ?, ?, ?, ?)`, id, name, JSON.stringify(columns), JSON.stringify(fields), now, now, this.o.by.name); this.added('Layouts'); }
      else if (changed) await run(this.db, 'UPDATE asset_layouts SET fields = ?, updated_at = ? WHERE id = ?', JSON.stringify(fields), now, id);
      await this.link('layout', l.id, id);
    });
  }

  /* ---------- clients ---------- */

  private async companies(): Promise<void> {
    const parents: [unknown, unknown][] = [];
    for await (const c of this.list('companies', 'companies')) {
      if (c.parent_company_id) parents.push([c.id, c.parent_company_id]);
      if (await this.known('company', c.id)) continue;
      const name = text(c.name), notes = await this.pictures(text(c.notes));
      await tx(this.db, async () => {
        const mine = await this.twin('company', 'SELECT id FROM companies WHERE LOWER(name) = LOWER(?)', name), id = mine?.id ?? newId('cmp'), at = nowIso();
        if (!mine) {
          await run(this.db, 'INSERT INTO companies (id, company_id, name, nickname, type, id_number, address, address2, city, state, zip, country, phone, fax, website, notes, archived, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            id, id, name, text(c.nickname), text(c.company_type) || 'Client', text(c.id_number), text(c.address_line_1), text(c.address_line_2), text(c.city), text(c.state), text(c.zip), text(c.country_name), text(c.phone_number), text(c.fax_number), text(c.website).replace(/^https?:\/\//, ''), '', c.archived ? 1 : 0, stamp(c.created_at, at), stamp(c.updated_at, at), this.o.by.name);
          await run(this.db, 'UPDATE companies SET notes = ? WHERE id = ?', await keepInlineImages(this.db, notes, 'company', id, this.o.by.name), id);
          this.added('Clients');
        }
        await this.link('company', c.id, id);
      });
    }
    for (const [child, parent] of parents) { const id = await this.local('company', child), p = await this.local('company', parent); if (id && p && p !== id) await run(this.db, 'UPDATE companies SET parent_id = ? WHERE id = ? AND parent_id IS NULL', p, id); }
  }
  /** The client of a record, or undefined with a note when it did not come over. */
  private async client(r: Row, name: string): Promise<string | undefined> {
    const id = await this.local('company', r.company_id);
    if (!id || !await one(this.db, 'SELECT id FROM companies WHERE id = ?', id)) { this.skip('without a client in Atlas', name); return undefined; }
    return id;
  }

  /* ---------- assets ---------- */

  private async assets(): Promise<void> {
    for await (const a of this.both('assets')) {
      const name = text(a.name);
      if (await this.known('asset', a.id)) continue;
      const client = await this.client(a, name), layoutId = await this.local('layout', a.asset_layout_id), row = layoutId ? await one<{ fields: string }>(this.db, 'SELECT fields FROM asset_layouts WHERE id = ?', layoutId) : null;
      if (!client) continue;
      if (!layoutId || !row) { this.skip('without a layout in Atlas', name); continue; }
      const mine = await this.twin('asset', 'SELECT id FROM assets WHERE company_id = ? AND layout_id = ? AND LOWER(name) = LOWER(?)', client, layoutId, name);
      if (mine) { await this.link('asset', a.id, mine.id); continue; }
      const links: { field: string; ids: string[] }[] = [], fields = JSON.parse(row.fields) as LayoutField[], values = new Map<string, { value: string; html: string | null }>(), id = newId('ast');
      for (const v of (a.fields ?? []) as Row[]) {
        const field = fields.find((f) => same(f.label, text(v.label)));
        if (!field || v.value === null || v.value === '' || v.value === undefined) continue;
        if (this.confidential.has(field.id) && field.type !== 'secret') { this.skip('confidential values whose field in Atlas is a link to an asset', `${name}: ${field.label}`); continue; }
        if (field.type === 'asset') { const ids = this.tagged(v.value); if (ids.length) links.push({ field: field.id, ids }); if (ids.length > 1) this.skip('a field with several linked assets keeps the first', `${name}: ${field.label}`); continue; }
        values.set(field.id, await this.value(field, v.value));
      }
      await tx(this.db, async () => {
        await run(this.db, 'INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at, created_by, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, client, layoutId, name, stamp(a.created_at, nowIso()), stamp(a.updated_at, nowIso()), this.o.by.name, a.archived ? nowIso() : null);
        const mark = '\u0000', order = templateRows(fields), texts = (await keepInlineImages(this.db, order.map((t) => ('h' in t ? '' : values.get(t.field.id)?.html ?? '')).join(mark), 'asset', id, this.o.by.name)).split(mark);
        await eachSeq(order, async (t, position) => {
          if ('h' in t) { await run(this.db, `INSERT INTO asset_fields (id, asset_id, position, heading, label, value, "full") VALUES (?, ?, ?, ?, NULL, '', 0)`, newId('af'), id, position, t.h); return; }
          const v = values.get(t.field.id)?.value ?? '';
          await run(this.db, 'INSERT INTO asset_fields (id, asset_id, position, label, value, "full", href, html, field_id, expiry_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', newId('af'), id, position, t.field.label, v, t.field.wide ? 1 : 0, t.field.type !== 'secret' && /^https?:\/\/\S+$/.test(v) ? v : null, texts[position] || null, t.field.id, t.field.expiry ? parseDateValue(v) : null);
        });
        // The other asset may still have to come, perhaps in a later run, so the wish is kept in the database.
        for (const l of links) await this.link('wanted', `${id} ${l.field}`, l.ids.join());
        await this.link('asset', a.id, id); this.added('Assets');
      });
    }
    for (const w of await all<{ e: string; l: string }>(this.db, "SELECT external_id AS e, local_id AS l FROM import_links WHERE source = ? AND kind = 'wanted'", this.source)) {
      const [asset, field] = w.e.split(' ') as [string, string], to = await findSeq(await mapSeq(w.l.split(','), (i) => this.local('asset', i)), async (x) => x && await one(this.db, 'SELECT b.id FROM assets a JOIN assets b ON b.company_id = a.company_id WHERE a.id = ? AND b.id = ?', asset, x));
      if (to) await run(this.db, "UPDATE asset_fields SET value = ? WHERE asset_id = ? AND field_id = ? AND value = ''", to, asset, field);
    }
    await run(this.db, "DELETE FROM import_links WHERE source = ? AND kind = 'wanted'", this.source);
  }
  private tagged(v: unknown): string[] { try { const list = typeof v === 'string' ? JSON.parse(v) : v; return (Array.isArray(list) ? list : [list]).map((x: Row) => String(x?.id ?? x)).filter(Boolean); } catch { return []; } }
  private async value(field: LayoutField, raw: unknown): Promise<{ value: string; html: string | null }> {
    if (field.type === 'secret') return { value: encryptSecret(exact(raw)), html: null };
    if (field.type === 'list') {
      const ids = /^\{.*"list_ids"/.test(text(raw)) ? ((JSON.parse(text(raw)) as { list_ids: unknown[] }).list_ids ?? []) : (raw as Row)?.list_ids;
      if (Array.isArray(ids)) return { value: (await mapSeq(ids, async (i) => await this.local('list_item', i) ?? '')).filter(Boolean).join(', '), html: null };
    }
    const v = typeof raw === 'object' ? JSON.stringify(raw) : text(raw);
    if (looksLikeHtml(v)) { const html = await this.pictures(v); return { value: plainText(html), html }; }
    // What does not fit its kind (a date typed as "soon") is kept as it is rather than lost.
    try { return { value: coerceFieldValue(field, v), html: null }; } catch { return { value: v, html: null }; }
  }

  /* ---------- the rest ---------- */

  private async passwords(): Promise<void> {
    for await (const p of this.both('asset_passwords')) {
      const name = text(p.name) || 'Password';
      if (await this.known('password', p.id)) continue;
      const client = await this.client(p, name); if (!client) continue;
      await tx(this.db, async () => {
        const mine = await this.twin('password', 'SELECT id FROM passwords WHERE company_id = ? AND LOWER(name) = LOWER(?) AND username = ?', client, name, text(p.username)), id = mine?.id ?? newId('pw');
        if (!mine) {
          const asset = p.passwordable_type === 'Asset' ? await this.local('asset', p.passwordable_id) : undefined, url = [text(p.login_url), text(p.url)].find((u) => /^https?:\/\//.test(u) && !u.startsWith(this.origin)) ?? '', otp = text(p.otp_secret);
          await run(this.db, 'INSERT INTO passwords (id, company_id, name, username, secret, url, notes, asset_id, folder, otp, password_changed_at, created_at, updated_at, created_by, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            id, client, name, text(p.username), encryptSecret(exact(p.password)), url, plainText(text(p.description)), asset && await one(this.db, 'SELECT id FROM assets WHERE id = ? AND company_id = ?', asset, client) ? asset : null, text(p.password_folder_name), otp && parseOtp(otp) ? encryptSecret(otp) : '', stamp(p.updated_at, nowIso()), stamp(p.created_at, nowIso()), stamp(p.updated_at, nowIso()), this.o.by.id, p.archived ? nowIso() : null);
          if (otp && !parseOtp(otp)) this.skip('one-time password keys that are not valid', name);
          if (p.in_portal === true) await run(this.db, "INSERT INTO portal_records (record_type, record_id) VALUES ('password', ?) ON CONFLICT DO NOTHING", id);
          this.added('Passwords');
        }
        await this.link('password', p.id, id);
      });
    }
  }

  private folders = new Map<string, Row>();
  private folder(id: unknown): string { const out: string[] = []; for (let f = this.folders.get(String(id)), i = 0; f && i < 10; f = this.folders.get(String(f.parent_folder_id)), i++) out.unshift(text(f.name)); return out.join(' / ').slice(0, 200); }
  private async articles(): Promise<void> {
    await this.part('Folders', async () => { for await (const f of this.list('folders', 'folders')) this.folders.set(String(f.id), f); });
    this.progress.step = 'Articles';
    for await (const a of this.list('articles', 'articles')) {
      const name = text(a.name) || 'Article';
      if (await this.known('article', a.id)) continue;
      const client = a.company_id ? await this.client(a, name) : null; if (client === undefined) continue;
      const html = await this.pictures(text(a.content));
      await tx(this.db, async () => {
        const mine = await this.twin('article', 'SELECT id FROM articles WHERE company_id IS NOT DISTINCT FROM ? AND LOWER(name) = LOWER(?)', client, name), id = mine?.id ?? newId('kb');
        if (!mine) {
          await run(this.db, 'INSERT INTO articles (id, company_id, name, folder, html, "public", archived, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)', id, client, name.slice(0, 300), this.folder(a.folder_id), '', a.archived ? 1 : 0, stamp(a.created_at, nowIso()), stamp(a.updated_at, nowIso()), this.o.by.id);
          await run(this.db, 'UPDATE articles SET html = ? WHERE id = ?', await keepInlineImages(this.db, html, 'article', id, this.o.by.name), id);
          this.added('Articles');
        }
        await this.link('article', a.id, id);
      });
    }
  }
  /** Fetches pictures that lie there and puts them into the text; keepInlineImages turns them into files. */
  private async pictures(html: string): Promise<string> {
    const found = new Map<string, string>();
    for (const [, src] of html.matchAll(/<img\b[^>]*?\bsrc=["']([^"']+)["']/gi)) {
      if (found.has(src!) || src!.startsWith('data:')) continue;
      let url: URL; try { url = new URL(src!.replace(/&amp;/g, '&'), this.origin); } catch { continue; }
      if (url.origin !== this.origin) continue;
      const slug = /^\/public_photos?\/([^/]+)/.exec(url.pathname)?.[1], bytes = (slug && await this.bytes(`/api/v1/public_photos/${encodeURIComponent(await this.publicPhoto(slug))}?download=true`)) || await this.bytes(url.pathname + url.search);
      if (bytes && isImage(sniff(bytes))) found.set(src!, `data:${sniff(bytes)};base64,${bytes.toString('base64')}`); else this.skip('pictures that could not be fetched', src!);
    }
    return html.replace(/(<img\b[^>]*?\bsrc=)["']([^"']+)["']/gi, (all_, before: string, src: string) => (found.has(src) ? `${before}"${found.get(src)}"` : all_));
  }
  /** Texts name a picture by its slug, downloading takes its number. */
  private slugs: Map<string, string> | null = null;
  private async publicPhoto(slug: string): Promise<string> {
    if (!this.slugs) { this.slugs = new Map(); const step = this.progress.step; await this.part('Pictures in texts', async () => { for await (const p of this.list('public_photos', 'public_photos', 500)) this.slugs!.set(text(p.id), text(p.numeric_id) || text(p.id)); }); this.progress.step = step; }
    return this.slugs.get(slug) ?? slug;
  }
  /** Files in a cloud storage come by one redirect to it. The key does not go along. */
  private async bytes(path: string): Promise<Buffer | null> {
    let res = await this.ask(path, '*/*');
    const to = res.status === 302 && path.includes('download=true') ? res.headers.get('location') : null;
    if (to && /^https:\/\//.test(to)) { await res.body?.cancel().catch(() => undefined); const away = await fetch(to, { redirect: 'manual', signal: AbortSignal.timeout(90_000) }).catch(() => null); await this.rest(MIN_REST); if (!away) return null; res = away; }
    if (!res.ok || Number(res.headers.get('content-length')) > MAX_FILE) { await res.body?.cancel().catch(() => undefined); return null; }
    const b = Buffer.from(await res.arrayBuffer());
    return b.length && b.length <= MAX_FILE ? b : null;
  }

  private async websites(): Promise<void> {
    for await (const w of this.list('websites', 'websites')) {
      const raw = text(w.name), url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      if (await this.known('website', w.id)) continue;
      const client = await this.client(w, raw); if (!client) continue;
      if (!URL.canParse(url)) { this.skip('websites without a usable address', raw); continue; }
      await tx(this.db, async () => {
        const mine = await one<{ id: string }>(this.db, 'SELECT id FROM websites WHERE company_id = ? AND LOWER(name) = LOWER(?)', client, url), id = mine?.id ?? newId('web'), now = nowIso();
        if (!mine) { await run(this.db, 'INSERT INTO websites (id, company_id, name, notes, monitor, created_at, updated_at, created_by, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, client, url, plainText(text(w.notes)), w.paused || w.archived ? 0 : 1, now, now, this.o.by.id, w.archived ? now : null); this.added('Websites'); }
        await this.link('website', w.id, id);
      });
    }
  }

  private async processes(): Promise<void> {
    for await (const p of this.both('procedures')) {
      const name = text(p.name) || 'Process';
      if (await this.known('process', p.id) || p.run === true) continue; // runs are snapshots of a process
      const client = p.company_id ? await this.client(p, name) : null; if (client === undefined) continue;
      if (!client && p.archived) { this.skip('archived process templates', name); continue; }
      const rows: Row[] = Array.isArray(p.procedure_tasks_attributes) ? p.procedure_tasks_attributes : [];
      if (!rows.length && Number(p.total) > 0) for await (const t of this.list(`procedure_tasks?procedure_id=${encodeURIComponent(String(p.id))}`, 'procedure_tasks')) rows.push(t);
      const order = (a: Row, b: Row) => Number(a.position ?? 0) - Number(b.position ?? 0), kids = (id: unknown) => rows.filter((t) => t.parent_task_id === id).sort(order).map((t) => plainText(text(t.name)).slice(0, 500)).filter(Boolean);
      // Atlas ticks subtasks, so a task without any gets itself as its one step.
      const tasks = rows.filter((t) => !t.parent_task_id).sort(order).map((t) => { const title = plainText(text(t.name)).slice(0, 200) || 'Task', subs = kids(t.id); return { name: title, desc: plainText(decoded(t.description)).slice(0, 2000), subs: subs.length ? subs : [title] }; });
      await tx(this.db, async () => {
        const id = newId(client ? 'proc' : 'tpl'), now = nowIso(), desc = plainText(text(p.description)).slice(0, 5000);
        if (client) await run(this.db, 'INSERT INTO processes (id, company_id, name, description, tasks, created_at, updated_at, created_by, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, client, name.slice(0, 200), desc, JSON.stringify(tasks), stamp(p.created_at, now), stamp(p.updated_at, now), this.o.by.id, p.archived ? now : null);
        else await run(this.db, 'INSERT INTO process_templates (id, name, description, tasks, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', id, name.slice(0, 200), desc, JSON.stringify(tasks), now, now, this.o.by.id);
        await this.link('process', p.id, id); this.added(client ? 'Processes' : 'Process templates');
      });
    }
  }

  private async vlans(): Promise<void> {
    await this.part('VLAN zones', async () => {
      for await (const z of this.list('vlan_zones', 'vlan_zones')) {
        if (await this.known('zone', z.id)) continue;
        const client = await this.client(z, text(z.name)), [, first, last] = /(\d+)\s*-\s*(\d+)/.exec(text(z.vlan_id_ranges)) ?? []; if (!client) continue;
        if (!first || !last || await one(this.db, 'SELECT id FROM vlan_zones WHERE company_id = ? AND first <= ? AND last >= ?', client, Number(last), Number(first))) { this.skip('VLAN zones without a range, or overlapping', text(z.name)); continue; }
        const id = newId('zone'), now = nowIso();
        await run(this.db, 'INSERT INTO vlan_zones (id, company_id, name, description, first, last, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, client, text(z.name), text(z.description), Number(first), Number(last), now, now, this.o.by.id); await this.link('zone', z.id, id); this.added('VLAN zones');
      }
    });
    this.progress.step = 'VLANs';
    for await (const v of this.list('vlans', 'vlans')) {
      if (await this.known('vlan', v.id)) continue;
      const client = await this.client(v, text(v.name)), tag = Number(v.vlan_id); if (!client) continue;
      const mine = await one<{ id: string }>(this.db, 'SELECT id FROM vlans WHERE company_id = ? AND tag = ?', client, tag), id = mine?.id ?? newId('vlan'), now = nowIso();
      if (!mine) { if (!(tag >= 1 && tag <= 4094)) { this.skip('VLANs with an ID outside 1 to 4094', text(v.name)); continue; } await run(this.db, 'INSERT INTO vlans (id, company_id, name, tag, description, notes, zone_id, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, client, text(v.name) || `VLAN ${tag}`, tag, text(v.description), plainText(text(v.notes)), await this.local('zone', v.vlan_zone_id) ?? null, now, now, this.o.by.id); this.added('VLANs'); }
      await this.link('vlan', v.id, id);
    }
  }

  private async networks(): Promise<void> {
    const rows: Row[] = []; for await (const n of this.both('networks')) rows.push(n);
    for (const n of rows.sort((a, b) => text(a.ancestry).split('/').length - text(b.ancestry).split('/').length || text(a.ancestry).length - text(b.ancestry).length)) {
      const name = text(n.name) || text(n.address);
      if (await this.known('network', n.id)) continue;
      const client = await this.client(n, name); if (!client) continue;
      if (!parseCidr(text(n.address))) { this.skip('networks that are not IPv4 ranges', text(n.address) || name); continue; }
      const cidr = maskedCidr(text(n.address)), up = await this.local('network', text(n.ancestry).split('/').pop()), parent = up ? await one<{ id: string; cidr: string }>(this.db, 'SELECT id, cidr FROM networks WHERE id = ? AND company_id = ?', up, client) : null, inside = parent && parseCidr(parent.cidr)!.bits < parseCidr(cidr)!.bits && contains(parseCidr(parent.cidr)!, parseCidr(cidr)!);
      const mine = await one<{ id: string }>(this.db, 'SELECT id FROM networks WHERE company_id = ? AND cidr = ?', client, cidr), id = mine?.id ?? newId('net'), now = nowIso(), vlan = await this.local('vlan', n.vlan_id), tag = vlan ? await one<{ tag: number; name: string }>(this.db, 'SELECT tag, name FROM vlans WHERE id = ?', vlan) : null;
      if (!mine) { await run(this.db, 'INSERT INTO networks (id, company_id, name, cidr, description, vlan, notes, parent_id, status, role, created_at, updated_at, created_by, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, client, name, cidr, text(n.description), tag ? `${tag.tag} ${tag.name}` : '', plainText(text(n.notes)), inside ? parent.id : null, await this.local('list_item', n.status_list_item_id) ?? '', await this.local('list_item', n.role_list_item_id) ?? '', now, now, this.o.by.id, n.archived || n.archived_at ? now : null); this.added('Networks'); }
      await this.link('network', n.id, id);
    }
    await this.part('IP addresses', async () => {
      for await (const a of this.list('ip_addresses', 'ip_addresses')) {
        const key = a.id ?? `${a.network_id} ${text(a.address)}`; if (await this.known('address', key)) continue;
        const net = await this.local('network', a.network_id), number = ipNumber(text(a.address)); if (!net || number === null || !await one(this.db, 'SELECT id FROM networks WHERE id = ?', net)) { this.skip('addresses without a network in Atlas', text(a.address)); continue; }
        const id = newId('ip'), now = nowIso(), status = { unassigned: '', assigned: 'Active', reserved: 'Reserved', deprecated: 'Deprecated', dhcp: 'DHCP Pool', slaac: 'Active' }[text(a.status).toLowerCase()] ?? text(a.status), asset = await this.local('asset', a.asset_id);
        if (await run(this.db, 'INSERT INTO ip_addresses (id, network_id, address, number, name, status, notes, asset_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', id, net, text(a.address), number, text(a.fqdn) || text(a.description).slice(0, 200), status, [text(a.fqdn) && text(a.description), plainText(text(a.notes))].filter(Boolean).join('\n'), asset && await one(this.db, 'SELECT id FROM assets WHERE id = ?', asset) ? asset : null, now, now)) { await this.link('address', key, id); this.added('IP addresses'); }
      }
    });
  }

  private async racks(): Promise<void> {
    const racks: Row[] = [], all_: Row[] = [];
    for await (const r of this.list('rack_storages', 'rack_storages')) if (!r.discarded_at) racks.push(r);
    if (await someSeq(racks, async (r) => !await this.known('rack', r.id))) await this.part('Rack contents', async () => { for await (const i of this.list('rack_storage_items', 'rack_storage_items')) all_.push(i); });
    // Not every version says which rack a thing is in. Where the client has only one rack it is clear all the same.
    const only = (r: Row) => racks.filter((x) => x.company_id === r.company_id).length === 1, front = (i: Row) => (Number(i.side) === 1 ? 1 : 0);
    for (const i of all_) if (i.rack_storage_id === undefined && !racks.some((r) => r.company_id === i.company_id && only(r))) this.skip('things in racks, because the other system does not say in which one', text(i.asset_name) || text(i.reserved_message));
    for (const r of racks) {
      if (await this.known('rack', r.id)) continue;
      const client = await this.client(r, text(r.name)); if (!client) continue;
      const items = all_.filter((i) => (i.rack_storage_id === undefined ? i.company_id === r.company_id && only(r) : String(i.rack_storage_id) === String(r.id))).sort((a, b) => front(a) - front(b));
      this.progress.step = 'Racks';
      await tx(this.db, async () => {
        const id = newId('rack'), now = nowIso(), width = [10, 19, 21, 23].includes(Number(r.width)) ? Number(r.width) : 19;
        await run(this.db, 'INSERT INTO racks (id, company_id, name, height, start, description, serial, asset_tag, width, max_watts, descending, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, client, text(r.name) || 'Rack', Math.min(200, Math.max(1, Number(r.height) || 42)), Math.max(1, Number(r.starting_unit) || 1), plainText(text(r.description)), text(r.serial_number), text(r.asset_tag), width, Math.max(0, Math.round(Number(r.max_wattage) || 0)), r.descending_units ? 1 : 0, now, now, this.o.by.id);
        await this.link('rack', r.id, id); this.added('Racks');
        for (const i of items) {
          const mine = await this.local('asset', i.asset_id), asset = mine && await one(this.db, 'SELECT id FROM assets WHERE id = ?', mine) ? mine : undefined, from = Number(i.start_unit), to = Number(i.end_unit) || from, first = Math.max(1, Math.min(from, to)), label = text(i.reserved_message) || text(i.asset_name) || 'Reserved';
          for (let u = first; u <= Math.min(200, Math.max(from, to)); u++) if (!await run(this.db, 'INSERT INTO rack_units (rack_id, unit, asset_id, label, watts) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', id, u, asset ?? null, asset ? null : label, u === first ? Math.max(0, Math.round(Number(i.power_draw) || 0)) : 0)) this.skip('things mounted at the back of a unit that is taken in front', label);
        }
      });
    }
  }

  private static KIND: Record<string, RecordType> = { Asset: 'asset', AssetPassword: 'password', Company: 'company', Article: 'article', Website: 'website', Procedure: 'process', Network: 'network', RackStorage: 'rack' };
  /** What a flag, a label, a relation or a file hangs on, if that came over and is still here. */
  private async end(type: unknown, id: unknown): Promise<{ type: RecordType; id: string } | null> { const k = DocumentationImport.KIND[text(type)], l = k && await this.local(k, id); return k && l && await one(this.db, `SELECT id FROM ${RECORD_TABLES[k]} WHERE id = ?`, l) ? { type: k, id: l } : null; }
  private async relations(): Promise<void> {
    for await (const r of this.list('relations', 'relations')) {
      if (r.is_inverse || await this.known('relation', r.id)) continue;
      const a = await this.end(r.fromable_type, r.fromable_id), b = await this.end(r.toable_type, r.toable_id);
      if (!a || !b) continue;
      const id = newId('rel');
      if (await one(this.db, 'SELECT id FROM relations WHERE (a_type = ? AND a_id = ? AND b_type = ? AND b_id = ?) OR (a_type = ? AND a_id = ? AND b_type = ? AND b_id = ?)', a.type, a.id, b.type, b.id, b.type, b.id, a.type, a.id)) continue;
      await run(this.db, 'INSERT INTO relations (id, a_type, a_id, b_type, b_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, a.type, a.id, b.type, b.id, nowIso()); await this.link('relation', r.id, id); this.added('Relations');
    }
  }

  /** Flags and labels: first the kinds, matched by name, then where they are. */
  private async flags(): Promise<void> {
    for await (const f of this.list('flag_types', 'flag_types')) {
      if (await this.known('flag_type', f.id)) continue;
      const name = text(f.name), mine = await one<{ id: string }>(this.db, 'SELECT id FROM flag_types WHERE LOWER(name) = LOWER(?)', name), id = mine?.id ?? newId('ft'), color = text(f.color).toLowerCase().replace(/^light/, '');
      if (!mine) { await run(this.db, 'INSERT INTO flag_types (id, name, color, position) VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM flag_types))', id, name, ({ pink: 'red', white: 'grey' } as Record<string, string>)[color] ?? (color || 'grey')); this.added('Flag types'); }
      await this.link('flag_type', f.id, id);
    }
    for await (const f of this.list('flags', 'flags')) {
      if (await this.known('flag', f.id)) continue;
      const at = await this.end(f.flagable_type, f.flagable_id), type = await this.local('flag_type', f.flag_type_id); if (!at || !type || !await one(this.db, 'SELECT id FROM flag_types WHERE id = ?', type)) { this.skip('flags on things that did not come over', text(f.description) || text(f.flagable_type)); continue; }
      const id = newId('flag'); await run(this.db, 'INSERT INTO flags (id, record_type, record_id, flag_type_id, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, at.type, at.id, type, plainText(text(f.description)), this.o.by.name, stamp(f.created_at, nowIso())); await this.link('flag', f.id, id); this.added('Flags');
    }
  }
  private async labels(): Promise<void> {
    for await (const l of this.list('label_types', 'label_types')) {
      if (await this.known('label_type', l.id)) continue;
      const name = text(l.name).slice(0, 40), mine = await one<{ id: string }>(this.db, 'SELECT id FROM labels WHERE name = ? COLLATE NOCASE', name), id = mine?.id ?? newId('lbl'), hex = text(l.color).toLowerCase().replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3');
      if (!mine) { await run(this.db, 'INSERT INTO labels (id, name, color, created_at) VALUES (?, ?, ?, ?)', id, name, /^#[0-9a-f]{6}$/.test(hex) ? hex : '#6b7280', nowIso()); this.added('Label types'); }
      await this.link('label_type', l.id, id);
    }
    for await (const l of this.list('labels', 'labels')) {
      if (await this.known('label', l.id)) continue;
      const at = await this.end(l.labelable_type, l.labelable_id), label = await this.local('label_type', l.label_type_id); if (!at || !label || !await one(this.db, 'SELECT id FROM labels WHERE id = ?', label)) { this.skip('labels on things that did not come over', text(l.labelable_type)); continue; }
      if (await run(this.db, 'INSERT INTO record_labels (label_id, record_type, record_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', label, at.type, at.id)) this.added('Labels');
      await this.link('label', l.id, label);
    }
  }

  /** Photos of a client go to its photos, in their folders. Those of other records become files of the record. */
  private async photos(): Promise<void> {
    for await (const p of this.list('photos', 'photos')) {
      const name = text(p.caption) || 'Photo';
      if (await this.known('photo', p.id)) continue;
      const at = p.photoable_type && p.photoable_type !== 'Company' ? await this.end(p.photoable_type, p.photoable_id) : { type: 'company' as RecordType, id: await this.local('company', p.company_id ?? p.photoable_id) };
      if (!at?.id || !await one(this.db, `SELECT id FROM ${RECORD_TABLES[at.type]} WHERE id = ?`, at.id)) { this.skip('photos of records that did not come over', name); continue; }
      const bytes = await this.bytes(`/api/v1/photos/${encodeURIComponent(String(p.id))}?download=true`), kind = bytes && sniff(bytes);
      if (!bytes || !kind || !isImage(kind)) { this.skip('photos that could not be fetched', name); continue; }
      let folder: string | null = null;
      if (at.type === 'company' && p.folder_id && this.folder(p.folder_id)) {
        const title = this.folder(p.folder_id).slice(0, 100), mine = await one<{ id: string }>(this.db, 'SELECT id FROM photo_folders WHERE company_id = ? AND LOWER(name) = LOWER(?)', at.id, title);
        folder = mine?.id ?? newId('pf'); if (!mine) await run(this.db, 'INSERT INTO photo_folders (id, company_id, name, created_at) VALUES (?, ?, ?, ?)', folder, at.id, title, nowIso());
      }
      const ext = kind.replace('image/', '.').replace('jpeg', 'jpg'), stored = await storeBytes(this.db, bytes, { kind: at.type === 'company' ? 'photo' : 'file', record_type: at.type, record_id: at.id, folder_id: folder, name: cleanName(/\.\w{3,4}$/.test(name) ? name : name + ext), created_by: this.o.by.name });
      await this.link('photo', p.id, stored.id); this.added('Photos');
    }
  }

  private async files(): Promise<void> {
    for await (const f of this.list('uploads', 'uploads')) {
      const at = await this.end(f.uploadable_type, f.uploadable_id), name = text(f.name) || 'file';
      if (await this.known('file', f.id) || f.archived_at || !DocumentationImport.KIND[text(f.uploadable_type)]) continue;
      if (!at) { this.skip('files of records that did not come over', name); continue; }
      const bytes = await this.bytes(`/api/v1/uploads/${encodeURIComponent(String(f.id))}?download=true`);
      // An older version answers with a description of the file instead of the file.
      if (!bytes || (bytes[0] === 0x7b && /"upload"|"uploadable_type"/.test(bytes.subarray(0, 400).toString()))) { this.skip('files that could not be fetched', name); continue; }
      const stored = await storeBytes(this.db, bytes, { kind: 'file', record_type: at.type, record_id: at.id, name, created_by: this.o.by.name });
      await this.link('file', f.id, stored.id); this.added('Files');
    }
  }
}

/* ---------- one import at a time ---------- */

let current: { job: DocumentationImport; stop: boolean } | null = null;
export const importState = () => (current ? { running: true, ...current.job.progress } : { running: false });
export function stopImport(): void { if (current) current.stop = true; }
export function startImport(db: DB, o: ImportOptions, rest?: (ms: number) => Promise<void>): Promise<void> {
  if (current) throw new Error('An import is already running');
  const me = { job: null as unknown as DocumentationImport, stop: false }; me.job = new DocumentationImport(db, o, () => me.stop, rest); current = me; // before anything is waited for, so that a second one is refused
  let id = 0;
  const work = async () => { id = (await one<{ id: number }>(db, "INSERT INTO import_runs (source, started_at, status) VALUES (?, ?, 'running') RETURNING id", new URL(o.url).host, nowIso()))!.id; await me.job.run(); };
  return work().then(() => ({ status: 'ok', error: '' }), (e: Error) => (e instanceof Stopped ? { status: 'stopped', error: '' } : { status: 'error', error: e.message })).then(async ({ status, error }) => {
    await run(db, 'UPDATE import_runs SET finished_at = ?, status = ?, counts = ?, notes = ?, error = ? WHERE id = ?', nowIso(), status, JSON.stringify(me.job.progress.counts), JSON.stringify(me.job.progress.notes), error, id);
  }).finally(() => { current = null; });
}
