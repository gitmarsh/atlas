/* The Atlas side of a synced document: an article, or an asset where its template belongs (doc-mapping.ts). */
import { all, newId, nowIso, one, run, type DB } from '../db.js';
import { coerceFieldValue, type FieldType, type LayoutField } from '../lib/asset-fields.js';
import { changeText, type ArticleText } from '../lib/article-text.js';
import { keepInlineImages } from '../lib/files.js';
import { filterSeq, flatMapSeq, mapSeq } from '../lib/seq.js';
import { layoutFields } from '../routes/asset-layouts.routes.js';
import { patchFields, type FieldRow } from '../routes/assets.routes.js';
import { logActivity, removeRecordMeta } from '../records.js';
import { decryptSecret } from '../slices/crypto.js';
import type { DocKind, DocLink, DocRecord } from './doc-links.js';
import { looksSecret, pairFields, suggest, wishFor, type Wish } from './doc-mapping.js';
import { hash, isSecret, type Base, type Values } from './doc-merge.js';

export interface TemplateField { key: string; label: string; section: string | null; type: FieldType; /** The provider does not let us write it. */ fixed: boolean }
export interface Template { id: string; name: string; description: string; fields: TemplateField[] }
export interface LocalDoc { id: string; type: DocRecord; name: string; company: string | null; archived: boolean; changedAt: string; values: Values; templateId?: string; /** Name of a value -> field here. */ fields?: Record<string, string> }

/** The section custom fields of devices stand in. */
export const CUSTOM = 'NinjaOne custom fields';
const EXPIRES = /expir|renew|\bend(s|ing)?\b|valid until/i;

/** Which layout the documents of each template go to, and which field is which. New fields of a template are added; one an
    admin removed stays removed. When the place changes, the records go along with everything on them. */
interface Placed { layoutId: string; /** "p:…" is ordinary text there and encrypted here; '' stays there. */ fields: Record<string, string>; own: boolean; device: boolean; chosen: string; made: string[]; plain: string[] }
const isTemplate = (id: string) => /^\d+$/.test(id);
const SECTION = 'NinjaOne documentation';
const parsedFields = async (db: DB, layoutId: string) => JSON.parse((await one<{ fields: string }>(db, 'SELECT fields FROM asset_layouts WHERE id = ?', layoutId))?.fields ?? '[]') as LayoutField[];
const saveFields = (db: DB, layoutId: string, fields: LayoutField[]) => run(db, 'UPDATE asset_layouts SET fields = ?, updated_at = ? WHERE id = ?', JSON.stringify(fields), nowIso(), layoutId);
const raw = (key: string) => key.replace(/^p:/, 'f:');

export class DocLayouts {
  private byTemplate = new Map<string, Placed>();
  /** Templates as this run knows them, passwords marked. */
  private seen = new Map<string, Template>();
  /** `secrets`: whether passwords are part of what is compared and copied. */
  private constructor(private db: DB, private integrationId: string, readonly secrets: boolean) {}
  static async open(db: DB, integrationId: string, secrets = false): Promise<DocLayouts> {
    const at = new DocLayouts(db, integrationId, secrets);
    for (const r of await all<{ template_id: string; layout_id: string; fields: string; own: number; device: number; chosen: string; made: string; plain: string }>(db, 'SELECT * FROM doc_layouts WHERE integration_id = ?', integrationId))
      at.byTemplate.set(r.template_id, { layoutId: r.layout_id, fields: JSON.parse(r.fields) as Record<string, string>, own: r.own === 1, device: r.device === 1, chosen: r.chosen, made: JSON.parse(r.made) as string[], plain: JSON.parse(r.plain) as string[] });
    return at;
  }
  of(templateId: string) { return this.byTemplate.get(templateId); }
  /** How a record of this layout is read: as the document of a template, or as the custom fields of something. */
  for(layoutId: string, kind: DocKind, templateId = ''): { templateId: string; fields: Record<string, string>; plain: string[] } | undefined {
    const ids = kind === 'fields' ? [`node:${layoutId}`, 'organization', 'location'] : [templateId, `${templateId}@${layoutId}`];
    for (const id of ids) { const l = this.byTemplate.get(id); if (l?.layoutId === layoutId) return { templateId: kind === 'fields' ? id : templateId, ...l }; }
    return undefined;
  }
  /** Layouts whose records can become documents, and of which template: its own, or a shared one that only one template goes to. */
  sendable(): { layoutId: string; templateId: string; own: boolean }[] {
    const base = [...this.byTemplate].filter(([id]) => isTemplate(id));
    return base.filter(([, l]) => l.own || (!l.device && base.filter(([, x]) => x.layoutId === l.layoutId).length === 1)).map(([templateId, l]) => ({ layoutId: l.layoutId, templateId, own: l.own }));
  }
  /** Names of values that are ordinary text there and encrypted here. */
  hidden(templateId: string): ReadonlySet<string> { return new Set(Object.keys(this.byTemplate.get(templateId)?.fields ?? {}).filter((k) => k.startsWith('p:')).map(raw)); }

  /** Returns whether documents that were there already moved to a layout others use too. */
  async ensure(t: Template): Promise<boolean> {
    const known = this.byTemplate.get(t.id), wish: Wish = isTemplate(t.id) ? await wishFor(this.db, this.integrationId, t) : { ...suggest(t.name, []), layoutId: null, fields: null, secret: new Set(), chosen: 'auto' };
    const fields = t.fields.map((f) => (this.isHidden(t.id, f, wish, known) ? { ...f, key: `p:${f.key.slice(2)}`, type: 'secret' as const } : f));
    this.seen.set(t.id, { ...t, fields });
    if (known && known.chosen === wish.chosen) { await this.extend(t.id, known, fields); return false; }
    return await this.settle(t, fields, wish, known);
  }
  private isHidden(templateId: string, f: TemplateField, wish: Wish, known?: Placed): boolean {
    if (f.type === 'secret' || !isTemplate(templateId)) return false;
    if (wish.fields && f.key in wish.fields) return wish.secret.has(f.key);
    if (known && known.chosen === wish.chosen) { if (`p:${f.key.slice(2)}` in known.fields) return true; if (f.key in known.fields) return false; }
    return looksSecret(f.label, f.type);
  }
  /** Fields a template got later. */
  private async extend(id: string, at: Placed, fields: TemplateField[]): Promise<void> {
    const added = fields.filter((f) => !(f.key in at.fields)); if (!added.length) return;
    await this.append(at, added); await this.save(id, at);
  }
  /** Adds fields to the layout. In one that others use too they stand together, and no label is taken twice. */
  private async append(at: Placed, added: TemplateField[]): Promise<void> {
    if (!added.length) return;
    const fields = await parsedFields(this.db, at.layoutId), used = new Set(fields.map((f) => f.label.toLowerCase()));
    for (const f of added) {
      let label = f.label; if (!at.own && used.has(label.toLowerCase())) label = `${f.label} (documented)`;
      for (let n = 2; used.has(label.toLowerCase()); n++) label = `${f.label} ${n}`;
      used.add(label.toLowerCase());
      const section = at.own ? f.section : SECTION, field: LayoutField = { id: newId('fld'), label, section, type: f.type, wide: f.type === 'rich' || f.type === 'textarea', expiry: f.type === 'date' && EXPIRES.test(label) };
      const last = fields.map((x) => x.section).lastIndexOf(section);
      fields.splice(last < 0 ? fields.length : last + 1, 0, field); at.fields[f.key] = field.id; at.made.push(field.id);
    }
    await saveFields(this.db, at.layoutId, fields);
  }
  private async save(id: string, at: Placed): Promise<void> {
    await run(this.db, `INSERT INTO doc_layouts (integration_id, template_id, layout_id, fields, own, device, chosen, made, plain) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (integration_id, template_id) DO UPDATE SET layout_id = excluded.layout_id, fields = excluded.fields, own = excluded.own, device = excluded.device, chosen = excluded.chosen, made = excluded.made, plain = excluded.plain`,
      this.integrationId, id, at.layoutId, JSON.stringify(at.fields), at.own ? 1 : 0, at.device ? 1 : 0, at.chosen, JSON.stringify(at.made), JSON.stringify(at.plain));
    this.byTemplate.set(id, at);
  }
  /** Removes fields that were only there for a template, unless somebody wrote into them. */
  private async tidy(layoutId: string, ids: string[]): Promise<void> {
    const used = new Set([...this.byTemplate.values()].flatMap((l) => Object.values(l.fields)));
    const gone = new Set(await filterSeq(ids, async (id) => !used.has(id) && !await one(this.db, "SELECT 1 AS x FROM asset_fields WHERE field_id = ? AND value <> '' LIMIT 1", id)));
    if (gone.size) await saveFields(this.db, layoutId, (await parsedFields(this.db, layoutId)).filter((f) => !gone.has(f.id)));
  }

  /** Gives a template its place, or another one. */
  private async settle(t: Template, fields: TemplateField[], wish: Wish, known?: Placed): Promise<boolean> {
    const { db } = this, stays = !!known && (wish.layoutId ? known.layoutId === wish.layoutId : known.own), own = !wish.layoutId;
    if (known?.device) await this.unfold(t.id);
    const layoutId = wish.layoutId ?? (known?.own ? known.layoutId : await this.create(t, wish)), records = known ? await this.lift(t.id, known) : [];
    const at: Placed = { layoutId, fields: {}, own, device: wish.device && !own, chosen: wish.chosen, made: stays ? [...known.made] : [], plain: [] };
    if (stays && own && !at.made.length) at.made = Object.values(known.fields).filter(Boolean); // before 148 nobody wrote that down
    /* what a person said, what it has already, what has the same name, and new ones for the rest */
    const here = await parsedFields(db, layoutId), has = new Set(here.map((f) => f.id)), rest: TemplateField[] = [];
    for (const f of fields) {
      const said = wish.fields?.[raw(f.key)], had = stays ? known.fields[f.key] : undefined;
      if (said === 'no' || (had !== undefined && !has.has(had) && said === undefined)) at.fields[f.key] = '';
      else if (said && said !== 'new' && has.has(said)) at.fields[f.key] = said;
      else if (had && has.has(had) && (said !== 'new' || at.made.includes(had))) at.fields[f.key] = had;
      else rest.push(f);
    }
    // Not on a machine: what stands there was typed by somebody or comes from another sync.
    const taken = new Set(Object.values(at.fields)), open = rest.filter((f) => wish.fields?.[raw(f.key)] !== 'new');
    if (!own && !at.device) Object.assign(at.fields, pairFields(open, here.filter((f) => !taken.has(f.id))));
    if (known) { this.byTemplate.delete(t.id); this.byTemplate.set(t.id, at); await this.tidy(known.layoutId, known.own && !stays ? [] : known.made.length ? known.made : stays ? at.made : []); }
    await this.append(at, rest.filter((f) => !(f.key in at.fields)));
    const types = new Map((await parsedFields(db, layoutId)).map((f) => [f.id, f.type]));
    at.plain = fields.filter((f) => f.type !== 'rich' && types.get(at.fields[f.key]!) === 'rich').map((f) => f.key);
    const left = new Set((await parsedFields(db, layoutId)).map((f) => f.id)); at.made = at.made.filter((id) => left.has(id));
    await this.save(t.id, at);
    if (!known) { if (own) await this.columns(layoutId); return false; }
    for (const r of records) await this.put(r, t.id, at);
    if (own) await this.rename(t, layoutId, wish);
    else if (known.own && !await one(db, 'SELECT 1 AS x FROM assets WHERE layout_id = ?', known.layoutId)) await run(db, 'DELETE FROM asset_layouts WHERE id = ?', known.layoutId);
    if (!stays && records.length) await logActivity(db, { actorName: 'Atlas', action: `moved ${records.length} NinjaOne ${records.length === 1 ? 'document' : 'documents'} to`, title: (await one<{ name: string }>(db, 'SELECT name FROM asset_layouts WHERE id = ?', layoutId))!.name });
    return !stays && !own;
  }
  private async create(t: Template, wish: Wish): Promise<string> {
    const { db } = this, now = nowIso(), id = newId('lay'), free = async (n: string) => !await one(db, 'SELECT id FROM asset_layouts WHERE LOWER(name) = LOWER(?)', n), position = (await one<{ p: number }>(db, 'SELECT COALESCE(MAX(position), -1) + 1 AS p FROM asset_layouts'))!.p;
    await run(db, `INSERT INTO asset_layouts (id, name, icon, "desc", position, list_columns, fields, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?)`, id, await free(wish.name) ? wish.name : `${wish.name} (NinjaOne)`, wish.icon, t.description, position, wish.category, now, now);
    return id;
  }
  private async columns(layoutId: string): Promise<void> { await run(this.db, 'UPDATE asset_layouts SET list_columns = ? WHERE id = ?', JSON.stringify((await parsedFields(this.db, layoutId)).filter((f) => !f.wide && f.type !== 'secret').slice(0, 3).map((f) => f.label)), layoutId); }
  /** A layout of the version before, which stood under “NinjaOne”: a better place, unless an admin gave it one. */
  private async rename(t: Template, layoutId: string, wish: Wish): Promise<void> {
    const { db } = this, l = (await one<{ name: string; category: string; icon: string }>(db, 'SELECT name, category, icon FROM asset_layouts WHERE id = ?', layoutId))!; if (l.category !== 'NinjaOne') return;
    const free = !await one(db, 'SELECT id FROM asset_layouts WHERE LOWER(name) = LOWER(?) AND id <> ?', wish.name, layoutId), first = l.name === t.name || l.name === `${t.name} (NinjaOne)`;
    await run(db, 'UPDATE asset_layouts SET name = ?, category = ?, icon = ?, updated_at = ? WHERE id = ?', first && free ? wish.name : l.name, wish.category, l.icon === 'file' ? wish.icon : l.icon, nowIso(), layoutId);
  }

  /** Takes the records of a template out of their layout: all of its own, or in a shared one those that came from it. */
  private async lift(templateId: string, from: Placed): Promise<Lifted[]> {
    const { db } = this, defs = await parsedFields(db, from.layoutId), keyOf = new Map(Object.entries(from.fields).filter(([, id]) => id).map(([k, id]) => [id, k]));
    const rows = await all<{ id: string }>(db, from.own ? 'SELECT id FROM assets WHERE layout_id = ?' : "SELECT a.id FROM assets a JOIN doc_links l ON l.record_type = 'asset' AND l.record_id = a.id WHERE a.layout_id = ? AND l.integration_id = ? AND l.kind = 'document' AND l.guest = 0 AND l.template_id = ?", ...(from.own ? [from.layoutId] : [from.layoutId, this.integrationId, templateId]));
    return await mapSeq(rows, async ({ id }) => {
      const values = new Map<string, string>(), before: Values = {}, extra: Lifted['extra'] = [];
      for (const f of await all<FieldRow>(db, ROWS, id)) {
        const def = defs.find((d) => d.id === f.field_id); if (!def || !f.value) continue;
        const key = keyOf.get(def.id), v = def.type === 'secret' ? decryptSecret(f.value) : key && from.plain.includes(key) ? f.value : f.html ?? f.value;
        if (key) { values.set(raw(key), v); before[key] = v; } else extra.push({ def, value: v });
      }
      await run(db, 'DELETE FROM asset_fields WHERE asset_id = ?', id);
      return { id, values, before, extra };
    });
  }
  /** Puts a record into its new place. What both sides agreed on stays agreed on. */
  private async put(r: Lifted, templateId: string, at: Placed): Promise<void> {
    const { db } = this, next = new Map<string, string>();
    for (const x of r.extra) {
      const here = await parsedFields(db, at.layoutId); let to = here.find((f) => f.id === x.def.id) ?? here.find((f) => f.label.toLowerCase() === x.def.label.toLowerCase() && f.type === x.def.type && !Object.values(at.fields).includes(f.id));
      if (!to) { to = { ...x.def, id: newId('fld'), label: here.some((f) => f.label.toLowerCase() === x.def.label.toLowerCase()) ? `${x.def.label} (before)` : x.def.label }; await saveFields(db, at.layoutId, [...here, to]); }
      next.set(to.id, x.value);
    }
    const layout = await layoutFields(db, at.layoutId);
    for (const [k, id] of Object.entries(at.fields)) {
      const v = r.values.get(raw(k)), def = v ? layout.fields.find((f) => f.id === id) : undefined; if (!def) continue;
      try { next.set(id, def.type === 'secret' ? v! : coerceFieldValue(def, v)); } catch { /* it comes again with the document */ }
    }
    await run(db, 'UPDATE assets SET layout_id = ? WHERE id = ?', at.layoutId, r.id);
    await patchFields(db, r.id, layout, next);
    const l = await one<{ external_id: string; base: string }>(db, "SELECT external_id, base FROM doc_links WHERE integration_id = ? AND record_type = 'asset' AND record_id = ? AND kind = 'document'", this.integrationId, r.id); if (!l) return;
    const old = JSON.parse(l.base) as Base, now = (await readDoc(db, this, { record_type: 'asset', record_id: r.id, kind: 'document', template_id: templateId }))!, base: Base = {};
    for (const [k, b] of Object.entries(old)) {
      const to = k in now.values ? k : [`p:${k.slice(2)}`, raw(k)].find((x) => x in now.values); if (k === 'archived') base[k] = b; if (!to || k === 'archived') continue;
      base[to] = k !== 'name' && b[0] === hash(r.before[k] ?? '') ? [hash(now.values[to]!), b[1]] : b;
    }
    await run(db, "UPDATE doc_links SET base = ? WHERE integration_id = ? AND kind = 'document' AND external_id = ?", JSON.stringify(base), this.integrationId, l.external_id);
  }

  /* ---------- on a machine ---------- */

  /** The fields of a template on a machine, whose layout is another one. They are always fields of their own. */
  async onto(templateId: string, layoutId: string): Promise<void> {
    const base = this.byTemplate.get(templateId)!, t = this.seen.get(templateId); if (base.layoutId === layoutId || !t) return;
    const id = `${templateId}@${layoutId}`, at = this.byTemplate.get(id) ?? { layoutId, fields: {}, own: false, device: true, chosen: base.chosen, made: [], plain: [] };
    for (const f of t.fields) if (!(f.key in at.fields) && base.fields[f.key] === '') at.fields[f.key] = '';
    await this.extend(id, at, t.fields); if (!this.byTemplate.has(id)) await this.save(id, at);
  }
  /** Moves a document from its own record to the machine. The copy goes, for nobody added anything to it. */
  async fold(l: DocLink, assetId: string, by: string): Promise<void> {
    const { db } = this, mine = (await readDoc(db, this, l))!, layoutId = (await one<{ l: string }>(db, 'SELECT layout_id AS l FROM assets WHERE id = ?', assetId))!.l, copy = l.record_id, base = JSON.parse(l.base) as Base;
    await this.onto(l.template_id, layoutId); delete base.name;
    await run(db, "UPDATE doc_links SET record_id = ?, guest = 1, base = ? WHERE integration_id = ? AND kind = 'document' AND external_id = ?", assetId, JSON.stringify(base), l.integration_id, l.external_id);
    Object.assign(l, { record_id: assetId, guest: 1, base: JSON.stringify(base) });
    const { name: _, ...values } = mine.values; await writeDoc(db, this, l, values, by);
    await removeRecordMeta(db, 'asset', copy);
    for (const table of ['asset_fields', 'asset_comments']) await run(db, `DELETE FROM ${table} WHERE asset_id = ?`, copy);
    await run(db, 'DELETE FROM assets WHERE id = ?', copy);
  }
  /** The place of a template changed: its documents leave the machines and are records again. */
  private async unfold(templateId: string): Promise<void> {
    const { db } = this, base = this.byTemplate.get(templateId)!;
    for (const l of await all<DocLink>(db, "SELECT * FROM doc_links WHERE integration_id = ? AND kind = 'document' AND template_id = ? AND guest = 1", this.integrationId, templateId)) {
      const mine = await readDoc(db, this, l); if (!mine) continue;
      const made = await createDoc(db, this, 'document', mine.company, l.name || mine.name, templateId, 'NinjaOne'), { name: _, ...values } = mine.values, to = { ...l, record_id: made.id };
      await writeDoc(db, this, to, values, 'NinjaOne'); await writeDoc(db, this, l, Object.fromEntries(Object.keys(values).map((k) => [k, ''])), 'NinjaOne');
      const b = JSON.parse(l.base) as Base; b.name = [hash(l.name || mine.name), hash(l.name || mine.name)];
      await run(db, "UPDATE doc_links SET record_id = ?, guest = 0, base = ? WHERE integration_id = ? AND kind = 'document' AND external_id = ?", made.id, JSON.stringify(b), l.integration_id, l.external_id);
    }
    for (const [id, l] of [...this.byTemplate]) if (id.startsWith(`${templateId}@`)) { this.byTemplate.delete(id); await run(db, 'DELETE FROM doc_layouts WHERE integration_id = ? AND template_id = ?', this.integrationId, id); await this.tidy(l.layoutId, l.made); }
    base.device = false;
  }

  /* ---------- custom fields ---------- */

  /** Puts custom fields into a layout that is there already. A field with the same name is used, not doubled. */
  async adopt(layoutId: string, fields: TemplateField[]): Promise<string> {
    const id = `node:${layoutId}`, known = this.byTemplate.get(id), map = { ...(known?.fields ?? {}) }, added = fields.filter((f) => !(f.key in map));
    const at: Placed = known ? { ...known, fields: map } : { layoutId, fields: map, own: false, device: false, chosen: 'auto', made: [], plain: [] };
    if (!added.length) { this.byTemplate.set(id, at); return id; }
    const here = await parsedFields(this.db, layoutId), used = new Set(here.map((f) => f.label.toLowerCase())), theirs = new Set([...this.byTemplate].filter(([k]) => k !== id).flatMap(([, l]) => Object.values(l.fields)));
    for (const f of added) {
      const same = !await this.isFact(layoutId, f.label) && here.find((x) => x.label.toLowerCase() === f.label.toLowerCase() && (x.type === 'secret') === (f.type === 'secret') && x.type !== 'asset' && !Object.values(map).includes(x.id) && !theirs.has(x.id));
      if (same) { map[f.key] = same.id; continue; }
      let label = f.label; for (let n = 2; used.has(label.toLowerCase()); n++) label = `${f.label} ${n}`;
      used.add(label.toLowerCase());
      const field: LayoutField = { id: newId('fld'), label, section: f.section, type: f.type, wide: f.type === 'rich' || f.type === 'textarea', expiry: f.type === 'date' && EXPIRES.test(label) }, last = here.map((x) => x.section).lastIndexOf(f.section);
      here.splice(last < 0 ? here.length : last + 1, 0, field); map[f.key] = field.id;
    }
    await saveFields(this.db, layoutId, here); await this.save(id, at);
    return id;
  }
  /** Whether the device sync itself fills this label. Two that write one field would never agree. */
  private async isFact(layoutId: string, label: string): Promise<boolean> {
    const at = (await parsedFields(this.db, layoutId)).find((f) => f.label.toLowerCase() === label.toLowerCase());
    return at?.section !== CUSTOM && !!await one(this.db, 'SELECT 1 AS x FROM asset_links l, json_each_text(l.synced::json) j WHERE l.integration_id = ? AND j.key = ? LIMIT 1', this.integrationId, label.trim().toLowerCase());
  }
}
interface Lifted { id: string; /** By field name there. */ values: Map<string, string>; /** By the key it was compared with. */ before: Values; /** What is Atlas's own. */ extra: { def: LayoutField; value: string }[] }

/** Whether somebody added something to a record that the document does not have. */
export async function hasMore(db: DB, layouts: DocLayouts, l: DocLink): Promise<boolean> {
  const id = l.record_id, r = (await one<{ layout_id: string }>(db, 'SELECT layout_id FROM assets WHERE id = ?', id))!, map = new Set(Object.values(layouts.for(r.layout_id, l.kind, l.template_id)?.fields ?? {}));
  if ((await all<{ f: string }>(db, "SELECT field_id AS f FROM asset_fields WHERE asset_id = ? AND value <> '' AND heading IS NULL", id)).some((x) => !map.has(x.f))) return true;
  const by = ['files', 'flags', 'record_labels', 'portal_records', 'gold_standards'].map((table) => `EXISTS (SELECT 1 FROM ${table} WHERE record_type = 'asset' AND record_id = ?)`), at = ['asset_comments', 'passwords', 'ip_addresses', 'rack_units', 'asset_links'].map((table) => `EXISTS (SELECT 1 FROM ${table} WHERE asset_id = ?)`);
  const sql = `SELECT ${[...by, ...at, "EXISTS (SELECT 1 FROM relations WHERE (a_type = 'asset' AND a_id = ?) OR (b_type = 'asset' AND b_id = ?))", 'EXISTS (SELECT 1 FROM asset_fields WHERE value = ?)', "EXISTS (SELECT 1 FROM doc_links WHERE record_type = 'asset' AND record_id = ? AND kind = 'fields')"].join(' OR ')} AS x`;
  return (await one<{ x: boolean }>(db, sql, ...sql.split('?').slice(1).map(() => id)))!.x;
}

interface ArticleRow extends ArticleText { company_id: string | null; folder: string; archived: number }
interface AssetRow { id: string; company_id: string | null; layout_id: string; name: string; archived_at: string | null; updated_at: string }
const article = (r: ArticleRow): LocalDoc => ({ id: r.id, type: 'article', name: r.name, company: r.company_id, archived: r.archived === 1, changedAt: r.updated_at, values: { name: r.name, folder: r.folder, html: r.html } });
const ROWS = 'SELECT field_id, heading, label, value, "full", href, html FROM asset_fields WHERE asset_id = ? ORDER BY position';
async function asset(db: DB, layouts: DocLayouts, r: AssetRow, kind: DocKind, templateId?: string): Promise<LocalDoc | null> {
  const l = layouts.for(r.layout_id, kind, templateId); if (!l) return null;
  const plain = new Set(l.plain.map((k) => l.fields[k])), rows = new Map((await all<FieldRow>(db, ROWS, r.id)).map((x) => [x.field_id, plain.has(x.field_id ?? '') ? x.value : x.html ?? x.value])), types = new Map((await layoutFields(db, r.layout_id)).fields.map((f) => [f.id, f.type]));
  // A secret goes only where values are encrypted, whatever an admin made of the field since.
  const fits = (k: string, id: string) => types.has(id) && (types.get(id) === 'secret') === isSecret(k) && (!k.startsWith('s:') || layouts.secrets);
  return { id: r.id, type: 'asset', name: r.name, company: r.company_id, archived: r.archived_at !== null, changedAt: r.updated_at, templateId: l.templateId, fields: l.fields,
    values: { name: r.name, ...Object.fromEntries(Object.entries(l.fields).filter(([k, id]) => fits(k, id)).map(([k, id]) => [k, isSecret(k) ? decryptSecret(rows.get(id) ?? '') : rows.get(id) ?? ''])) } };
}

/** Where a document stands in Atlas. */
export type At = Pick<DocLink, 'record_type' | 'record_id' | 'kind' | 'template_id'>;
export async function readDoc(db: DB, layouts: DocLayouts, at: At): Promise<LocalDoc | null> {
  if (at.record_type === 'article') { const r = await one<ArticleRow>(db, 'SELECT * FROM articles WHERE id = ?', at.record_id); return r ? article(r) : null; }
  const r = await one<AssetRow>(db, 'SELECT * FROM assets WHERE id = ?', at.record_id);
  return r ? await asset(db, layouts, r, at.kind, at.template_id) : null;
}
/** What has no twin yet and is not archived. In a layout others use too, nothing that another sync looks after. */
export async function looseDocs(db: DB, layouts: DocLayouts): Promise<LocalDoc[]> {
  const free = (type: string) => `NOT EXISTS (SELECT 1 FROM doc_links l WHERE l.record_type = '${type}' AND l.record_id = t.id)`;
  return [...(await all<ArticleRow>(db, `SELECT t.* FROM articles t WHERE t.archived = 0 AND ${free('article')} ORDER BY t.name`)).map(article),
    ...(await flatMapSeq(layouts.sendable(), async (s) => mapSeq(await all<AssetRow>(db, `SELECT t.* FROM assets t WHERE t.archived_at IS NULL AND t.layout_id = ? AND ${free('asset')} ${s.own ? '' : 'AND NOT EXISTS (SELECT 1 FROM asset_links k WHERE k.asset_id = t.id)'} ORDER BY t.name`, s.layoutId), (r) => asset(db, layouts, r, 'document', s.templateId)))).filter((d): d is LocalDoc => !!d)];
}

/** Creates the record for a document of the provider; its values follow with writeDoc. */
export async function createDoc(db: DB, layouts: DocLayouts, kind: DocKind, company: string | null, name: string, templateId: string | undefined, by: string): Promise<{ type: DocRecord; id: string }> {
  const now = nowIso();
  if (kind === 'article') { const id = newId('kb'); await run(db, "INSERT INTO articles (id, company_id, name, folder, html, \"public\", archived, created_at, updated_at, created_by) VALUES (?, ?, ?, '', '', 0, 0, ?, ?, NULL)", id, company, name, now, now); return { type: 'article', id }; }
  const id = newId('ast'), layoutId = layouts.of(templateId!)!.layoutId;
  await run(db, 'INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', id, company, layoutId, name, now, now, by);
  return { type: 'asset', id };
}
/** Writes some values. Returns those that do not fit the type an admin gave the field, by key and name. */
export async function writeDoc(db: DB, layouts: DocLayouts, at: At, values: Values, by: string): Promise<Map<string, string>> {
  const now = nowIso(), bad = new Map<string, string>(), id = at.record_id;
  if (at.record_type === 'article') {
    const r = (await one<ArticleRow>(db, 'SELECT * FROM articles WHERE id = ?', id))!;
    await changeText(db, r, { name: values.name || r.name, html: values.html ?? r.html }, by);
    const html = values.html === undefined ? r.html : await keepInlineImages(db, values.html, 'article', id, by);
    await run(db, 'UPDATE articles SET name = ?, folder = ?, html = ?, updated_at = ? WHERE id = ?', values.name || r.name, values.folder ?? r.folder, html, now, id);
    return bad;
  }
  const r = (await one<AssetRow>(db, 'SELECT * FROM assets WHERE id = ?', id))!, layout = await layoutFields(db, r.layout_id), map = layouts.for(r.layout_id, at.kind, at.template_id)!.fields, next = new Map<string, string>();
  for (const [k, v] of Object.entries(values)) {
    const field = layout.fields.find((f) => f.id === map[k]); if (!field || (field.type === 'secret') !== isSecret(k)) continue;
    try { next.set(field.id, isSecret(k) ? v : coerceFieldValue(field, v)); } catch { bad.set(k, field.label); }
  }
  await patchFields(db, id, layout, next);
  await run(db, 'UPDATE assets SET name = ?, updated_at = ?, updated_by = ? WHERE id = ?', values.name || r.name, now, by, id);
  return bad;
}
export async function archiveDoc(db: DB, type: DocRecord, id: string, on: boolean): Promise<void> {
  if (type === 'article') await run(db, 'UPDATE articles SET archived = ?, updated_at = ? WHERE id = ?', on ? 1 : 0, nowIso(), id);
  else await run(db, 'UPDATE assets SET archived_at = ? WHERE id = ?', on ? nowIso() : null, id);
}
