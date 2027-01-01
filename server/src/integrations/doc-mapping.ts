/* Which layout the documents of a template go to, and which of its fields is which. Atlas decides by the names; an
   administrator can decide instead, in the page or through the assistant. doc-records.ts carries it out. */
import { all, one, run, tx, type DB } from '../db.js';
import { ApiError } from '../http.js';
import type { FieldType, LayoutField } from '../lib/asset-fields.js';
import { mapSeq } from '../lib/seq.js';
import { fingerprint } from '../slices/crypto.js';
import type { Template, TemplateField } from './doc-records.js';

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/* ---------- which layout ---------- */

/** Usual names of a template, and the layout Atlas has for them. The last one: onto the machine itself, when Atlas knows it. */
const KNOWN: [RegExp, string, boolean?][] = [
  [/^(printers?|printing)$/, 'printing'], [/^(applications?|apps?|software|line of business( apps?)?)$/, 'applications'], [/^(isps?|internet|wan|internet (service )?providers?|circuits?)$/, 'isp-wan-circuits'],
  [/^(file ?shares?|shares|file sharing|shared folders)$/, 'file-sharing'], [/^(networks?|lans?|vlans?)$/, 'lan'], [/^(domains?|active directory|ad|identity)$/, 'active-directory-identity'],
  [/^servers?$/, 'computer-assets', true], [/^(workstations?|computers?|laptops?|pcs?)$/, 'computer-assets', true], [/^(virtuali[sz]ation|hypervisors?|hyper ?v|vmware|virtual hosts?)$/, 'hyper-visor', true],
  [/^firewalls?$/, 'firewalls', true], [/^switch(es)?$/, 'switches', true], [/^nas$/, 'nas', true], [/^(backups?|bcdr)$/, 'backup'], [/^e ?mails?$/, 'email'], [/^(phone systems?|voip|phones?)$/, 'phone-systems-voip'],
  [/^vendors?$/, 'vendors'], [/^licen[sc](es?|ing)$/, 'licenses'], [/^(security )?cameras?$/, 'security-cameras'], [/^databases?$/, 'databases'],
];
/** Those Atlas has no layout for, with a better name and place than the template gives. */
const OWN: [RegExp, { name?: string; category: string; icon: string }][] = [
  [/^(wireless|wi ?fi|ssids?|(wireless|wi ?fi) networks?)$/, { name: 'Wi-Fi Networks', category: 'Network', icon: 'wireless' }], [/^vpns?$/, { category: 'Network', icon: 'lan' }], [/^(overview|organization details|location details)$/, { category: 'Business', icon: 'file' }],
];
export interface Place { layoutId: string | null; device: boolean; name: string; category: string; icon: string }
/** `layouts`: those that were not made for a template. */
export function suggest(template: string, layouts: { id: string; name: string }[]): Place {
  const n = words(template), own = OWN.find(([re]) => re.test(n))?.[1], place = { layoutId: null, device: false, name: template, category: 'Services', icon: 'file', ...own };
  if (own) return place;
  const known = KNOWN.find(([re, id]) => re.test(n) && layouts.some((l) => l.id === id)), same = layouts.find((l) => words(l.name) === n);
  return known ? { ...place, layoutId: known[1], device: !!known[2] } : same ? { ...place, layoutId: same.id } : place;
}

/* ---------- which field ---------- */

/** A field that holds a password by its name, although the provider keeps it as ordinary text. */
export function looksSecret(label: string, type: FieldType): boolean {
  if (!['text', 'textarea', 'number'].includes(type)) return false;
  const n = words(label);
  return /\b(password|passwd|passphrase|passcode|pwd|psk|pin|secret|credentials?|pre ?shared( key)?|(wi ?fi|wpa2?|security|encryption|network|api|private|admin) key|access token|api token)\b/.test(n) && !/\b(polic(y|ies)|expir\w*|manager|length|age|changed|last|location|hint|type|url|link)\b/.test(n);
}
/** Whether a field here can hold what a field there has, and give it back unchanged. */
export const holds = (from: FieldType, to: FieldType) => to !== 'asset' && (from === 'secret') === (to === 'secret') && (from === to || (from === 'rich' ? false : ['text', 'textarea', 'list', 'rich'].includes(to)));

const SAME = [['ip address', 'ip addres', 'ip'], ['make model', 'model'], ['drivers path', 'print drivers path', 'driver path'], ['circuit type', 'connection', 'connection type'], ['bandwidth', 'speed'], ['gateway', 'lan gateway', 'public gateway', 'default gateway'], ['subnet', 'lan subnet'], ['dhcp range', 'dhcp', 'dhcp scope'], ['server host', 'server'], ['share path', 'path'], ['platform', 'virtualization technology'], ['notes', 'virtualization notes', 'comments', 'description notes']];
/** The fields with the same name, then those that mean the same. Each one is used once. */
export function pairFields(fields: TemplateField[], here: LayoutField[]): Record<string, string> {
  const out: Record<string, string> = {}, free = new Set(here);
  const take = (f: TemplateField, fits: (l: LayoutField) => boolean) => { const hit = !out[f.key] && [...free].find((l) => holds(f.type, l.type) && fits(l)); if (hit) { out[f.key] = hit.id; free.delete(hit); } };
  for (const f of fields) take(f, (l) => words(l.label) === words(f.label));
  for (const f of fields) { const group = SAME.find((g) => g.includes(words(f.label))); if (group) take(f, (l) => group.includes(words(l.label))); }
  return out;
}

/* ---------- what a person decided ---------- */

export interface Wish extends Place { /** null: by the names. */ fields: Record<string, string> | null; secret: ReadonlySet<string>; chosen: string }
interface MappingRow { template_id: string; layout_id: string | null; device: number; fields: string; secret: string }
const saved = async (db: DB, integrationId: string) => new Map((await all<MappingRow>(db, 'SELECT template_id, layout_id, device, fields, secret FROM doc_mappings WHERE integration_id = ? ORDER BY template_id', integrationId)).map((r) => [r.template_id, r]));
/** The layouts documents can go to: not those made for a template. */
const targets = (db: DB) => all<{ id: string; name: string; category: string; fields: string }>(db, 'SELECT id, name, category, fields FROM asset_layouts WHERE id NOT IN (SELECT layout_id FROM doc_layouts WHERE own = 1) ORDER BY name COLLATE NOCASE');

export async function wishFor(db: DB, integrationId: string, t: Pick<Template, 'id' | 'name'>): Promise<Wish> {
  const r = await one<MappingRow>(db, 'SELECT * FROM doc_mappings WHERE integration_id = ? AND template_id = ?', integrationId, t.id), place = suggest(t.name, await targets(db));
  // A layout that was deleted since is no answer any more.
  if (!r || (r.layout_id && !await one(db, 'SELECT 1 AS x FROM asset_layouts WHERE id = ?', r.layout_id))) return { ...place, fields: null, secret: new Set(), chosen: 'auto' };
  return { ...place, layoutId: r.layout_id, device: r.device === 1, fields: JSON.parse(r.fields) as Record<string, string>, secret: new Set(JSON.parse(r.secret) as string[]), chosen: fingerprint(JSON.stringify([r.layout_id, r.device, r.fields, r.secret])) };
}

export interface MappedField { key: string; label: string; type: FieldType; /** A password there too. */ locked: boolean; /** Field id, "new" or "no". */ to: string; secret: boolean }
export interface MappedTemplate { id: string; name: string; documents: number; /** Layout id, or "own". */ to: string; ownName: string; device: boolean; fields: MappedField[]; /** Per layout, the fields that match by name. */ pairs: Record<string, Record<string, string>> }
export interface Mapping { manual: boolean; templates: MappedTemplate[]; layouts: { id: string; name: string; category: string; fields: { id: string; label: string; type: FieldType }[] }[] }
export type Counted = Template & { documents: number };

/** Where everything goes now, or would go with the next sync. Changes nothing. */
export async function mappingJson(db: DB, integrationId: string, templates: Counted[]): Promise<Mapping> {
  const wishes = await saved(db, integrationId), all0 = await targets(db);
  const layouts = all0.map((l) => ({ id: l.id, name: l.name, category: l.category, fields: (JSON.parse(l.fields) as LayoutField[]).filter((f) => f.type !== 'asset').map((f) => ({ id: f.id, label: f.label, type: f.type })) }));
  return { manual: wishes.size > 0, layouts, templates: await mapSeq(templates, async (t) => {
    const w = await wishFor(db, integrationId, t), at = await one<{ layout_id: string; own: number; device: number; chosen: string; fields: string }>(db, 'SELECT layout_id, own, device, chosen, fields FROM doc_layouts WHERE integration_id = ? AND template_id = ?', integrationId, t.id);
    const now = at && at.chosen === w.chosen ? { to: at.own ? 'own' : at.layout_id, device: at.device === 1, map: at.own ? null : (JSON.parse(at.fields) as Record<string, string>) } : { to: w.layoutId ?? 'own', device: w.device, map: null };
    const secret = (f: TemplateField) => f.type !== 'secret' && (w.fields && f.key in w.fields ? w.secret.has(f.key) : looksSecret(f.label, f.type)), veiled = t.fields.map((f) => (secret(f) ? { ...f, type: 'secret' as const } : f));
    const layout = all0.find((l) => l.id === now.to), pairs = layout && !now.device ? pairFields(veiled, JSON.parse(layout.fields) as LayoutField[]) : {};
    const all = Object.fromEntries(all0.map((l) => [l.id, pairFields(veiled, JSON.parse(l.fields) as LayoutField[])] as const).filter(([, p]) => Object.keys(p).length));
    return { id: t.id, name: t.name, documents: t.documents, pairs: all, to: now.to, ownName: suggest(t.name, []).name, device: now.device, fields: t.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, locked: f.type === 'secret', secret: f.type === 'secret' || secret(f),
      to: w.fields?.[f.key] ?? (now.to === 'own' ? 'new' : now.map?.[secret(f) ? `p:${f.key.slice(2)}` : f.key] || pairs[f.key] || 'new') })) };
  }) };
}

export interface MappingInput { manual: boolean; templates: { id: string; to: string; device: boolean; fields: Record<string, string>; secret: string[] }[] }
/** What a person decided, with every field spelled out. Refuses what cannot work. */
export async function checkMapping(db: DB, templates: Counted[], input: MappingInput): Promise<MappingRow[]> {
  const layouts = new Map((await targets(db)).map((l) => [l.id, l])), bad = (message: string) => ApiError.badRequest(message), out: MappingRow[] = [];
  for (const m of input.manual ? input.templates : []) {
    const t = templates.find((x) => x.id === m.id); if (!t) throw bad('One of the templates is no longer in NinjaOne');
    const layout = m.to === 'own' ? null : layouts.get(m.to); if (layout === undefined) throw bad(`The place for “${t.name}” does not exist`);
    const here = layout ? (JSON.parse(layout.fields) as LayoutField[]) : [], secret = new Set(m.secret.filter((k) => t.fields.some((f) => f.key === k && ['text', 'textarea', 'number'].includes(f.type)))), used = new Set<string>(), fields: Record<string, string> = {};
    const veiled = t.fields.map((f) => (secret.has(f.key) ? { ...f, type: 'secret' as const } : f));
    for (const f of veiled) {
      const to = m.fields[f.key]; if (to === undefined) continue;
      if (to !== 'new' && to !== 'no') {
        const at = here.find((x) => x.id === to);
        if (!at) throw bad(`“${t.name}”: the field chosen for “${f.label}” does not exist in ${layout?.name ?? 'a layout of its own'}`);
        if (used.has(to)) throw bad(`“${t.name}”: two fields go to “${at.label}”`);
        if (!holds(f.type, at.type)) throw bad(at.type === 'secret' ? `“${t.name}”: “${at.label}” is encrypted. Tick “Encrypt” for “${f.label}” too` : f.type === 'secret' ? `“${t.name}”: “${f.label}” is encrypted, and “${at.label}” is not` : `“${t.name}”: “${at.label}” cannot hold what is in “${f.label}”`);
        used.add(to);
      }
      fields[f.key] = to;
    }
    const pairs = layout && !m.device ? pairFields(veiled.filter((f) => !(f.key in fields)), here.filter((x) => !used.has(x.id))) : {};
    for (const f of t.fields) fields[f.key] ??= pairs[f.key] ?? 'new';
    out.push({ template_id: t.id, layout_id: layout?.id ?? null, device: m.device && layout ? 1 : 0, fields: JSON.stringify(fields), secret: JSON.stringify([...secret]) });
  }
  return out;
}
/** Keeps it. The next sync moves the documents. */
export async function saveMapping(db: DB, integrationId: string, templates: Counted[], input: MappingInput): Promise<void> {
  const out = await checkMapping(db, templates, input);
  await tx(db, async () => {
    // A template that is out of sight right now keeps what was decided about it.
    if (input.manual) for (const m of out) await run(db, 'DELETE FROM doc_mappings WHERE integration_id = ? AND template_id = ?', integrationId, m.template_id); else await run(db, 'DELETE FROM doc_mappings WHERE integration_id = ?', integrationId);
    for (const m of out) await run(db, 'INSERT INTO doc_mappings (integration_id, template_id, layout_id, device, fields, secret) VALUES (?, ?, ?, ?, ?, ?)', integrationId, m.template_id, m.layout_id, m.device, m.fields, m.secret);
  });
}
