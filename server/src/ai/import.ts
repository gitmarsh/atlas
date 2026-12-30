/* Reads what others made: SKILL.md folders, plugins, agent files, .mcp.json, and any single file; alone, several, or
   as a ZIP file, for example a repository downloaded from GitHub. Nothing is run, and a secret in it is not kept. */
import { findSecrets } from '../lib/script-secrets.js';
import { typedSecret, type Setting } from '../lib/sources.js';
import { isZip, unzip, type Entry } from '../lib/zip.js';
import { DATA, secretInUrl, slugOf, type Data, type File, type Kind } from './kinds.js';
import { list, readHead, scalar } from './head.js';

/** `uses` names other items of the same import. */
export interface Item { ref: string; kind: Kind; name: string; slug: string; description: string; body: string; data: Data; uses: string[]; notes: string[] }

const CONFIG = /(^|\/)(CLAUDE(\.local)?|AGENTS(\.override)?|GEMINI|copilot-instructions)\.md$|(^|\/)\.(cursorrules|windsurfrules|clinerules)$|\.(json|jsonc|ya?ml|toml|ini|conf|env\.example|mdc)$/i, JUNK = /(^|\/)(\.git|node_modules|\.venv|__pycache__)\//;
const title = (slug: string) => { const t = slug.replace(/[-_]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const text = (b: Buffer): string | null => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/\r\n?/g, '\n'); } catch { return null; } };
const keep = (path: string, b: Buffer): File => { const t = b.includes(0) ? null : text(b); return t === null ? { path, text: b.toString('base64'), b64: true } : { path, text: t }; };
const rest = (fields: Map<string, string>, known: string[]) => [...fields].filter(([k]) => !known.includes(k)).map(([k, v]) => `${k}:${v ? (v.startsWith('\n') ? v : ` ${v}`) : ''}`).join('\n');

class Reader {
  items: Item[] = [];
  left: string[] = [];
  private n = 0;
  push(i: Omit<Item, 'ref' | 'uses' | 'notes'> & { uses?: string[]; notes?: string[] }): Item {
    const item: Item = { uses: [], notes: [], ...i, ref: `i${this.n++}`, name: i.name.slice(0, 200), description: i.description.slice(0, 2000) };
    if (findSecrets(item.body).length) item.notes.push('There seems to be a password or key in the text. Take it out after the import');
    this.items.push(item);
    return item;
  }

  skill(dir: string, entries: Entry[], fallback: string): Item {
    const own = entries.find((e) => e.path === `${dir}SKILL.md`)!, raw = text(own.bytes) ?? '', h = readHead(raw), f = h?.fields ?? new Map<string, string>();
    const slug = slugOf(scalar(f.get('name')) || dir.replace(/\/$/, '').split('/').pop() || fallback), files = entries.filter((e) => e !== own && e.path.startsWith(dir) && !JUNK.test(e.path)).map((e) => keep(e.path.slice(dir.length), e.bytes));
    return this.push({ kind: 'skill', name: title(slug), slug, description: scalar(f.get('description')), body: h?.body ?? raw, data: { files, extra: rest(f, ['name', 'description']) } });
  }

  agent(raw: string, file: string, skills: Item[], servers: Item[]): Item {
    const h = readHead(raw), f = h?.fields ?? new Map<string, string>(), slug = slugOf(scalar(f.get('name')) || file), known = ['name', 'description', 'effort'], uses: string[] = [], notes: string[] = [];
    const tools = list(f.get('tools')) ?? [], effort = scalar(f.get('effort'));
    if (tools.length) known.push('tools');
    for (const [k, have] of [['skills', skills], ['mcpServers', servers]] as const) {
      const names = f.has(k) ? list(f.get(k)) : [], hits = (names ?? []).map((n) => have.find((i) => i.slug === slugOf(n)));
      if (names?.length && hits.every(Boolean)) { known.push(k); uses.push(...hits.map((x) => x!.ref)); } else if (f.has(k)) notes.push(`Its ${k === 'skills' ? 'skills' : 'connections'} are not all in here. The line stays as it was`);
    }
    return this.push({ kind: 'agent', name: title(slug), slug, description: scalar(f.get('description')), body: h?.body ?? raw, uses, notes, data: { uses: [], model: '', effort: (['low', 'medium', 'high', 'xhigh', 'max'].includes(effort) ? effort : ''), tools: tools.filter((t) => !/^mcp__/.test(t) || !uses.length), extra: rest(f, known) } });
  }

  /** The agent file of Codex. */
  codexAgent(raw: string): Item {
    const one = (k: string) => { const m = new RegExp(`^${k}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")`, 'm').exec(raw); try { return m ? String(JSON.parse(m[1]!)) : ''; } catch { return ''; } }, long = /^developer_instructions\s*=\s*("""|''')\n?([\s\S]*?)\1/m.exec(raw), slug = slugOf(one('name')), effort = one('model_reasoning_effort');
    return this.push({ kind: 'agent', name: title(slug), slug, description: one('description'), body: long ? (long[1] === '"""' ? long[2]!.replace(/\\(["\\])/g, '$1') : long[2]!) : one('developer_instructions'), data: { uses: [], model: '', effort: ['low', 'medium', 'high', 'xhigh'].includes(effort) ? effort : '', tools: [], extra: '' }, notes: one('model') ? [`It ran on ${one('model')}. Choose the model after the import`] : [] });
  }

  servers(raw: string): Item[] | null {
    let json: unknown; try { json = JSON.parse(raw); } catch { return null; }
    const o = json as Record<string, any>, map = o?.mcpServers ?? o?.servers ?? o?.mcp?.servers;
    if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
    return Object.entries(map as Record<string, any>).filter(([, s]) => s && typeof s === 'object' && (s.command || s.url)).map(([name, s]) => {
      const notes: string[] = [], slug = slugOf(name), str = (x: unknown) => (typeof x === 'string' ? x : String(x ?? ''));
      const setting = ([n, v]: [string, unknown]): Setting => {
        const m = /^(Bearer |Basic |Token )?([\s\S]*)$/i.exec(str(v))!, out: Setting = { name: n.replace(/[^\w-]/g, '_').slice(0, 100), before: m[1] ?? '', source: { from: 'text', text: m[2]!.slice(0, 4000) } };
        // ${VAR} says that a value is missing, so Atlas asks for it.
        if (/^\$\{[\w:.-]+\}$/.test(m[2]!)) { out.source = null; notes.push(`Choose where ${n} comes from`); } else if (typedSecret(out)) { out.source = null; notes.push(`The value of ${n} was not taken over. Keep it under Passwords, and choose it here`); }
        return out;
      };
      let args = (Array.isArray(s.args) ? s.args : []).map(str) as string[], url = str(s.url);
      const hide = (a: string, i: number) => (findSecrets(a).length || findSecrets(`${args[i - 1] ?? ''} ${a}`).length && /^--?/.test(args[i - 1] ?? '') ? (notes.push('A key in the command was not taken over. Set the variable instead'), `\${${slug.toUpperCase().replace(/-/g, '_')}_KEY}`) : a);
      args = args.map(hide);
      if (secretInUrl(url) || findSecrets(url).length) { url = url.replace(/([?&][\w-]*(?:key|token|secret|password|sig)=)[^&]+/gi, `$1\${${slug.toUpperCase().replace(/-/g, '_')}_KEY}`).replace(/:\/\/[^/@]+@/, '://'); notes.push('A key in the address was not taken over'); }
      const data: Data = { transport: s.url ? (/sse/i.test(str(s.type)) ? 'sse' : 'http') : 'stdio', url, command: str(s.command), args, env: Object.entries(s.env ?? {}).map(setting), headers: Object.entries(s.headers ?? {}).map(setting) };
      return this.push({ kind: 'connection', name: title(slug), slug, description: '', body: '', data, notes });
    });
  }

  /** A folder with a plugin in it. Takes what it knows out of `entries`. */
  plugin(root: string, all: Entry[]): void {
    const inside = all.filter((e) => e.path.startsWith(root) && !JUNK.test(e.path)), manifest = inside.find((e) => e.path === `${root}.claude-plugin/plugin.json`)!, taken = new Set<Entry>([manifest]);
    let m: Record<string, any> = {}; try { m = JSON.parse(text(manifest.bytes) ?? '{}'); } catch { /* an unreadable manifest: the folder still says enough */ }
    const slug = slugOf(String(m.name ?? root.replace(/\/$/, '').split('/').pop() ?? 'plugin')), skills: Item[] = [], servers: Item[] = [], agents: Item[] = [];
    for (const e of inside) if (e.path.startsWith(`${root}skills/`) && /^[^/]+\/SKILL\.md$/.test(e.path.slice(root.length + 7))) { const dir = e.path.slice(0, -8); skills.push(this.skill(dir, inside, slug)); inside.filter((x) => x.path.startsWith(dir)).forEach((x) => taken.add(x)); }
    const mcp = inside.find((e) => e.path === `${root}.mcp.json`), read = mcp && this.servers(text(mcp.bytes) ?? ''); if (read) { servers.push(...read); taken.add(mcp!); }
    if (m.mcpServers && typeof m.mcpServers === 'object' && !Array.isArray(m.mcpServers)) servers.push(...(this.servers(JSON.stringify({ mcpServers: m.mcpServers })) ?? []));
    for (const e of inside) if (/^agents\/[^/]+\.md$/.test(e.path.slice(root.length))) { agents.push(this.agent(text(e.bytes) ?? '', e.path.split('/').pop()!.replace(/\.md$/, ''), skills, servers)); taken.add(e); }
    const readme = inside.find((e) => e.path === `${root}README.md`); if (readme) taken.add(readme);
    const author = typeof m.author === 'string' ? m.author : String(m.author?.name ?? ''), homepage = String(m.homepage ?? m.repository ?? '');
    this.push({ kind: 'plugin', name: String(m.displayName ?? title(slug)), slug, description: String(m.description ?? ''), body: readme ? text(readme.bytes) ?? '' : '', uses: [...skills, ...servers, ...agents].map((i) => i.ref),
      data: { uses: [], version: String(m.version ?? '1.0.0').slice(0, 40), author: author.slice(0, 200), homepage: /^https?:\/\/\S+$/.test(homepage) ? homepage : '', files: inside.filter((e) => !taken.has(e)).map((e) => keep(e.path.slice(root.length), e.bytes)) } });
    for (const e of all.filter((x) => x.path.startsWith(root))) all.splice(all.indexOf(e), 1);
  }

  single(e: Entry, wanted?: Kind): void {
    const file = e.path.split('/').pop()!, raw = e.bytes.includes(0) ? null : text(e.bytes), base = file.replace(/\.[^.]+$/, '');
    if (raw === null) { this.left.push(e.path); return; }
    if (wanted === 'connection' || (!wanted && /\.json$/i.test(file))) { const s = this.servers(raw); if (s?.length) return; if (wanted) { this.left.push(`${e.path}: no connections in it`); return; } }
    if (/\.toml$/i.test(file) && /^developer_instructions\s*=/m.test(raw) && (!wanted || wanted === 'agent')) { this.codexAgent(raw); return; }
    const h = readHead(raw), kind: Kind = wanted ?? (file === 'SKILL.md' ? 'skill' : h && ['tools', 'model', 'mcpServers', 'permissionMode', 'disallowedTools', 'color'].some((k) => h.fields.has(k)) ? 'agent' : CONFIG.test(file) ? 'config' : 'prompt');
    if (kind === 'skill') this.skill('', [{ path: 'SKILL.md', bytes: e.bytes }], file === 'SKILL.md' ? 'skill' : base);
    else if (kind === 'agent') this.agent(raw, base, [], []);
    else if (kind === 'config') this.push({ kind, name: file, slug: slugOf(base), description: '', body: raw, data: { file: e.path.length < 200 ? e.path : file, tool: /claude/i.test(e.path) ? 'Claude Code' : /agents|codex/i.test(e.path) ? 'Codex' : /gemini/i.test(e.path) ? 'Gemini CLI' : /cursor|\.mdc$/i.test(e.path) ? 'Cursor' : '' } });
    else this.push({ kind, name: scalar(h?.fields.get('name')) || title(base), slug: slugOf(base), description: scalar(h?.fields.get('description')), body: h ? h.body : raw, data: DATA[kind].parse({}) as Data });
  }

  archive(entries: Entry[], wanted?: Kind): void {
    const all = entries.filter((e) => !JUNK.test(e.path));
    for (const p of all.filter((e) => e.path.endsWith('.claude-plugin/plugin.json')).map((e) => e.path.slice(0, -26)).sort((a, b) => b.length - a.length)) this.plugin(p, all);
    const skills: Item[] = [], servers: Item[] = [], gone = new Set<Entry>();
    for (const e of all.filter((x) => /(^|\/)SKILL\.md$/.test(x.path))) { const dir = e.path.slice(0, -8); skills.push(this.skill(dir, all, 'skill')); all.filter((x) => x.path.startsWith(dir)).forEach((x) => gone.add(x)); }
    for (const e of all) if (!gone.has(e) && /(^|\/)(\.mcp|mcp|mcp-config)\.json$/.test(e.path)) { const s = this.servers(text(e.bytes) ?? ''); if (s) { servers.push(...s); gone.add(e); } }
    for (const e of all) {
      if (gone.has(e)) continue;
      const t = text(e.bytes) ?? '';
      if (/(^|\/)agents\/([^/]+\/)*[^/]+\.md$/.test(e.path) && readHead(t)) this.agent(t, e.path.split('/').pop()!.replace(/\.md$/, ''), skills, servers);
      else if (/(^|\/)agents\/[^/]+\.toml$/.test(e.path) && /^developer_instructions/m.test(t)) this.codexAgent(t);
      else if (/(^|\/)(commands|prompts)\/([^/]+\/)*[^/]+\.md$/.test(e.path)) this.single(e, 'prompt');
      else if (/(^|\/)(CLAUDE|AGENTS|GEMINI)\.md$|(^|\/)\.claude\/settings\.json$|(^|\/)\.codex\/config\.toml$/.test(e.path)) this.single(e, 'config');
      else if (wanted && wanted !== 'skill' && wanted !== 'plugin' && /\.(md|txt|json|ya?ml|toml)$/i.test(e.path)) this.single(e, wanted);
      else this.left.push(e.path);
    }
  }
}

export function readFiles(given: Entry[], wanted?: Kind): { items: Item[]; left: string[] } {
  const r = new Reader(), loose: Entry[] = [];
  for (const e of given) if (isZip(e.bytes) && !/\.(mcpb|dxt|docx|xlsx)$/i.test(e.path)) r.archive(unzip(e.bytes).map((x) => x), wanted); else loose.push(e);
  // A dropped folder comes as files with paths, and is read like an archive.
  if (loose.some((e) => e.path.includes('/'))) r.archive(loose, wanted); else for (const e of loose) r.single(e, wanted);
  return { items: r.items, left: r.left };
}
