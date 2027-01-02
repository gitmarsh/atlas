/* What an AI assistant can look up, inside Atlas or through MCP. Reading only, within the rights of the person or key
   that asks, and never a password, secret field or vault entry: those are not in any answer below. */
import type { SessionUser } from '../auth.js';
import { expirations } from '../automation/rules.js';
import { all, one, type DB } from '../db.js';
import { recordFilter, type RecordFilter } from '../identity/access.js';
import { plainText } from '../lib/asset-fields.js';
import { filterSeq, mapSeq } from '../lib/seq.js';
import { siteLines } from '../lib/site-facts.js';
import { assetFields } from '../routes/assets.routes.js';
import { Mask } from '../lib/script-secrets.js';
import { networkJson, type NetworkRow } from '../slices/networks.js';

import { dataOf, KINDS, part, type AiRow } from '../ai/kinds.js';
import { LANGUAGES, type Language } from './scripts.js';

export interface Tool { name: string; description: string; input_schema: { type: 'object'; properties: Record<string, object>; required: string[] } }
/** More that somebody may do, for this person and question. */
export interface Extra { tools: Tool[]; /** More instructions, and more rounds than a question needs. */ guide?: string; rounds?: number; run(name: string, input: Record<string, unknown>): Promise<string> }
const TYPES = ['client', 'asset', 'article', 'password', 'process', 'website', 'network', 'rack', 'script', 'ai'] as const;
type Type = (typeof TYPES)[number];
const TABLE: Record<Type, string> = { client: 'companies', asset: 'assets', article: 'articles', password: 'passwords', process: 'processes', website: 'websites', network: 'networks', rack: 'racks', script: 'scripts', ai: 'ai_assets' };
const alive = (t: Type) => (t === 'client' || t === 'article' ? 'archived = 0' : 'archived_at IS NULL');
const client = { type: 'string', description: 'Name or id of a client, to look only there' }, type = { type: 'string', enum: [...TYPES] };

export const TOOLS: Tool[] = [
  { name: 'search', description: 'Finds records of the IT documentation by words in their name or content: clients, assets (computers, servers, licenses, contacts, vendors and so on), knowledge base articles, processes, websites, networks, racks, scripts, AI prompts, skills, agents and the like (type ai), and the names of logins. Start here unless you already have an id. Returns up to 25 hits with type and id.', input_schema: { type: 'object', properties: { query: { type: 'string', description: 'A few words. Every word has to occur' }, client, type }, required: ['query'] } },
  { name: 'read', description: 'Returns one record in full by its type and id from a search or list. For a login it gives name, user name and address, never the password.', input_schema: { type: 'object', properties: { type, id: { type: 'string' } }, required: ['type', 'id'] } },
  { name: 'list', description: 'Lists the records of one type, for one client or for all. For assets, the kind (for example "Firewalls") narrows it. Returns up to 100 names with ids.', input_schema: { type: 'object', properties: { type, client, kind: { type: 'string', description: 'Asset kind, as named in Atlas' } }, required: ['type'] } },
  { name: 'expiring', description: 'Warranties, licenses, contracts, domains and certificates that end within a number of days, soonest first.', input_schema: { type: 'object', properties: { days: { type: 'number', description: 'Default 90' }, client }, required: [] } },
];

/** An AI asset as text. Of settings only the names, and of files only the readable ones. */
async function aiText(db: DB, r: AiRow, scope: string | null | undefined): Promise<string[]> {
  const d = dataOf(r), v = (l: string, x: unknown) => (x ? `${l}: ${x}` : ''), mask = new Mask();
  const parts = await mapSeq([...(d.uses ?? []), ...(r.kind === 'agent' && d.model ? [d.model] : [])], (id) => part(db, id));
  return [`Kind: ${KINDS[r.kind]}`, v('Name in files', r.slug), v('Category', r.category), v('Status', r.status), v('Description', r.description), v('Provider', d.provider), r.kind === 'model' ? v('Model', d.model) : '', v('Address', d.url), v('Command', [d.command, ...(d.args ?? [])].filter(Boolean).join(' ')), v('Settings', [...(d.env ?? []), ...(d.headers ?? [])].map((s) => s.name).join(', ')),
    v('Made of', parts.filter((p) => p && (!scope || p.company_id === scope)).map((p) => `${p!.name} (${p!.kind === 'script' ? 'script' : `ai, ${p!.kind}`} ${p!.id})`).join(', ')), '', mask.hide(r.body), ...(d.files ?? []).filter((f) => !f.b64).map((f) => `\nFile ${f.path}:\n${mask.hide(f.text)}`)];
}

export interface Source { type: string; id: string; name: string }
type Row = { id: string; name: string; company_id: string | null } & Record<string, unknown>;

export class Lookup {
  /** What was read in full, for the links under an answer. */
  sources: Source[] = [];
  private constructor(private db: DB, private user: SessionUser, private visible: RecordFilter, private extra: Extra | null) {}
  static async open(db: DB, user: SessionUser, extra: Extra | null = null): Promise<Lookup> { return new Lookup(db, user, await recordFilter(db, user), extra); }
  get guide(): string { return this.extra?.guide ?? ''; }
  get rounds(): number { return this.extra?.rounds ?? 10; }
  get tools(): Tool[] { return [...TOOLS, ...(this.extra?.tools ?? [])]; }
  async use(name: string, input: Record<string, unknown>): Promise<string> { return this.extra?.tools.some((t) => t.name === name) ? await this.extra.run(name, input) : await this.run(name, input); }

  private may(t: Type, r: { id: string; company_id: string | null }): boolean {
    const company = t === 'client' ? r.id : r.company_id;
    return (!this.user.scope || company === this.user.scope) && this.visible(t === 'client' ? 'company' : t, r.id, company);
  }
  private async clientName(id: string | null): Promise<string> { return id ? (await one<{ name: string }>(this.db, 'SELECT name FROM companies WHERE id = ?', id))?.name ?? '' : ''; }
  private async clientId(text: unknown): Promise<string | null> {
    if (typeof text !== 'string' || !text.trim()) return null;
    const t = text.trim().toLowerCase(), list = (await all<{ id: string; name: string; nickname: string }>(this.db, 'SELECT id, name, nickname FROM companies ORDER BY name COLLATE NOCASE')).filter((c) => !this.user.scope || c.id === this.user.scope);
    const hit = list.find((c) => c.id === text || c.name.toLowerCase() === t || c.nickname.toLowerCase() === t) ?? list.find((c) => c.name.toLowerCase().includes(t));
    if (!hit) throw new Error(`There is no client “${text}”`);
    return hit.id;
  }
  private async rows(t: Type): Promise<Row[]> { return (await all<Row>(this.db, `SELECT * FROM ${TABLE[t]} WHERE ${alive(t)} ORDER BY name COLLATE NOCASE`)).filter((r) => this.may(t, r)); }
  private async kind(r: Row): Promise<string> { return (await one<{ name: string }>(this.db, 'SELECT name FROM asset_layouts WHERE id = ?', String(r.layout_id)))?.name ?? 'Asset'; }
  private async content(t: Type, r: Row): Promise<string> {
    switch (t) {
      case 'asset': return `${await this.kind(r)} ${(await assetFields(this.db, r.id, String(r.layout_id))).map((f) => (f.t === 'secret' ? '' : `${f.l ?? ''} ${f.v ?? ''}`)).join(' ')}`;
      case 'article': return `${r.folder} ${plainText(String(r.html))}`;
      case 'client': return [r.nickname, r.type, r.address, r.city, r.state, r.phone, r.website, plainText(String(r.notes))].join(' ');
      case 'password': return `${r.username} ${r.url}`;
      case 'process': return `${r.description} ${r.tasks}`;
      case 'network': return `${r.cidr} ${r.description} ${r.vlan} ${r.notes} ${(await all<{ x: string }>(this.db, "SELECT address || ' ' || name || ' ' || mac AS x FROM ip_addresses WHERE network_id = ?", r.id)).map((a) => a.x).join(' ')}`;
      case 'script': return `${r.category} ${r.description} ${new Mask().hide(String(r.body))}`;
      case 'ai': return `${r.kind} ${r.category} ${r.description} ${new Mask().hide(String(r.body))}`;
      default: return `${r.notes ?? ''} ${r.description ?? ''}`;
    }
  }
  private async line(t: Type, r: Row): Promise<string> { const c = t === 'client' ? '' : await this.clientName(r.company_id); return `${t} ${r.id}: ${r.name}${t === 'asset' ? ` [${await this.kind(r)}]` : t === 'ai' ? ` [${KINDS[(r as unknown as AiRow).kind]}]` : t === 'network' ? ` [${r.cidr}]` : ''}${c ? ` (${c})` : t === 'client' ? '' : ' (every client)'}`; }

  /** The record somebody has open, in one line, or nothing when it is not theirs to see. */
  async here(type: string, id: string): Promise<string> {
    const t = TYPES.find((x) => x === (type === 'company' ? 'client' : type)), r = t && await one<Row>(this.db, `SELECT * FROM ${TABLE[t]} WHERE id = ?`, id);
    return t && r && this.may(t, r) ? await this.line(t, r) : '';
  }

  async run(name: string, input: Record<string, unknown>): Promise<string> {
    if (name === 'search') {
      const words = String(input.query ?? '').toLowerCase().split(/\s+/).filter(Boolean), cid = await this.clientId(input.client), only = TYPES.find((t) => t === input.type);
      if (!words.length) throw new Error('Give at least one word');
      const hits: { score: number; text: string }[] = [];
      for (const t of only ? [only] : TYPES) for (const r of await this.rows(t)) {
        if (cid && (t === 'client' ? r.id : r.company_id) !== cid) continue;
        const title = `${r.name} ${await this.clientName(r.company_id)}`.toLowerCase(), body = (await this.content(t, r)).toLowerCase();
        if (!words.every((w) => title.includes(w) || body.includes(w))) continue;
        const at = body.indexOf(words.find((w) => !title.includes(w)) ?? '\u0000'), around = at < 0 ? '' : ` … ${(await this.content(t, r)).slice(Math.max(0, at - 60), at + 120).replace(/\s+/g, ' ').trim()} …`;
        hits.push({ score: words.filter((w) => r.name.toLowerCase().includes(w)).length * 10 + words.filter((w) => title.includes(w)).length, text: await this.line(t, r) + around });
      }
      hits.sort((a, b) => b.score - a.score);
      return hits.length ? `${hits.slice(0, 25).map((h) => h.text).join('\n')}${hits.length > 25 ? `\n… and ${hits.length - 25} more. Use more words, a type or a client` : ''}` : 'Nothing found';
    }
    if (name === 'list') {
      const t = TYPES.find((x) => x === input.type), cid = await this.clientId(input.client), kind = String(input.kind ?? '').trim().toLowerCase();
      if (!t) throw new Error('Unknown type');
      const list = await filterSeq((await this.rows(t)), async (r) => (!cid || (t === 'client' ? r.id : r.company_id) === cid) && (!kind || t !== 'asset' || (await this.kind(r)).toLowerCase().includes(kind)));
      return list.length ? `${list.length} in all\n${(await mapSeq(list.slice(0, 100), (r) => this.line(t, r))).join('\n')}` : 'None';
    }
    if (name === 'expiring') {
      const days = Math.min(3650, Math.max(1, Number(input.days) || 90)), cid = await this.clientId(input.client), today = new Date().toISOString().slice(0, 10), end = new Date(Date.now() + days * 86400e3).toISOString().slice(0, 10);
      const list = (await expirations(this.db)).filter((e) => e.date >= today && e.date <= end && (!cid || e.companyId === cid) && (!this.user.scope || e.companyId === this.user.scope)).sort((a, b) => (a.date < b.date ? -1 : 1));
      return list.length ? (await mapSeq(list.slice(0, 100), async (e) => `${e.date}: ${e.label} of ${e.name} (${await this.clientName(e.companyId)}), ${e.type} ${e.id}`)).join('\n') : `Nothing ends within ${days} days`;
    }
    if (name === 'read') {
      const t = TYPES.find((x) => x === input.type), r = t && await one<Row>(this.db, `SELECT * FROM ${TABLE[t]} WHERE id = ?`, String(input.id ?? ''));
      if (!t || !r || !this.may(t, r)) throw new Error('There is no such record');
      if (!this.sources.some((s) => s.id === r.id)) this.sources.push({ type: t === 'client' ? 'company' : t, id: r.id, name: r.name });
      return [await this.line(t, r), ...await this.full(t, r)].filter(Boolean).join('\n').slice(0, 60_000);
    }
    throw new Error(`There is no tool “${name}”`);
  }

  private async full(t: Type, r: Row): Promise<string[]> {
    const v = (label: string, x: unknown) => (x === null || x === undefined || x === '' ? '' : `${label}: ${x}`);
    switch (t) {
      case 'client': return [v('Type', r.type), v('ID number', r.id_number), v('Address', [r.address, r.address2, r.city, r.state, r.zip, r.country].filter(Boolean).join(', ')), v('Phone', r.phone), v('Website', r.website), v('Notes', plainText(String(r.notes)))];
      case 'asset': return [...await mapSeq(await assetFields(this.db, r.id, String(r.layout_id)), async (f) => (f.h ? `\n${f.h}` : f.t === 'secret' ? (f.has ? `${f.l}: (secret, open it in Atlas)` : '') : f.t === 'asset' ? v(String(f.l), (await one<{ name: string }>(this.db, 'SELECT name FROM assets WHERE id = ?', String(f.v)))?.name) : v(String(f.l), f.v))),
        ...(await all<{ who: string; text: string; created_at: string }>(this.db, 'SELECT who, text, created_at FROM asset_comments WHERE asset_id = ? ORDER BY created_at', r.id)).map((c) => `Comment by ${c.who} on ${c.created_at.slice(0, 10)}: ${c.text}`), `Last change: ${r.updated_at}`];
      case 'article': return [v('Folder', r.folder), `Last change: ${r.updated_at}`, '', plainText(String(r.html))];
      case 'password': return [v('User name', r.username), v('Address', r.url), 'The password itself is only shown in Atlas.'];
      case 'process': return [v('Description', r.description), ...(JSON.parse(String(r.tasks)) as { name: string; desc?: string; subs: string[] }[]).map((x, i) => `${i + 1}. ${x.name}${x.desc ? `: ${x.desc}` : ''}${x.subs.map((s) => `\n   - ${s}`).join('')}`)];
      case 'website': return [v('State', r.status), v('Domain until', r.domain_expires), v('Certificate until', r.ssl_expires), ...siteLines(String(r.name), String(r.info), String(r.details)), v('Notes', r.notes)];
      case 'network': { const n = await networkJson(this.db, r as unknown as NetworkRow); return [v('Range', n.cidr), v('Status', n.status), v('Role', n.role), v('VLAN', n.vlan), v('Description', n.description), `In use: ${n.assigned} of ${n.usable}, next free ${n.firstFree ?? 'none'}`, ...n.subnetItems.map((s) => `Subnet ${s.cidr} ${s.name}`), ...n.addresses.map((a) => `${a.address} ${a.name} ${a.status} ${a.mac}`.trim()), v('Notes', n.notes)]; }
      case 'script': return [v('Language', LANGUAGES[r.language as Language]), v('Category', r.category), v('Description', r.description), `Last change: ${r.updated_at}`, '', new Mask().hide(String(r.body))];
      case 'ai': return aiText(this.db, r as unknown as AiRow, this.user.scope);
      case 'rack': return [v('Height', `${r.height}U`), v('Role', r.role), v('Description', r.description), ...(await all<{ unit: number; asset: string | null; label: string | null }>(this.db, 'SELECT u.unit, a.name AS asset, u.label FROM rack_units u LEFT JOIN assets a ON a.id = u.asset_id WHERE u.rack_id = ? ORDER BY u.unit', r.id)).map((u) => `Unit ${u.unit}: ${u.asset ?? `reserved for ${u.label}`}`)];
    }
  }
}
