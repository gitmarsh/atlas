/* The Atlas side of a synced document: an article, or an asset of the layout made for a template. */
import { all, newId, nowIso, one, run, type DB } from '../db.js';
import { coerceFieldValue, type FieldType, type LayoutField } from '../lib/asset-fields.js';
import { keepInlineImages } from '../lib/files.js';
import { layoutFields } from '../routes/asset-layouts.routes.js';
import { storeFields, type FieldRow } from '../routes/assets.routes.js';
import type { DocKind, DocRecord } from './doc-links.js';
import { decryptSecret } from '../slices/crypto.js';
import { isSecret, type Values } from './doc-merge.js';

export interface TemplateField { key: string; label: string; section: string | null; type: FieldType; /** The provider does not let us write it. */ fixed: boolean }
export interface Template { id: string; name: string; description: string; fields: TemplateField[] }
export interface LocalDoc { id: string; type: DocRecord; name: string; company: string | null; archived: boolean; changedAt: string; values: Values; templateId?: string }

/** The section custom fields of devices stand in. */
export const CUSTOM = 'NinjaOne custom fields';
const EXPIRES = /expir|renew|\bend(s|ing)?\b|valid until/i;

/** The layouts made for templates. New fields of a template are added; one an admin removed stays removed. */
export class DocLayouts {
  private byTemplate = new Map<string, { layoutId: string; fields: Record<string, string> }>();
  /** `secrets`: whether passwords are part of what is compared and copied. */
  constructor(private db: DB, private integrationId: string, readonly secrets = false) {
    for (const r of all<{ template_id: string; layout_id: string; fields: string }>(db, 'SELECT template_id, layout_id, fields FROM doc_layouts WHERE integration_id = ?', integrationId)) this.byTemplate.set(r.template_id, { layoutId: r.layout_id, fields: JSON.parse(r.fields) as Record<string, string> });
  }
  of(templateId: string) { return this.byTemplate.get(templateId); }
  forLayout(layoutId: string) { for (const [templateId, l] of this.byTemplate) if (l.layoutId === layoutId) return { templateId, ...l }; return undefined; }

  ensure(t: Template): void {
    const { db } = this, now = nowIso(), known = this.byTemplate.get(t.id);
    const layoutId = known?.layoutId ?? newId('lay'), map = { ...(known?.fields ?? {}) };
    if (!known) {
      const taken = one(db, 'SELECT id FROM asset_layouts WHERE LOWER(name) = LOWER(?)', t.name), position = one<{ p: number }>(db, 'SELECT COALESCE(MAX(position), -1) + 1 AS p FROM asset_layouts')!.p;
      run(db, "INSERT INTO asset_layouts (id, name, icon, desc, position, list_columns, fields, category, created_at, updated_at) VALUES (?, ?, 'file', ?, ?, '[]', '[]', 'NinjaOne', ?, ?)", layoutId, taken ? `${t.name} (NinjaOne)` : t.name, t.description, position, now, now);
    }
    this.add(t.id, layoutId, map, t.fields, false, !known);
  }
  /** Puts custom fields into a layout that is there already. A field with the same name is used, not doubled. */
  adopt(layoutId: string, fields: TemplateField[]): string {
    const id = `node:${layoutId}`;
    this.add(id, layoutId, { ...(this.byTemplate.get(id)?.fields ?? {}) }, fields, true, false);
    return id;
  }
  /** Whether the device sync itself fills this label. Two that write one field would never agree. */
  private isFact(layoutId: string, label: string): boolean {
    const own = one<{ fields: string }>(this.db, 'SELECT fields FROM asset_layouts WHERE id = ?', layoutId)!, at = (JSON.parse(own.fields) as LayoutField[]).find((f) => f.label.toLowerCase() === label.toLowerCase());
    return at?.section !== CUSTOM && !!one(this.db, 'SELECT 1 AS x FROM asset_links l, json_each(l.synced) j WHERE l.integration_id = ? AND j.key = ? LIMIT 1', this.integrationId, label.trim().toLowerCase());
  }
  private add(templateId: string, layoutId: string, map: Record<string, string>, wanted: TemplateField[], adopt: boolean, isNew: boolean): void {
    const { db } = this, now = nowIso(), added = wanted.filter((f) => !(f.key in map));
    if (added.length || isNew) {
      const fields = JSON.parse(one<{ fields: string }>(db, 'SELECT fields FROM asset_layouts WHERE id = ?', layoutId)!.fields) as LayoutField[], used = new Set(fields.map((f) => f.label.toLowerCase()));
      for (const f of added) {
        const same = adopt && !this.isFact(layoutId, f.label) && fields.find((x) => x.label.toLowerCase() === f.label.toLowerCase() && (x.type === 'secret') === (f.type === 'secret') && x.type !== 'asset' && !Object.values(map).includes(x.id));
        if (same) { map[f.key] = same.id; continue; }
        let label = f.label; for (let n = 2; used.has(label.toLowerCase()); n++) label = `${f.label} ${n}`;
        used.add(label.toLowerCase());
        const field: LayoutField = { id: newId('fld'), label, section: f.section, type: f.type, wide: f.type === 'rich' || f.type === 'textarea', expiry: f.type === 'date' && EXPIRES.test(label) };
        const at = fields.map((x) => x.section).lastIndexOf(f.section);
        fields.splice(at < 0 ? fields.length : at + 1, 0, field); map[f.key] = field.id;
      }
      const columns = !isNew ? null : JSON.stringify(fields.filter((f) => !f.wide && f.type !== 'secret').slice(0, 3).map((f) => f.label));
      run(db, 'UPDATE asset_layouts SET fields = ?, list_columns = COALESCE(?, list_columns), updated_at = ? WHERE id = ?', JSON.stringify(fields), columns, now, layoutId);
      run(db, 'INSERT INTO doc_layouts (integration_id, template_id, layout_id, fields) VALUES (?, ?, ?, ?) ON CONFLICT (integration_id, template_id) DO UPDATE SET fields = excluded.fields', this.integrationId, templateId, layoutId, JSON.stringify(map));
    }
    this.byTemplate.set(templateId, { layoutId, fields: map });
  }
}

interface ArticleRow { id: string; company_id: string | null; name: string; folder: string; html: string; archived: number; updated_at: string }
interface AssetRow { id: string; company_id: string | null; layout_id: string; name: string; archived_at: string | null; updated_at: string }
const article = (r: ArticleRow): LocalDoc => ({ id: r.id, type: 'article', name: r.name, company: r.company_id, archived: r.archived === 1, changedAt: r.updated_at, values: { name: r.name, folder: r.folder, html: r.html } });
const ROWS = 'SELECT field_id, heading, label, value, full, href, html FROM asset_fields WHERE asset_id = ? ORDER BY position';
function asset(db: DB, layouts: DocLayouts, r: AssetRow): LocalDoc | null {
  const l = layouts.forLayout(r.layout_id); if (!l) return null;
  const rows = new Map(all<FieldRow>(db, ROWS, r.id).map((x) => [x.field_id, x.html ?? x.value])), types = new Map(layoutFields(db, r.layout_id).fields.map((f) => [f.id, f.type]));
  // A secret goes only where values are encrypted, whatever an admin made of the field since.
  const fits = (k: string, id: string) => types.has(id) && (types.get(id) === 'secret') === isSecret(k) && (!isSecret(k) || layouts.secrets);
  return { id: r.id, type: 'asset', name: r.name, company: r.company_id, archived: r.archived_at !== null, changedAt: r.updated_at, templateId: l.templateId,
    values: { name: r.name, ...Object.fromEntries(Object.entries(l.fields).filter(([k, id]) => fits(k, id)).map(([k, id]) => [k, isSecret(k) ? decryptSecret(rows.get(id) ?? '') : rows.get(id) ?? ''])) } };
}

export function readDoc(db: DB, layouts: DocLayouts, type: DocRecord, id: string): LocalDoc | null {
  if (type === 'article') { const r = one<ArticleRow>(db, 'SELECT * FROM articles WHERE id = ?', id); return r ? article(r) : null; }
  const r = one<AssetRow>(db, 'SELECT * FROM assets WHERE id = ?', id);
  return r ? asset(db, layouts, r) : null;
}
/** What has no twin yet and is not archived. */
export function looseDocs(db: DB, layouts: DocLayouts): LocalDoc[] {
  const free = (type: string) => `NOT EXISTS (SELECT 1 FROM doc_links l WHERE l.record_type = '${type}' AND l.record_id = t.id)`;
  return [...all<ArticleRow>(db, `SELECT t.* FROM articles t WHERE t.archived = 0 AND ${free('article')} ORDER BY t.name`).map(article),
    ...all<AssetRow>(db, `SELECT t.* FROM assets t WHERE t.archived_at IS NULL AND t.layout_id IN (SELECT layout_id FROM doc_layouts WHERE template_id GLOB '[0-9]*') AND ${free('asset')} ORDER BY t.name`).map((r) => asset(db, layouts, r)).filter((d): d is LocalDoc => !!d)];
}

/** Creates the record for a document of the provider; its values follow with writeDoc. */
export function createDoc(db: DB, layouts: DocLayouts, kind: DocKind, company: string | null, name: string, templateId: string | undefined, by: string): { type: DocRecord; id: string } {
  const now = nowIso();
  if (kind === 'article') { const id = newId('kb'); run(db, "INSERT INTO articles (id, company_id, name, folder, html, \"public\", archived, created_at, updated_at, created_by) VALUES (?, ?, ?, '', '', 0, 0, ?, ?, NULL)", id, company, name, now, now); return { type: 'article', id }; }
  const id = newId('ast'), layoutId = layouts.of(templateId!)!.layoutId;
  run(db, 'INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', id, company, layoutId, name, now, now, by);
  return { type: 'asset', id };
}
/** Writes some values. Returns those that do not fit the type an admin gave the field, by key and name. */
export function writeDoc(db: DB, layouts: DocLayouts, type: DocRecord, id: string, values: Values, by: string): Map<string, string> {
  const now = nowIso(), bad = new Map<string, string>();
  if (type === 'article') {
    const r = one<ArticleRow>(db, 'SELECT * FROM articles WHERE id = ?', id)!;
    const html = values.html === undefined ? r.html : keepInlineImages(db, values.html, 'article', id, by);
    run(db, 'UPDATE articles SET name = ?, folder = ?, html = ?, updated_at = ? WHERE id = ?', values.name || r.name, values.folder ?? r.folder, html, now, id);
    return bad;
  }
  const r = one<AssetRow>(db, 'SELECT * FROM assets WHERE id = ?', id)!, layout = layoutFields(db, r.layout_id), map = layouts.forLayout(r.layout_id)!.fields, previous = all<FieldRow>(db, ROWS, id);
  const next = new Map(previous.filter((p) => p.field_id).map((p) => [p.field_id!, p.html ?? p.value])), secret = new Map<string, string>();
  const untouched = new Set(next.keys());
  for (const [k, v] of Object.entries(values)) {
    const field = layout.fields.find((f) => f.id === map[k]); if (!field || (field.type === 'secret') !== isSecret(k)) continue;
    if (isSecret(k)) { secret.set(field.id, v); untouched.delete(field.id); continue; }
    try { next.set(field.id, coerceFieldValue(field, v)); untouched.delete(field.id); } catch { bad.set(k, field.label); }
  }
  // A secret that is not named here stays as it is.
  storeFields(db, id, layout, layout.fields.filter((f) => (f.type === 'secret' ? secret : next).has(f.id)).map((f) => ({ fieldId: f.id, value: (f.type === 'secret' ? secret : next).get(f.id)! })), previous, untouched);
  run(db, 'UPDATE assets SET name = ?, updated_at = ?, updated_by = ? WHERE id = ?', values.name || r.name, now, by, id);
  return bad;
}
export function archiveDoc(db: DB, type: DocRecord, id: string, on: boolean): void {
  if (type === 'article') run(db, 'UPDATE articles SET archived = ?, updated_at = ? WHERE id = ?', on ? 1 : 0, nowIso(), id);
  else run(db, 'UPDATE assets SET archived_at = ? WHERE id = ?', on ? nowIso() : null, id);
}
