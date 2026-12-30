/* The documentation of NinjaOne: articles of its knowledge base, and organization documents (Apps & Services), which
   follow a template. Everything a person sees as text goes both ways. Encrypted fields, one-time passwords, files and
   links to other things in NinjaOne are not read: Atlas shows assets to every user, and those have no text. */
import type { DocKind } from '../doc-links.js';
import type { Template, TemplateField } from '../doc-records.js';
import type { Provider, Remote } from '../doc-sync.js';
import type { Values } from '../doc-merge.js';
import { rows } from '../http.js';
import { ConnectError, type ConnectContext } from '../types.js';
import { customValue } from './ninjaone.js';
import { get, write } from './ninjaone-api.js';
import type { Row } from './paging.js';

type Type = TemplateField['type'];
/** NinjaOne's type -> ours. What is not here is not read. */
const TYPES: Record<string, Type> = {
  TEXT: 'text', IDENTIFIER: 'text', IP_ADDRESS: 'text', TIME: 'text', HEALTH_STATUS: 'text', DATE_TIME: 'text', MONETARY: 'text', DROPDOWN: 'text', MULTI_SELECT: 'text',
  TEXT_MULTILINE: 'textarea', NUMERIC: 'number', DECIMAL: 'number', DATE: 'date', CHECKBOX: 'checkbox', URL: 'url', EMAIL: 'email', PHONE: 'phone', WYSIWYG: 'rich',
};
/** Read, but not written: how NinjaOne wants these is not documented. */
const READ_ONLY = new Set(['IDENTIFIER', 'TIME', 'HEALTH_STATUS', 'DATE_TIME', 'MONETARY']);
interface Field { fieldName?: string; fieldLabel?: string; fieldType?: string; fieldApiPermission?: string; uiElementType?: string; uiElementName?: string; uiElementValue?: string; fieldContent?: { values?: { id?: string; name?: string }[] } }
interface Choices { name: string; type: string; values: { id?: string; name?: string }[] }

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));
export const toTemplate = (t: Row): Template => {
  let section: string | null = null; const fields: TemplateField[] = [];
  for (const f of (t.fields ?? []) as Field[]) {
    if (f.uiElementType) { if (f.uiElementType === 'TITLE') section = f.uiElementValue || f.uiElementName || section; continue; }
    const type = TYPES[f.fieldType ?? ''], may = f.fieldApiPermission;
    if (!type || !f.fieldName || may === 'NONE' || may === 'WRITE_ONLY') continue;
    fields.push({ key: `f:${f.fieldName}`, label: (f.fieldLabel || f.fieldName).trim(), section, type, fixed: READ_ONLY.has(f.fieldType!) || may === 'READ_ONLY' });
  }
  return { id: String(t.id), name: text(t.name).trim() || `Template ${t.id}`, description: text(t.description), fields };
};
/** Formatted text comes as {html, text}. */
const htmlOf = (v: unknown): string => (v && typeof v === 'object' ? text((v as { html?: unknown }).html ?? (v as { text?: unknown }).text) : text(v));

/** The folder out of "Folder 1|Folder 2" or "/Folder 1/Folder 2/Title". */
export function folderOf(path: unknown, title: string): string {
  const p = text(path).trim(); if (!p) return '';
  const parts = p.split(p.includes('|') ? '|' : '/').map((s) => s.trim()).filter(Boolean);
  if (parts[parts.length - 1] === title) parts.pop();
  return parts.join(' / ').slice(0, 200);
}
const pathOf = (folder: string) => folder.split(' / ').map((s) => s.trim()).filter(Boolean).join('|');

export function ninjaDocs(ctx: ConnectContext): Provider {
  const choices = new Map<string, Map<string, Choices>>(), fixed = new Map<string, Set<string>>(); // by template
  const toArticle = (a: Row, global: boolean): Remote => {
    const name = text(a.name), body = a.content as { html?: string; text?: string } | null | undefined;
    const values: Values = { name, ...(a.path === undefined ? {} : { folder: folderOf(a.path, name) }) };
    if (body && (body.html !== undefined || body.text !== undefined)) values.html = body.html ?? htmlOf(body.text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>');
    return { kind: 'article', id: String(a.id), source: global ? 'global' : String(a.organizationId), name, revision: text(a.updateTime), archived: a.isArchived === true, values };
  };
  const toDocument = (d: Row): Remote => {
    const known = choices.get(String(d.documentTemplateId)), values: Values = { name: text(d.documentName) };
    for (const k of known?.keys() ?? []) values[`f:${k}`] = '';
    for (const f of ((d.fields ?? d.updatedFields ?? []) as { name: string; value: unknown }[])) {
      const c = known?.get(f.name); if (!c) continue;
      values[`f:${f.name}`] = c.type === 'WYSIWYG' ? htmlOf(f.value) : customValue({ name: f.name, type: c.type, content: { values: c.values } }, f.value);
    }
    return { kind: 'document', id: String(d.documentId), source: String(d.organizationId), template: String(d.documentTemplateId), name: text(d.documentName), revision: text(d.documentUpdateTime), archived: false, values };
  };
  const toValue = (templateId: string, key: string, v: string): unknown => {
    const c = choices.get(templateId)!.get(key.slice(2))!;
    const pick = (name: string) => { const hit = c.values.find((o) => o.name?.trim().toLowerCase() === name.trim().toLowerCase()); if (!hit) throw new ConnectError(`“${name}” is not one of the choices of this field in NinjaOne`, 400); return hit.id; };
    if (c.type === 'WYSIWYG') return { html: v };
    if (v === '') return null;
    if (c.type === 'CHECKBOX') return v === 'Yes';
    if (c.type === 'NUMERIC' || c.type === 'DECIMAL') return Number(v);
    if (c.type === 'DATE') return Date.parse(`${v.slice(0, 10)}T00:00:00Z`);
    if (c.type === 'DROPDOWN') return pick(v);
    if (c.type === 'MULTI_SELECT') return v.split(',').map((x) => x.trim()).filter(Boolean).map(pick);
    return v;
  };
  const fieldsFor = (templateId: string, values: Values) => Object.fromEntries(Object.entries(values).filter(([k]) => k.startsWith('f:')).map(([k, v]) => [k.slice(2), toValue(templateId, k, v)]));
  const first = (answer: unknown): Row => { const r = (Array.isArray(answer) ? answer[0] : answer) as Row | undefined; if (!r) throw new ConnectError('NinjaOne did not say what it saved'); return r; };
  const org = (source: string) => (source === 'global' ? {} : { organizationId: Number(source) });

  const provider: Provider = {
    name: 'NinjaOne',
    async read(sources, global) {
      const ids = sources.join(','), found: Remote[] = [], own = new Set(sources); let files = 0;
      const templates = rows(await get(ctx, '/v2/document-templates')).filter((t) => t.archived !== true);
      for (const t of templates) {
        const fields = toTemplate(t).fields, readable = new Set(fields.map((f) => f.key));
        fixed.set(String(t.id), new Set(fields.filter((f) => f.fixed).map((f) => f.key)));
        choices.set(String(t.id), new Map(((t.fields ?? []) as Field[]).filter((f) => readable.has(`f:${f.fieldName}`)).map((f) => [f.fieldName!, { name: f.fieldName!, type: f.fieldType!, values: f.fieldContent?.values ?? [] }])));
      }
      const articles = [...(global ? rows(await get(ctx, '/v2/knowledgebase/global/articles')).map((a) => [a, true] as const) : []),
        ...(ids ? rows(await get(ctx, '/v2/knowledgebase/organization/articles', { organizationIds: ids })).filter((a) => own.has(String(a.organizationId))).map((a) => [a, false] as const) : [])];
      for (const [a, g] of articles) { if (a.isNinjaArticle === false) files++; else if (a.isArchived !== true) found.push(toArticle(a, g)); }
      if (ids) for (const d of rows(await get(ctx, '/v2/organization/documents', { organizationIds: ids }))) if (own.has(String(d.organizationId)) && choices.has(String(d.documentTemplateId))) found.push(toDocument(d));
      const used = new Set(found.map((f) => f.template));
      return { found, files, templates: templates.map(toTemplate).filter((t) => used.has(t.id)) };
    },
    fixed: (r) => fixed.get(r.template ?? '') ?? new Set<string>(),
    async one(kind: DocKind, id, source) {
      if (kind === 'document') {
        if (!choices.size) await provider.read([], false);
        const d = rows(await get(ctx, `/v2/organization/${source}/documents`)).find((x) => String(x.documentId) === id);
        return d ? toDocument(d) : null;
      }
      const a = (await get(ctx, source === 'global' ? `/v2/knowledgebase/global/article/${id}` : `/v2/knowledgebase/article/${id}`).catch((e: ConnectError) => { if (e.status === 404) return null; throw e; })) as Row | null;
      return a ? toArticle(a, source === 'global') : null;
    },
    async change(r, values) {
      if (r.kind === 'document') {
        const fields = fieldsFor(r.template!, values);
        await write(ctx, 'PATCH', '/v2/organization/documents', [{ documentId: Number(r.id), ...(values.name === undefined ? {} : { documentName: values.name }), ...(Object.keys(fields).length ? { fields } : {}) }]);
      } else {
        if (values.name !== undefined || values.html !== undefined) await write(ctx, 'PATCH', '/v2/knowledgebase/articles', [{ id: Number(r.id), ...(values.name === undefined ? {} : { name: values.name }), ...(values.html === undefined ? {} : { content: { html: values.html } }) }]);
        if (values.folder !== undefined) {
          const f = (await get(ctx, '/v2/knowledgebase/folder', { folderPath: pathOf(values.folder) || undefined, ...org(r.source) }).catch((e: ConnectError) => { if (e.status === 404) return null; throw e; })) as { id?: number } | null;
          if (!f?.id) throw new ConnectError(`NinjaOne has no folder “${values.folder || 'at the top'}”. Create it there, and the article moves with the next sync`, 404);
          await write(ctx, 'PATCH', '/v2/knowledgebase/folders/move', { folderIds: [], documentIds: [Number(r.id)], destinationFolderId: f.id });
        }
      }
      return (await provider.one(r.kind, r.id, r.source)) ?? { ...r, values: { ...r.values, ...values } };
    },
    async create(kind, source, template, values) {
      if (kind === 'document') {
        const fields = fieldsFor(template!, Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '')));
        const made = first(await write(ctx, 'POST', '/v2/organization/documents', [{ documentName: values.name, documentTemplateId: Number(template), organizationId: Number(source), fields }]));
        return (await provider.one(kind, String(made.documentId), source)) ?? { ...toDocument({ ...made, organizationId: source, documentTemplateId: template }), values };
      }
      const made = first(await write(ctx, 'POST', '/v2/knowledgebase/articles', [{ name: values.name, ...org(source), ...(pathOf(values.folder ?? '') ? { destinationFolderPath: pathOf(values.folder ?? '') } : {}), content: { html: values.html ?? '' } }]));
      return (await provider.one(kind, String(made.id), source)) ?? { ...toArticle(made, source === 'global'), values };
    },
    async archive(kind, id, on) {
      const what = on ? 'archive' : 'restore';
      await write(ctx, 'POST', kind === 'article' ? `/v2/knowledgebase/articles/${what}` : `/v2/organization/documents/${what}`, [Number(id)]);
    },
    async pictures(r) {
      const got = await get(ctx, r.kind === 'article' ? `/v2/knowledgebase/article/${r.id}/signed-urls` : `/v2/organization/document/${r.id}/signed-urls`).catch(() => null);
      const out = new Map<string, string>(); // whatever names a picture -> a fresh address
      const walk = (v: unknown, key = '') => {
        if (typeof v === 'string' && /^https:\/\//.test(v)) { out.set(v.split('?')[0]!, v); if (key) out.set(key, v); }
        else if (Array.isArray(v)) v.forEach((x) => walk(x));
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k === 'url' || k === 'signedUrl' ? text((v as Row).contentId) : k);
      };
      walk(got); return out;
    },
  };
  return provider;
}
