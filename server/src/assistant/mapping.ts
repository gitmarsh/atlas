/* The assistant and where NinjaOne documents go. It sees the mapping and proposes changes; an administrator applies one
   with a click, through the same route as the page. Text inside records can therefore never change anything by itself. */
import type { SessionUser } from '../auth.js';
import { all, type DB } from '../db.js';
import { templatesWithFields } from '../integrations/adapters/ninjaone-docs.js';
import { docsMode, wantsSecrets } from '../integrations/doc-links.js';
import { checkMapping, mappingJson, type Counted, type MappedTemplate, type Mapping, type MappingInput } from '../integrations/doc-mapping.js';
import { wanted } from '../integrations/doc-sync.js';
import { contextFor, type IntegrationRow } from '../integrations/runner.js';
import type { Extra, Tool } from './tools.js';

export interface Proposal { kind: 'mapping'; connection: string; title: string; lines: string[]; body: MappingInput }
const connection = { type: 'string', description: 'Name of the NinjaOne connection. Only needed when there are several' }, template = { type: 'string', description: 'Name of the document template in NinjaOne' };
const tools: Tool[] = [
  { name: 'mapping', description: 'Shows where the documents of each NinjaOne template go in Atlas (which kind of asset), and the kinds there are to choose from. With a template, or a kind of asset, also their fields. For questions about how NinjaOne documentation is mapped, and before you propose a change to it.', input_schema: { type: 'object', properties: { connection, template, layout: { type: 'string', description: 'A kind of asset whose fields you need' } }, required: [] } },
  { name: 'propose_mapping', description: 'Prepares a change to where the documents of a NinjaOne template go. It changes nothing: the person sees the proposal under your answer and applies it with a button, so describe it briefly and never say that it is done. Fields you do not name are matched by their names. Call it once per template; the changes are collected in one proposal.', input_schema: { type: 'object', properties: { connection, template,
    layout: { type: 'string', description: 'Name of the kind of asset it should go to, or “own list” for a list of its own' }, on_device: { type: 'boolean', description: 'Put each document onto the machine with the same name when Atlas knows it. The others go to the layout' },
    fields: { type: 'array', items: { type: 'object', properties: { from: { type: 'string', description: 'Field in NinjaOne' }, to: { type: 'string', description: 'Field in Atlas, “new field”, or “leave out”' }, encrypt: { type: 'boolean', description: 'Keep the value encrypted, for passwords, PINs and keys' } }, required: ['from'] } },
    automatic: { type: 'boolean', description: 'Give everything back to the automatic mapping instead. Then name nothing else' } }, required: [] } },
];

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const place = (m: Mapping, t: MappedTemplate) => (t.to === 'own' ? `a list of its own (${t.ownName})` : m.layouts.find((l) => l.id === t.to)?.name ?? '') + (t.device ? ', or the machine with the same name' : '');
const whole = (t: MappedTemplate): MappingInput['templates'][number] => ({ id: t.id, to: t.to, device: t.device, fields: Object.fromEntries(t.fields.map((f) => [f.key, f.to])), secret: t.fields.filter((f) => f.secret && !f.locked).map((f) => f.key) });

export class MappingTools implements Extra {
  tools = tools;
  proposals: Proposal[] = [];
  private known = new Map<string, { templates: Counted[]; now: Mapping }>();
  constructor(private db: DB) {}
  /** For administrators, when a connection syncs documents. */
  static async for(db: DB, user: SessionUser): Promise<MappingTools | null> {
    return user.role === 'admin' && !user.scope && (await connections(db)).length ? new MappingTools(db) : null;
  }

  async run(name: string, input: Record<string, unknown>): Promise<string> {
    const text = (k: string) => (typeof input[k] === 'string' ? (input[k] as string).trim() : ''), rows = await connections(this.db), row = text('connection') ? rows.find((r) => same(r.name, text('connection'))) : rows.length === 1 ? rows[0] : undefined;
    if (!row) throw new Error(`Name the connection: ${rows.map((r) => r.name).join(', ')}`);
    const { templates, now } = await this.read(row);
    const layoutOf = (n: string) => { const hit = now.layouts.find((l) => same(l.name, n)); if (!hit) throw new Error(`There is no kind of asset “${n}”. There are: ${now.layouts.map((l) => l.name).join(', ')}`); return hit; };
    const templateOf = (n: string) => { const hit = now.templates.find((t) => same(t.name, n)); if (!hit) throw new Error(`There is no template “${n}”. There are: ${now.templates.map((t) => t.name).join(', ')}`); return hit; };
    if (name === 'mapping') {
      const t = text('template') ? templateOf(text('template')) : null, l = text('layout') ? layoutOf(text('layout')) : t && now.layouts.find((x) => x.id === t.to);
      return [`Mapping of ${row.name}: ${now.manual ? 'chosen by a person' : 'automatic'}`, ...(t ? [t] : now.templates).map((x) => `${x.name} (${x.documents} documents) → ${place(now, x)}`),
        ...(t ? ['', `Fields of ${t.name}:`, ...t.fields.map((f) => `${f.label} [${f.type}] → ${f.to === 'no' ? 'left out' : f.to === 'new' ? 'a field of its own' : now.layouts.flatMap((x) => x.fields).find((x) => x.id === f.to)?.label ?? 'a field of its own'}${f.secret ? ', encrypted' : ''}`)] : []),
        ...(l ? ['', `Fields of ${l.name} in Atlas:`, ...l.fields.map((f) => `${f.label} [${f.type}]`)] : []), '', `Kinds of asset: ${now.layouts.map((x) => x.name).join(', ')}`].join('\n');
    }
    if (input.automatic === true) { this.propose({ kind: 'mapping', connection: row.id, title: 'Back to the automatic mapping', lines: ['Atlas decides again where every template goes'], body: { manual: false, templates: [] } }); return 'Prepared. The person applies it with the button under your answer.'; }
    const t = templateOf(text('template')), own = /^(own|own list|a list of its own|new list)$/i.test(text('layout')), layout = !text('layout') || own ? null : layoutOf(text('layout')), to = own ? 'own' : layout?.id ?? t.to, at = now.layouts.find((l) => l.id === to);
    const device = to !== 'own' && (typeof input.on_device === 'boolean' ? input.on_device : to === t.to && t.device);
    const next = to === t.to && device === t.device ? whole(t) : { ...whole(t), to, device, fields: {} as Record<string, string> }, said: string[] = [];
    for (const f of Array.isArray(input.fields) ? (input.fields as { from?: unknown; to?: unknown; encrypt?: unknown }[]) : []) {
      const from = t.fields.find((x) => same(x.label, String(f.from ?? ''))), dest = typeof f.to === 'string' ? f.to.trim() : '';
      if (!from) throw new Error(`“${t.name}” has no field “${String(f.from)}”. It has: ${t.fields.map((x) => x.label).join(', ')}`);
      if (typeof f.encrypt === 'boolean' && !from.locked) { next.secret = f.encrypt ? [...new Set([...next.secret, from.key])] : next.secret.filter((k) => k !== from.key); if (!dest) delete next.fields[from.key]; said.push(`“${from.label}” ${f.encrypt ? 'is encrypted' : 'is ordinary text, readable for everybody'}`); }
      if (!dest) continue;
      const hit = at?.fields.find((x) => same(x.label, dest));
      if (/^(leave out|left out|no|none)$/i.test(dest)) { next.fields[from.key] = 'no'; said.push(`“${from.label}” stays in NinjaOne`); }
      else if (/^(new|new field|own field)$/i.test(dest)) { next.fields[from.key] = 'new'; said.push(`“${from.label}” gets a field of its own`); }
      else if (hit) { next.fields[from.key] = hit.id; said.push(`“${from.label}” → “${hit.label}”`); }
      else throw new Error(`${at?.name ?? 'A list of its own'} has no field “${dest}”${at ? `. It has: ${at.fields.map((x) => x.label).join(', ')}` : '. Use “new field” or “leave out”'}`);
    }
    const before = this.proposals.find((p) => p.connection === row.id && p.body.manual), body: MappingInput = { manual: true, templates: [...(before?.body.templates ?? now.templates.map(whole)).filter((x) => x.id !== t.id), next] };
    await checkMapping(this.db, templates, body);
    const moved = to !== t.to || device !== t.device, lines = [...(before?.lines ?? []), `${t.name}${moved ? ` → ${place(now, { ...t, to, device })}` : ''} (${t.documents} ${t.documents === 1 ? 'document' : 'documents'})`, ...said], names = [...new Set([...(before?.body.templates ? before.title.replace(/^Mapping of /, '').split(', ') : []), t.name])];
    this.propose({ kind: 'mapping', connection: row.id, title: `Mapping of ${names.join(', ')}`, lines, body });
    return `Prepared, nothing is changed yet:\n${lines.join('\n')}\nThe person applies it with the button under your answer. The documents move with the next sync.`;
  }
  private propose(p: Proposal): void { this.proposals = [...this.proposals.filter((x) => x.connection !== p.connection), p]; }
  private async read(row: IntegrationRow) {
    let hit = this.known.get(row.id);
    if (!hit) { const templates = await templatesWithFields(contextFor(row), await wanted(this.db, row), wantsSecrets(row)); this.known.set(row.id, (hit = { templates, now: await mappingJson(this.db, row.id, templates) })); }
    return hit;
  }
}
const connections = async (db: DB) => (await all<IntegrationRow>(db, "SELECT * FROM integrations WHERE provider = 'ninjaone' ORDER BY name")).filter((r) => docsMode(r));
