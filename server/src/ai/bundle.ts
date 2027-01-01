/* Turns AI assets into the files that Claude Code and Codex read. Formats as documented in December 2026:
   code.claude.com/docs (sub-agents, skills, plugins, mcp) and learn.chatgpt.com/docs (subagents, build-skills, mcp).
   Secrets never go into a file: a variable stands for each, and the README says which password it is. */
import { one, type DB } from '../db.js';
import type { SessionUser } from '../auth.js';
import { BLANK } from '../lib/insert.js';
import { mapSeq } from '../lib/seq.js';
import { CLIENT_FIELDS, NETWORK_FIELDS, PASSWORD_PARTS, type Setting, type Source } from '../lib/sources.js';
import { scriptFile, type ScriptRow } from '../routes/scripts.routes.js';
import { aiParams, dataOf, part, type AiRow, type File } from './kinds.js';
import { quoted, writeHead } from './head.js';

export type Target = 'claude' | 'codex';
/** `for`: the setting that needs it, `source`: where Atlas finds the value. */
export interface Var { name: string; for: string; source: Source | null; says: string; before: string }
export interface Bundle { files: File[]; vars: Var[]; notes: string[]; main: string }

const says = async (db: DB, s: Source | null): Promise<string> => {
  if (!s) return 'not chosen yet';
  const named = async (table: string, x: { id?: string; name?: string }) => (x.id ? (await one<{ name: string }>(db, `SELECT name FROM ${table} WHERE id = ?`, x.id))?.name : x.name) ?? 'gone';
  switch (s.from) {
    case 'password': return `“${await named('passwords', s)}” under Passwords${s.part === 'password' ? '' : `, ${PASSWORD_PARTS[s.part].toLowerCase()}`}`;
    case 'client': return `the client’s ${CLIENT_FIELDS[s.field].toLowerCase()}`;
    case 'asset': return `asset “${await named('assets', s)}”${s.field ? `, ${s.field}` : ''}`;
    case 'network': return `network “${await named('networks', s)}”, ${NETWORK_FIELDS[s.field].toLowerCase()}`;
    default: return s.text;
  }
};
const toml = (s: string) => JSON.stringify(s), key = (s: string) => (/^[\w-]+$/.test(s) ? s : toml(s));
const tomlText = (s: string) => `"""\n${s.replace(/\\/g, '\\\\').replace(/"""/g, '""\\"').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')}\n"""`;

class Maker {
  files = new Map<string, File>();
  vars = new Map<string, Var>();
  notes: string[] = [];
  servers: { slug: string; row: AiRow }[] = [];
  private slugs = new Map<string, string>();
  constructor(private db: DB, private user: SessionUser, private to: Target) {}

  /** The same name twice would overwrite a file. */
  slug(r: { id: string; slug: string }, space: string): string {
    const have = this.slugs.get(r.id);
    if (have) return have;
    const taken = new Set([...this.slugs].filter(([k]) => k.startsWith(`${space}:`)).map(([, v]) => v));
    let s = r.slug;
    for (let n = 2; taken.has(s); n++) s = `${r.slug}-${n}`;
    this.slugs.set(r.id, s); this.slugs.set(`${space}:${r.id}`, s);
    return s;
  }
  add(to: string, text: string, b64?: boolean): void { const path = to.replace(/^\//, ''); this.files.set(path, { path, text, ...(b64 ? { b64 } : {}) }); }

  /** The records behind the ids, each once, without what is gone or may not be seen. */
  async parts(ids: string[] = []): Promise<{ ai: AiRow[]; scripts: ScriptRow[] }> {
    const ai: AiRow[] = [], scripts: ScriptRow[] = [];
    for (const id of ids) {
      const p = await part(this.db, id);
      if (!p || (this.user.scope && p.company_id !== this.user.scope)) { this.notes.push(p ? `“${p.name}” is in the library, which this API key may not read.` : 'Something this uses is archived or deleted.'); continue; }
      if (p.kind === 'script') scripts.push((await one<ScriptRow>(this.db, 'SELECT * FROM scripts WHERE id = ?', id))!); else ai.push((await one<AiRow>(this.db, 'SELECT * FROM ai_assets WHERE id = ?', id))!);
    }
    return { ai, scripts };
  }

  skill(r: AiRow, root: string): string {
    const d = dataOf(r), slug = this.slug(r, 'skill');
    this.add(`${root}/${slug}/SKILL.md`, writeHead([`name: ${slug}`, `description: ${quoted((r.description || r.name).replace(/\s+/g, ' '))}`, d.extra?.trim()], r.body));
    for (const f of d.files ?? []) this.add(`${root}/${slug}/${f.path}`, f.text, f.b64);
    return slug;
  }
  /** A prompt becomes a command that a person starts; its blanks become arguments. */
  prompt(r: AiRow, root: string): string {
    const slug = this.slug(r, 'skill'), params = aiParams(r), description = `description: ${quoted((r.description || r.name).replace(/\s+/g, ' '))}`;
    if (this.to === 'codex') { this.add(`${root}/${slug}/SKILL.md`, writeHead([`name: ${slug}`, description], (params.length ? `Ask for these when they were not given: ${params.map((p) => p.label || p.name).join(', ')}.\n\n` : '') + r.body)); return slug; }
    const names = params.map((p) => p.name.replace(/-/g, '_')), own = new RegExp(`\\$(?=\\d|ARGUMENTS\\b${names.map((n) => `|${n}\\b`).join('')})`, 'g');
    const body = r.body.replace(own, () => '\\$').replace(BLANK, (whole, n: string) => { const p = params.find((x) => x.name.toLowerCase() === n.toLowerCase()); return p ? `$${p.name.replace(/-/g, '_')}` : whole; });
    this.add(`${root}/${slug}/SKILL.md`, writeHead([`name: ${slug}`, description, 'disable-model-invocation: true', names.length > 0 && `arguments: [${names.join(', ')}]`, names.length > 0 && `argument-hint: ${JSON.stringify(names.map((n) => `[${n}]`).join(' '))}`], body));
    return slug;
  }
  connection(r: AiRow): string {
    const slug = this.slug(r, 'server');
    if (!this.servers.some((s) => s.row.id === r.id)) this.servers.push({ slug, row: r });
    return slug;
  }
  script(r: ScriptRow, root: string): string {
    const f = scriptFile(r);
    this.add(`${root}/${f.name}`, f.bytes.toString('base64'), true);
    if (BLANK.test(r.body)) this.notes.push(`${f.name} has blanks like {{Name}}. Fill them in on its page in Atlas before you run it.`);
    BLANK.lastIndex = 0;
    return f.name;
  }

  private async variable(slug: string, s: Setting, header: boolean): Promise<string> {
    const name = header ? `${slug}_${s.name}`.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^(\d)/, '_$1') : s.name, have = this.vars.get(name);
    if (have && JSON.stringify(have.source) !== JSON.stringify(s.source)) this.notes.push(`Two connections use the variable ${name} for different values.`);
    if (!have) this.vars.set(name, { name, for: `${slug}, ${s.name}`, source: s.source, says: await says(this.db, s.source), before: '' });
    return name;
  }
  private async server(slug: string, r: AiRow): Promise<Record<string, unknown> | null> {
    const d = dataOf(r), of = async (s: Setting, header: boolean) => s.before + (s.source?.from === 'text' ? s.source.text : `\${${await this.variable(slug, s, header)}}`), map = async (l: Setting[] = [], header: boolean) => (l.length ? Object.fromEntries(await mapSeq(l, async (s) => [s.name, await of(s, header)])) : undefined);
    if (d.transport === 'api') return null;
    return d.transport === 'stdio' ? { type: 'stdio', command: d.command, args: d.args ?? [], env: await map(d.env, false) } : { type: d.transport, url: d.url, headers: await map(d.headers, true) };
  }
  async mcpJson(): Promise<string | null> {
    const all_ = (await mapSeq(this.servers, async (s) => [s.slug, await this.server(s.slug, s.row)] as const)).filter((x) => x[1]);
    return all_.length ? `${JSON.stringify({ mcpServers: Object.fromEntries(all_) }, null, 2)}\n` : null;
  }
  async mcpToml(): Promise<string | null> {
    const out: string[] = [];
    for (const { slug, row } of this.servers) {
      const d = dataOf(row), lines = [`[mcp_servers.${key(slug)}]`], fixed = (l: Setting[]) => l.filter((s) => s.source?.from === 'text').map((s) => [s.name, s.before + (s.source as { text: string }).text] as const), open = (l: Setting[]) => l.filter((s) => s.source?.from !== 'text');
      if (d.transport === 'api') continue;
      if (d.transport === 'sse') { this.notes.push(`Codex cannot use ${slug}: it speaks the older SSE.`); continue; }
      if (d.transport === 'stdio') {
        lines.push(`command = ${toml(d.command ?? '')}`, `args = [${(d.args ?? []).map(toml).join(', ')}]`);
        const vars = await mapSeq(open(d.env ?? []), (s) => this.variable(slug, s, false)), text = fixed(d.env ?? []);
        if (vars.length) lines.push(`env_vars = [${vars.map(toml).join(', ')}]`);
        if (text.length) lines.push('', `[mcp_servers.${key(slug)}.env]`, ...text.map(([n, v]) => `${key(n)} = ${toml(v)}`));
      } else {
        lines.push(`url = ${toml(d.url ?? '')}`);
        const text = fixed(d.headers ?? []), env: string[] = [];
        for (const s of open(d.headers ?? [])) {
          const v = await this.variable(slug, s, true);
          if (/^authorization$/i.test(s.name) && /^bearer $/i.test(s.before)) lines.push(`bearer_token_env_var = ${toml(v)}`);
          else { env.push(`${toml(s.name)} = ${toml(v)}`); if (s.before) this.vars.get(v)!.before = s.before; }
        }
        if (text.length) lines.push(`http_headers = { ${text.map(([n, v]) => `${toml(n)} = ${toml(v)}`).join(', ')} }`);
        if (env.length) lines.push(`env_http_headers = { ${env.join(', ')} }`);
      }
      out.push(lines.join('\n'));
    }
    return out.length ? `${out.join('\n\n')}\n` : null;
  }

  /** The agent itself. `inPlugin` leaves out what plugins may not say. */
  async agent(r: AiRow, o: { path: string; skills: string; scripts: string; inPlugin?: boolean }): Promise<string> {
    const d = dataOf(r), slug = this.slug(r, 'agent'), { ai, scripts } = await this.parts(d.uses), skills: string[] = [], servers: string[] = [], commands: string[] = [];
    for (const p of ai) {
      if (p.kind === 'skill') skills.push(this.skill(p, o.skills)); else if (p.kind === 'prompt') commands.push(this.prompt(p, o.skills));
      else if (p.kind === 'connection') { const s = this.connection(p); if (dataOf(p).transport !== 'api') servers.push(s); } else if (p.kind === 'config' && !o.inPlugin) this.config(p);
      else if (p.kind === 'plugin' && !o.inPlugin) { const s = this.slug(p, 'plugin'); if (this.to === 'claude') { await new Folder(this, `plugins/${s}`).plugin(p); this.notes.push(`Start with: claude --plugin-dir plugins/${s}`); } else this.notes.push(`“${p.name}” is a plugin for Claude Code. Codex does not get it.`); }
    }
    const tools = scripts.map((s) => ({ s, name: this.script(s, o.scripts) })), body = [r.body.trim(), tools.length ? `## Scripts\n\nRead a script before you run it.\n\n${tools.map((x) => `- \`${o.inPlugin ? '${CLAUDE_PLUGIN_ROOT}/scripts' : o.scripts}/${x.name}\`: ${x.s.description || x.s.name}`).join('\n')}` : ''].filter(Boolean).join('\n\n');
    const m = d.model ? await one<AiRow>(this.db, 'SELECT * FROM ai_assets WHERE id = ?', d.model) : null, md = m && dataOf(m), description = (r.description || r.name).replace(/\s+/g, ' ');
    if (this.to === 'codex') {
      const fits = md && /openai|codex/i.test(md.provider ?? ''), effort = d.effort === 'max' ? 'xhigh' : d.effort;
      if (md && !fits) this.notes.push(`The model ${md.model} is not one of OpenAI’s, so Codex uses its own.`);
      this.add(`${o.path}/${slug}.toml`, [`name = ${toml(slug)}`, `description = ${toml(description)}`, fits && md.model && `model = ${toml(md.model)}`, effort && `model_reasoning_effort = ${toml(effort)}`, `developer_instructions = ${tomlText([body, skills.length ? `Use these skills when they fit: ${skills.map((s) => `$${s}`).join(', ')}.` : ''].filter(Boolean).join('\n\n'))}`].filter(Boolean).join('\n') + '\n');
      return slug;
    }
    const fits = md && /anthropic|claude|bedrock|vertex/i.test(md.provider ?? ''), limited = d.tools?.length ? [...d.tools, ...servers.map((s) => `mcp__${s}__*`)] : [];
    if (md && !fits) this.notes.push(`The model ${md.model} is not one of Anthropic’s, so Claude Code uses the one of the session.`);
    this.add(`${o.path}/${slug}.md`, writeHead([`name: ${slug}`, `description: ${quoted(description)}`, limited.length > 0 && `tools: ${/: | #|^[^\w]/.test(limited.join(', ')) ? JSON.stringify(limited.join(', ')) : limited.join(', ')}`, !!fits && !!md.model && `model: ${quoted(md.model)}`, d.effort && `effort: ${d.effort}`,
      skills.length > 0 && `skills:\n${skills.slice(0, 32).map((s) => `  - ${s}`).join('\n')}`, servers.length > 0 && !o.inPlugin && `mcpServers:\n${servers.map((s) => `  - ${s}`).join('\n')}`, d.extra?.trim()], body));
    return slug;
  }
  config(r: AiRow): string { const d = dataOf(r), path = d.file || `${this.slug(r, 'config')}.md`; if (this.files.has(path)) this.notes.push(`Two configs are called ${path}. The last one is in here.`); this.add(path, r.body.endsWith('\n') ? r.body : `${r.body}\n`); return path; }
}

/** The same work inside a folder, with servers of its own. */
class Folder {
  constructor(private m: Maker, private root: string) {}
  async plugin(r: AiRow): Promise<void> {
    const m = this.m, d = dataOf(r), at = this.root ? `${this.root}/` : '', { ai } = await m.parts(d.uses), outer = m.servers; m.servers = [];
    for (const f of d.files ?? []) m.add(at + f.path, f.text, f.b64);
    for (const p of ai) {
      if (p.kind === 'skill') m.skill(p, `${at}skills`); else if (p.kind === 'prompt') m.prompt(p, `${at}skills`); else if (p.kind === 'connection') m.connection(p);
      else if (p.kind === 'agent') await m.agent(p, { path: `${at}agents`, skills: `${at}skills`, scripts: `${at}scripts`, inPlugin: true });
    }
    m.add(`${at}.claude-plugin/plugin.json`, `${JSON.stringify({ name: r.slug, displayName: r.name, version: d.version || undefined, description: r.description || undefined, author: d.author ? { name: d.author } : undefined, homepage: d.homepage || undefined }, null, 2)}\n`);
    const mcp = await m.mcpJson(); if (mcp) m.add(`${at}.mcp.json`, mcp);
    if (r.body.trim()) m.add(`${at}README.md`, `${r.body.trim()}\n`);
    m.servers = outer;
  }
}

const settings = (vars: Var[]) => (vars.length ? `## Variables\n\nSet these before you start. The values are in Atlas; press “Copy the variables” there.\n\n${vars.map((v) => `- \`${v.name}\`: ${v.says}${v.before ? `, with “${v.before.trim()} ” in front` : ''} (for ${v.for})`).join('\n')}\n` : '');

export async function bundle(db: DB, user: SessionUser, r: AiRow, to: Target): Promise<Bundle> {
  const m = new Maker(db, user, to), claude = to === 'claude', skills = claude ? '.claude/skills' : '.agents/skills';
  let main = '';
  const mcp = async () => { const t = claude ? await m.mcpJson() : await m.mcpToml(), path = claude ? '.mcp.json' : '.codex/config.toml'; if (t) m.add(path, m.files.has(path) && !claude ? `${m.files.get(path)!.text}\n${t}` : t); return path; };
  switch (r.kind) {
    case 'skill': main = `${m.skill(r, '')}/SKILL.md`; break;
    case 'prompt': main = `${r.slug}.md`; m.add(main, `${r.body.trim()}\n`); break;
    case 'config': main = m.config(r); break;
    case 'connection': m.connection(r); main = await mcp(); if (!m.files.size) m.add(main = `${r.slug}.md`, `# ${r.name}\n\n${dataOf(r).url ?? ''}\n\n${r.body.trim()}\n`); break;
    case 'model': { const d = dataOf(r); main = `${r.slug}.json`; m.add(main, `${JSON.stringify({ name: r.name, provider: d.provider, model: d.model, baseUrl: d.baseUrl || undefined, context: d.context ?? undefined, maxOutput: d.output ?? undefined }, null, 2)}\n`); break; }
    case 'plugin': await new Folder(m, '').plugin(r); main = '.claude-plugin/plugin.json'; if (!claude) m.notes.push('This is a plugin for Claude Code.'); break;
    case 'agent': {
      const slug = await m.agent(r, { path: claude ? '.claude/agents' : '.codex/agents', skills, scripts: 'scripts' });
      main = claude ? `.claude/agents/${slug}.md` : `.codex/agents/${slug}.toml`; await mcp();
      const vars = [...m.vars.values()];
      const how = claude ? `Unpack this into the folder you work in, and start Claude Code there. Then \`claude --agent ${slug}\` starts as this agent, or ask Claude to use it.` : `Unpack this into the folder you work in, start Codex there and trust the folder. Then ask it to use the agent ${slug}.`;
      const readme = `${[`# ${r.name}`, r.description, how, settings(vars).trim(), m.notes.length ? `## To know\n\n${m.notes.map((n) => `- ${n}`).join('\n')}` : '', 'From the AI library in Atlas.'].filter(Boolean).join('\n\n')}\n`;
      m.add(m.files.has('README.md') ? `README-${slug}.md` : 'README.md', readme);
    }
  }
  return { files: [...m.files.values()].sort((a, b) => (a.path === main ? -1 : b.path === main ? 1 : a.path < b.path ? -1 : 1)), vars: [...m.vars.values()], notes: [...new Set(m.notes)], main };
}

/** What a trial inside Atlas tells the model: the agent with its skills, as text. */
export async function instructions(db: DB, user: SessionUser, r: AiRow): Promise<{ text: string; model: { provider: string; id: string } | null; left: string[] }> {
  const m = new Maker(db, user, 'claude'), d = dataOf(r), { ai, scripts } = await m.parts(d.uses), model = r.kind === 'agent' && d.model ? await one<AiRow>(db, 'SELECT * FROM ai_assets WHERE id = ?', d.model) : r.kind === 'model' ? r : null, md = model && dataOf(model);
  const skill = (s: AiRow) => `<skill name="${s.slug}">\n${s.description}\n\n${s.body}\n${(dataOf(s).files ?? []).filter((f) => !f.b64 && f.text.length < 20_000).map((f) => `<file path="${f.path}">\n${f.text}\n</file>`).join('\n')}\n</skill>`;
  const text = [r.kind === 'model' ? '' : r.kind === 'skill' ? skill(r) : r.body, ...ai.filter((x) => x.kind === 'skill').map(skill), ...ai.filter((x) => x.kind === 'config').map((c) => `<file path="${dataOf(c).file || c.slug}">\n${c.body}\n</file>`), ...scripts.map((s) => `<script name="${s.name}">\n${s.description}\n${s.body}\n</script>`)].filter(Boolean).join('\n\n');
  return { text, model: md?.model ? { provider: md.provider ?? '', id: md.model } : null, left: ai.filter((x) => x.kind === 'connection' || x.kind === 'plugin').map((x) => x.name) };
}
