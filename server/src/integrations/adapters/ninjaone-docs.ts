/* The documentation of NinjaOne: articles of its knowledge base, and organization documents (Apps & Services), which
   follow a template; and the custom fields of devices, organizations and locations. Everything a person sees as text goes
   both ways. Passwords and one-time password keys only when the connection says so, and only through a person who signed
   in (ninjaone-user.ts). Files and links to other things in NinjaOne have no text and stay there. */
import { templatesLeftOut, type DocKind } from '../doc-links.js';
import type { Template, TemplateField } from '../doc-records.js';
import { CUSTOM } from '../doc-records.js';
import type { FieldReport, Provider, Remote } from '../doc-sync.js';
import { isSecret, type Values } from '../doc-merge.js';
import { rows } from '../http.js';
import { ConnectError, type ConnectContext } from '../types.js';
import { customValue, isSecretType } from './ninjaone.js';
import { asUser, get, list, report, write } from './ninjaone-api.js';
import type { Row } from './paging.js';

type Type = TemplateField['type'];
/** NinjaOne's type -> ours. What is not here is not read. */
const TYPES: Record<string, Type> = {
  TEXT: 'text', IDENTIFIER: 'text', IP_ADDRESS: 'text', TIME: 'text', HEALTH_STATUS: 'text', DATE_TIME: 'text', MONETARY: 'text', DROPDOWN: 'text', MULTI_SELECT: 'text',
  TEXT_MULTILINE: 'textarea', NUMERIC: 'number', DECIMAL: 'number', DATE: 'date', CHECKBOX: 'checkbox', URL: 'url', EMAIL: 'email', PHONE: 'phone', WYSIWYG: 'rich',
};
/** Read, but not written: how NinjaOne wants these is not documented. MONETARY is (a number), but here it is text people may write a currency in. */
const READ_ONLY = new Set(['IDENTIFIER', 'TIME', 'HEALTH_STATUS', 'DATE_TIME', 'MONETARY']);
interface Field { fieldName?: string; fieldLabel?: string; fieldType?: string; fieldApiPermission?: string; uiElementType?: string; uiElementName?: string; uiElementValue?: string; fieldContent?: { values?: { id?: string; name?: string }[] } }
interface Choices { name: string; type: string; values: { id?: string; name?: string }[] }

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));
/** NinjaOne answers dots where somebody may not see a password. That is not a password. */
export const masked = (v: unknown) => typeof v === 'string' && /^[*•●]{3,}$/.test(v.trim());
export const toTemplate = (t: Row, secrets = false): Template => {
  let section: string | null = null; const fields: TemplateField[] = [];
  for (const f of (t.fields ?? []) as Field[]) {
    if (f.uiElementType) { if (f.uiElementType === 'TITLE') section = f.uiElementValue || f.uiElementName || section; continue; }
    const type = TYPES[f.fieldType ?? ''], may = f.fieldApiPermission;
    if (!f.fieldName || may === 'NONE' || may === 'WRITE_ONLY') continue;
    if (secrets && isSecretType(f.fieldType)) fields.push({ key: `s:${f.fieldName}`, label: (f.fieldLabel || f.fieldName).trim(), section, type: 'secret', fixed: may === 'READ_ONLY' });
    if (!type) continue;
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

const liveTemplates = async (ctx: ConnectContext) => rows(await get(ctx, '/v2/document-templates')).filter((t) => t.archived !== true);
/** The templates to choose from, with how many documents these organizations have of each. */
export async function templateList(ctx: ConnectContext, sources: string[]): Promise<{ id: string; name: string; documents: number }[]> {
  const [templates, documents] = await Promise.all([liveTemplates(ctx), sources.length ? get(ctx, '/v2/organization/documents', { organizationIds: sources.join(',') }).then((r) => rows(r)) : []]), own = new Set(sources), count = new Map<string, number>();
  for (const d of documents) if (own.has(String(d.organizationId))) { const t = String(d.documentTemplateId); count.set(t, (count.get(t) ?? 0) + 1); }
  return templates.map((t) => ({ id: String(t.id), name: toTemplate(t).name, documents: count.get(String(t.id)) ?? 0 })).sort((a, b) => b.documents - a.documents || a.name.localeCompare(b.name));
}

/** The same with their fields, for deciding where each one goes. */
export async function templatesWithFields(ctx: ConnectContext, sources: string[], secrets: boolean): Promise<(Template & { documents: number })[]> {
  const not = templatesLeftOut(ctx.config), [all, count] = await Promise.all([liveTemplates(ctx), templateList(ctx, sources)]);
  return all.filter((t) => !not.has(String(t.id))).map((t) => ({ ...toTemplate(t, secrets), documents: count.find((c) => c.id === String(t.id))?.documents ?? 0 })).sort((a, b) => a.name.localeCompare(b.name));
}

type User = (fresh?: boolean) => Promise<string>;
/** `user`: the token of the person whose rights passwords are read with; null when they stay out. */
export function ninjaDocs(ctx: ConnectContext, user: User | null = null): Provider {
  let trouble = '';
  const say = (e: unknown) => { trouble ||= `passwords left out: ${((e as Error).message).replace(/[(),]/g, '')}`; };
  const choices = new Map<string, Map<string, Choices>>(), fixed = new Map<string, Set<string>>(); // by template
  const toArticle = (a: Row, global: boolean): Remote => {
    const name = text(a.name), body = a.content as { html?: string; text?: string } | null | undefined;
    const values: Values = { name, ...(a.path === undefined ? {} : { folder: folderOf(a.path, name) }) };
    if (body && (body.html !== undefined || body.text !== undefined)) values.html = body.html ?? htmlOf(body.text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>');
    return { kind: 'article', id: String(a.id), source: global ? 'global' : String(a.organizationId), name, revision: text(a.updateTime), archived: a.isArchived === true, values };
  };
  const toDocument = (d: Row): Remote => {
    const known = choices.get(String(d.documentTemplateId)), values: Values = { name: text(d.documentName) };
    for (const [k, c] of known ?? []) if (!isSecretType(c.type)) values[`f:${k}`] = '';
    for (const f of ((d.fields ?? d.updatedFields ?? []) as { name: string; value: unknown }[])) {
      const c = known?.get(f.name); if (!c || isSecretType(c.type)) continue;
      values[`f:${f.name}`] = c.type === 'WYSIWYG' ? htmlOf(f.value) : customValue({ name: f.name, type: c.type, content: { values: c.values } }, f.value);
    }
    return { kind: 'document', id: String(d.documentId), source: String(d.organizationId), template: String(d.documentTemplateId), name: text(d.documentName), revision: text(d.documentUpdateTime), archived: false, values };
  };
  /** The passwords of documents, as the person sees them. A document they cannot see keeps what it has. */
  const withSecrets = async (found: Remote[], path: string, query: Record<string, string> = {}) => {
    const need = found.filter((r) => [...(choices.get(r.template ?? '')?.values() ?? [])].some((c) => isSecretType(c.type)));
    if (!user || !need.length) return;
    try {
      const seen = new Map(rows(await asUser(ctx, user, path, { query })).map((d) => [String(d.documentId), (d.fields ?? []) as { name: string; value: unknown }[]]));
      for (const r of need) { const fields = seen.get(r.id); if (fields) for (const c of choices.get(r.template!)!.values()) if (isSecretType(c.type)) take(r.values, c.name, fields.find((f) => f.name === c.name)?.value); }
    } catch (e) { say(e); }
  };
  const take = (values: Values, name: string, v: unknown) => { if (masked(v)) say(new Error('NinjaOne shows only dots to the person who signed in')); else values[`s:${name}`] = text(v); };
  /** Passwords are written by the person, everything else by the API app. */
  const split = (values: Values): [Values, Values] => [Object.fromEntries(Object.entries(values).filter(([k]) => !isSecret(k))), Object.fromEntries(Object.entries(values).filter(([k]) => isSecret(k)))];
  const plain = (secrets: Values) => Object.fromEntries(Object.entries(secrets).map(([k, v]) => [k.slice(2), v || null]));
  const byPerson = async (path: string, body: unknown) => { if (!user) throw new ConnectError('Passwords are not part of this sync', 403); return await asUser(ctx, user, path, { method: 'PATCH', body }); };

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
      const ids = sources.join(','), found: Remote[] = [], own = new Set(sources), not = templatesLeftOut(ctx.config), left = new Set<string>(); let files = 0;
      const templates = (await liveTemplates(ctx)).filter((t) => !not.has(String(t.id)));
      for (const t of templates) {
        const fields = toTemplate(t, !!user).fields, readable = new Set(fields.map((f) => f.key));
        fixed.set(String(t.id), new Set(fields.filter((f) => f.fixed).map((f) => f.key)));
        choices.set(String(t.id), new Map(((t.fields ?? []) as Field[]).filter((f) => readable.has(`f:${f.fieldName}`) || readable.has(`s:${f.fieldName}`)).map((f) => [f.fieldName!, { name: f.fieldName!, type: f.fieldType!, values: f.fieldContent?.values ?? [] }])));
      }
      const articles = [...(global ? rows(await get(ctx, '/v2/knowledgebase/global/articles')).map((a) => [a, true] as const) : []),
        ...(ids ? rows(await get(ctx, '/v2/knowledgebase/organization/articles', { organizationIds: ids })).filter((a) => own.has(String(a.organizationId))).map((a) => [a, false] as const) : [])];
      for (const [a, g] of articles) { if (a.isNinjaArticle === false) files++; else if (a.isArchived !== true) found.push(toArticle(a, g)); }
      if (ids) for (const d of rows(await get(ctx, '/v2/organization/documents', { organizationIds: ids }))) {
        if (not.has(String(d.documentTemplateId))) left.add(String(d.documentId)); else if (own.has(String(d.organizationId)) && choices.has(String(d.documentTemplateId))) found.push(toDocument(d));
      }
      await withSecrets(found.filter((f) => f.kind === 'document'), '/v2/organization/documents', { organizationIds: ids });
      return { found, files, left, templates: templates.map((t) => toTemplate(t, !!user)) };
    },
    fixed: (r) => fixed.get(r.template ?? '') ?? new Set<string>(),
    part: (r) => (r.kind === 'article' ? null : new Set(['name', ...[...(choices.get(r.template ?? '')?.values() ?? [])].map((c) => `${isSecretType(c.type) ? 's' : 'f'}:${c.name}`)])),
    async one(kind: DocKind, id, source) {
      if (kind === 'document') {
        if (!choices.size) await provider.read([], false);
        const d = rows(await get(ctx, `/v2/organization/${source}/documents`)).find((x) => String(x.documentId) === id);
        if (!d) return null;
        const r = toDocument(d); await withSecrets([r], `/v2/organization/${source}/documents`); return r;
      }
      if (kind === 'fields') return await oneEntity(id);
      const a = (await get(ctx, source === 'global' ? `/v2/knowledgebase/global/article/${id}` : `/v2/knowledgebase/article/${id}`).catch((e: ConnectError) => { if (e.status === 404) return null; throw e; })) as Row | null;
      return a ? toArticle(a, source === 'global') : null;
    },
    async change(r, values) {
      if (r.kind === 'fields') return await changeEntity(r, values);
      if (r.kind === 'document') {
        const [open, secret] = split(values), fields = fieldsFor(r.template!, open);
        if (Object.keys(open).length) await write(ctx, 'PATCH', '/v2/organization/documents', [{ documentId: Number(r.id), ...(values.name === undefined ? {} : { documentName: values.name }), ...(Object.keys(fields).length ? { fields } : {}) }]);
        if (Object.keys(secret).length) await byPerson('/v2/organization/documents', [{ documentId: Number(r.id), fields: plain(secret) }]);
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
        const [open, secret] = split(Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''))), fields = fieldsFor(template!, open);
        const made = first(await write(ctx, 'POST', '/v2/organization/documents', [{ documentName: values.name, documentTemplateId: Number(template), organizationId: Number(source), fields }]));
        // The document is there now. Without its password it is said, not made a second time.
        if (Object.keys(secret).length) await byPerson('/v2/organization/documents', [{ documentId: Number(made.documentId), fields: plain(secret) }]).catch(say);
        return (await provider.one(kind, String(made.documentId), source)) ?? { ...toDocument({ ...made, organizationId: source, documentTemplateId: template }), values: { ...values, ...Object.fromEntries(Object.keys(secret).map((k) => [k, ''])) } };
      }
      const made = first(await write(ctx, 'POST', '/v2/knowledgebase/articles', [{ name: values.name, ...org(source), ...(pathOf(values.folder ?? '') ? { destinationFolderPath: pathOf(values.folder ?? '') } : {}), content: { html: values.html ?? '' } }]));
      return (await provider.one(kind, String(made.id), source)) ?? { ...toArticle(made, source === 'global'), values };
    },
    async archive(kind, id, on) {
      const what = on ? 'archive' : 'restore';
      await write(ctx, 'POST', kind === 'article' ? `/v2/knowledgebase/articles/${what}` : `/v2/organization/documents/${what}`, [Number(id)]);
    },
    trouble: () => trouble,
    fields: (names) => readFields(names),
    async pictures(r) {
      if (r.kind === 'fields') return new Map();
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
  /* ---------- custom fields ---------- */
  const SCOPES = { NODE: 'node', ORGANIZATION: 'organization', LOCATION: 'location' } as const;
  type Scope = (typeof SCOPES)[keyof typeof SCOPES];
  let known: CustomField[] = [];
  const defined = new Map<Scope, string>(); // the names that were read, so that one entity can be read again
  const define = async (names: string[]): Promise<FieldReport['fields']> => {
    const out: FieldReport['fields'] = { node: [], organization: [], location: [] }, wanted = new Set(names.map((n) => n.toLowerCase()));
    known = customFieldList(await get(ctx, '/v2/device-custom-fields', { scopes: 'all' }));
    const all = known.filter((f) => wanted.has(f.name.toLowerCase()) || wanted.has(f.label.toLowerCase()));
    for (const s of Object.values(SCOPES)) {
      const mine = all.filter((f) => f.scopes.includes(s) && f.readable && (f.secret ? !!user : !!TYPES[f.type]));
      choices.set(s, new Map(mine.map((f) => [f.name, { name: f.name, type: f.type, values: f.values }])));
      out[s] = mine.map((f) => ({ key: `${f.secret ? 's' : 'f'}:${f.name}`, label: f.label, section: s === 'node' ? CUSTOM : null, type: f.secret ? 'secret' : TYPES[f.type]!, fixed: !f.writable }));
      fixed.set(s, new Set(out[s].filter((f) => f.fixed).map((f) => f.key))); defined.set(s, names.join(','));
    }
    return out;
  };
  const openValues = (s: Scope, fields: Row): Values => Object.fromEntries([...choices.get(s)!.values()].filter((c) => !isSecretType(c.type)).map((c) => [`f:${c.name}`, c.type === 'WYSIWYG' ? htmlOf(fields[c.name]) : customValue({ name: c.name, type: c.type, content: { values: c.values } }, fields[c.name])]));
  const secretsOf = (s: Scope) => [...choices.get(s)!.values()].filter((c) => isSecretType(c.type));

  async function readFields(names: string[]): Promise<FieldReport> {
    const fields = await define(names), used = (Object.keys(fields) as Scope[]).filter((s) => fields[s].length), values: FieldReport['values'] = new Map();
    const scopes = used.map((s) => s.toUpperCase()).join(',');
    const query = (f: TemplateField[]) => ({ fields: [...new Set(f.map((x) => x.key.slice(2)))].join(','), scopes }), every = used.flatMap((s) => fields[s]), secret = every.filter((f) => isSecret(f.key)), open = every.filter((f) => !isSecret(f.key));
    const scopeOf = (r: Row) => SCOPES[String(r.scope) as keyof typeof SCOPES];
    if (open.length) for (const r of await report(ctx, '/v2/queries/scoped-custom-fields', query(open))) { const s = scopeOf(r); if (s) values.set(`${s}:${r.entityId}`, openValues(s, (r.fields ?? {}) as Row)); }
    if (secret.length && user) try {
      for (const r of await report(ctx, '/v2/queries/scoped-custom-fields', { ...query(secret), showSecureValues: 'true' }, (c, path, q) => asUser(c, user, path, { query: q }))) {
        const s = scopeOf(r); if (!s) continue;
        const id = `${s}:${r.entityId}`, mine = values.get(id) ?? openValues(s, {}); values.set(id, mine);
        // A name that is missing says nothing here: it may be empty, or not for this person.
        for (const c of secretsOf(s)) if (c.name in ((r.fields ?? {}) as Row)) take(mine, c.name, (r.fields as Row)[c.name]);
      }
    } catch (e) { say(e); }
    const organizations = fields.organization.length ? (await list(ctx, '/v2/organizations')).map((o) => ({ id: String(o.id), name: text(o.name) })) : [];
    const locations = fields.location.length ? (await list(ctx, '/v2/locations')).map((l) => ({ id: String(l.id), name: text(l.name), source: String(l.organizationId) })) : [];
    const devices = new Map(fields.node.length ? (await list(ctx, '/v2/devices')).map((d) => [String(d.id), String(d.organizationId)]) : []);
    return { fields, known, values, organizations, locations, devices };
  }
  async function oneEntity(id: string): Promise<Remote | null> {
    const source = await homeOf(ctx, id); if (!source) return null;
    const s = id.split(':')[0] as Scope; if (!defined.has(s)) await define(String(ctx.config.customFields ?? '').split(',').map((x) => x.trim()).filter(Boolean));
    const got = (await get(ctx, pathFor(id, source)).catch((e: ConnectError) => { if (e.status === 404) return null; throw e; })) as Row | null;
    if (!got) return null;
    const values = openValues(s, got);
    if (user && secretsOf(s).length) try { const seen = (await asUser(ctx, user, pathFor(id, source))) as Row; for (const c of secretsOf(s)) take(values, c.name, seen[c.name]); } catch (e) { say(e); }
    return { kind: 'fields', id, source, template: s, name: '', revision: '', archived: false, values };
  }
  async function changeEntity(r: Remote, values: Values): Promise<Remote> {
    const s = r.id.split(':')[0]!, [open, secret] = split(values);
    if (Object.keys(open).length) await write(ctx, 'PATCH', pathFor(r.id, r.source), fieldsFor(s, open));
    if (Object.keys(secret).length) await byPerson(pathFor(r.id, r.source), plain(secret));
    return (await oneEntity(r.id)) ?? { ...r, values: { ...r.values, ...values } };
  }
  return provider;
}

/** The custom fields of "node:12", "organization:3" or "location:4". */
export const pathFor = (id: string, source: string) => { const [scope, n] = id.split(':'); return scope === 'node' ? `/v2/device/${n}/custom-fields` : scope === 'organization' ? `/v2/organization/${n}/custom-fields` : `/v2/organization/${source}/location/${n}/custom-fields`; };

export type Locations = () => Promise<Row[]>;
/** Every location, asked for once, however often it is needed. */
export const allLocations = (ctx: ConnectContext): Locations => { let read: Promise<Row[]> | undefined; return async () => (read ??= list(ctx, '/v2/locations')); };
/** The organization a device or a location is in right now; what Atlas remembers may be older. null: it is gone. */
export async function homeOf(ctx: ConnectContext, id: string, locations = allLocations(ctx)): Promise<string | null> {
  const [scope, n] = id.split(':');
  if (scope === 'organization') return n!;
  const at = scope === 'location' ? (await locations()).find((l) => String(l.id) === n) : (await get(ctx, `/v2/device/${n}`).catch((e: ConnectError) => { if (e.status === 404) return null; throw e; })) as Row | null;
  return at?.organizationId === undefined || at.organizationId === null ? null : String(at.organizationId);
}

export interface CustomField { name: string; label: string; type: string; scopes: string[]; secret: boolean; readable: boolean; writable: boolean; /** Scripts may read it. */ script: boolean; values: { id?: string; name?: string }[] }
/** The custom fields NinjaOne has, for choosing among them. */
export function customFieldList(answer: unknown): CustomField[] {
  return rows(answer).filter((f) => f.name && (!f.entityType || f.entityType === 'NODE')).map((f) => {
    const may = text(f.apiPermission) || 'READ_WRITE', type = text(f.type), scopes = ((f.definitionScope ?? ['NODE']) as string[]).map((s) => s.toLowerCase()).filter((s) => ['node', 'organization', 'location'].includes(s));
    return { name: text(f.name), label: (text(f.label) || text(f.name)).trim(), type, scopes, secret: isSecretType(type), readable: may === 'READ_ONLY' || may === 'READ_WRITE', writable: may === 'READ_WRITE' && !READ_ONLY.has(type), script: !/^(NONE|WRITE_ONLY)$/.test(text(f.scriptPermission)), values: ((f.content as { values?: CustomField['values'] } | undefined)?.values ?? []) };
  }).filter((f) => f.scopes.length && (f.secret || TYPES[f.type]));
}
