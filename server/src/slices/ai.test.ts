import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { list, readHead, scalar } from '../ai/head.js';
import { unzip, zip } from '../lib/zip.js';
import { del, get, makeTestApp, post, put, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp;
beforeEach(async () => { t = await makeTestApp(); return async () => { vi.unstubAllGlobals(); await t.close(); }; });
const make = async (o: object, url = '/api/ai') => { const r = await post(t, url, { name: 'X', ...o } as Rec); expect(r.statusCode, r.body).toBe(201); return r.json() as Rec; };
const b64 = (s: string | Buffer) => (typeof s === 'string' ? Buffer.from(s) : s).toString('base64'), take = (files: { path: string; data: string }[], o: object = {}) => post(t, '/api/ai/import', { files, dry: false, ...o });
const bundle = async (id: string, to = 'claude') => (await get(t, `/api/ai/${id}/bundle?for=${to}`)).json() as Rec, file = (b: Rec, path: string) => b.files.find((f: Rec) => f.path === path)?.text as string;
const C = 'exampleco', MINE = `/api/companies/${C}/ai`;
const python = (code: string, input: string, ...args: string[]) => JSON.parse(execFileSync('python3', ['-I', '-c', code, ...args], { input, encoding: 'utf8' })) as Rec;
const provider = (sent: Rec[], text: string) => vi.stubGlobal('fetch', async (_u: string, o: Rec) => { sent.push(JSON.parse(o.body)); return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { headers: { 'content-type': 'application/json' } }); });

/** An agent with everything. */
async function whole() {
  const pw = (await post(t, `/api/companies/${C}/passwords`, { name: 'Ticket key', username: 'svc', password: 'tk-777' })).json(), key = { from: 'password', id: pw.id };
  const model = await make({ kind: 'model', name: 'Opus', data: { provider: 'Anthropic', model: 'claude-opus-5-6', key } });
  const skill = await make({ kind: 'skill', name: 'Triage a ticket', description: 'Use when a ticket: arrives', body: '# Triage\nRead it.', data: { files: [{ path: 'reference/levels.md', text: 'P1' }] } });
  const prompt = await make({ kind: 'prompt', name: 'Greet', body: 'Greet {{Reader}} for $5, {{other}}', params: [{ name: 'Reader', label: 'Who reads it' }] });
  const web = await make({ kind: 'connection', name: 'Tickets', data: { transport: 'http', url: 'https://mcp.example.com/mcp', headers: [{ name: 'Authorization', before: 'Bearer ', source: key }, { name: 'X-Region', source: { from: 'text', text: 'us' } }, { name: 'X-Key', source: key }] } });
  const local = await make({ kind: 'connection', name: 'Files', data: { transport: 'stdio', command: 'npx', args: ['-y', 'files-mcp'], env: [{ name: 'FILES_TOKEN', source: key }, { name: 'LEVEL', source: { from: 'text', text: 'info' } }] } });
  const script = (await post(t, '/api/scripts', { name: 'Disks', body: 'Get-Volume', description: 'Free space' })).json();
  const agent = await make({ kind: 'agent', name: 'Service desk', description: 'First look at new tickets', body: 'You sort tickets.', data: { model: model.id, effort: 'high', tools: ['Read', 'Grep'], uses: [skill.id, prompt.id, web.id, local.id, script.id] } });
  return { pw, model, skill, prompt, web, local, script, agent };
}

it('keeps a library and what belongs to clients, with history and copies', async () => {
  const a = await make({ kind: 'prompt', name: 'Größe & mehr', body: 'one' }), c = await make({ kind: 'prompt', name: 'Own' }, MINE), ids = async (url: string) => (await get(t, url)).json().items.map((x: Rec) => x.id);
  expect(a).toMatchObject({ slug: 'grosse-mehr', company: '', status: 'active' });
  expect([await ids('/api/ai?kind=prompt'), await ids('/api/ai?kind=agent'), await ids(MINE)]).toEqual([[a.id], [], [c.id]]);
  const b = (await put(t, `/api/ai/${a.id}`, { body: 'two', was: a.updated })).json(); expect(b).toMatchObject({ versions: 1, body: 'two' });
  expect((await put(t, `/api/ai/${a.id}`, { body: 'x', was: a.updated })).statusCode).toBe(409);
  const [v] = (await get(t, `/api/ai/${a.id}/versions`)).json().items; expect((await get(t, `/api/ai/${a.id}/versions/${v.id}`)).json().body).toBe('one');
  expect((await post(t, `/api/ai/${a.id}/copy`, { companyId: C })).json()).toMatchObject({ company: C, from: a.id, fromAt: b.updated });
  await post(t, '/api/records/archive', { items: [{ type: 'ai', id: a.id }], archived: true });
  const ws = (await get(t, '/api/workspace')).json(); expect(ws.ai.some((x: Rec) => x.id === a.id)).toBe(false); expect(ws.museum.some((x: Rec) => x.type === 'ai' && x.id === a.id)).toBe(true);
  expect((await put(t, `/api/records/ai/${c.id}/labels`, { labelIds: [] })).statusCode).toBe(200); expect((await get(t, '/api/search?q=Own')).body).toContain(c.id);
});

it('writes an agent for Claude Code, without a secret in it', async () => {
  const w = await whole(), b = await bundle(w.agent.id);
  expect(b.files.map((f: Rec) => f.path)).toEqual(['.claude/agents/service-desk.md', '.claude/skills/greet/SKILL.md', '.claude/skills/triage-a-ticket/SKILL.md', '.claude/skills/triage-a-ticket/reference/levels.md', '.mcp.json', 'README.md', 'scripts/Disks.ps1']);
  expect(file(b, '.claude/agents/service-desk.md')).toBe('---\nname: service-desk\ndescription: First look at new tickets\ntools: Read, Grep, mcp__tickets__*, mcp__files__*\nmodel: claude-opus-5-6\neffort: high\nskills:\n  - triage-a-ticket\nmcpServers:\n  - tickets\n  - files\n---\n\nYou sort tickets.\n\n## Scripts\n\nRead a script before you run it.\n\n- `scripts/Disks.ps1`: Free space\n');
  expect(file(b, '.claude/skills/triage-a-ticket/SKILL.md')).toBe('---\nname: triage-a-ticket\ndescription: "Use when a ticket: arrives"\n---\n\n# Triage\nRead it.\n');
  expect(file(b, '.claude/skills/greet/SKILL.md')).toBe('---\nname: greet\ndescription: Greet\ndisable-model-invocation: true\narguments: [Reader]\nargument-hint: "[Reader]"\n---\n\nGreet $Reader for \\$5, {{other}}\n');
  expect(JSON.parse(file(b, '.mcp.json'))).toEqual({ mcpServers: { tickets: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer ${TICKETS_AUTHORIZATION}', 'X-Region': 'us', 'X-Key': '${TICKETS_X_KEY}' } }, files: { type: 'stdio', command: 'npx', args: ['-y', 'files-mcp'], env: { FILES_TOKEN: '${FILES_TOKEN}', LEVEL: 'info' } } } });
  expect(file(b, 'README.md')).toContain('`FILES_TOKEN`: “Ticket key” under Passwords'); expect(JSON.stringify(b)).not.toContain('tk-777');
  const z = await get(t, `/api/ai/${w.agent.id}/download`), files = unzip(z.rawPayload);
  expect(z.headers['content-disposition']).toContain('service-desk-claude.zip'); expect(files.find((f) => f.path === 'scripts/Disks.ps1')!.bytes.toString('utf8')).toBe('\uFEFFGet-Volume');
  // Another program reads the archive too.
  const dir = mkdtempSync(join(tmpdir(), 'atlas-zip-')), path = join(dir, 'a.zip');
  try { writeFileSync(path, z.rawPayload); expect(python('import sys,json,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps(z.namelist()))', '', path)).toEqual(files.map((f) => f.path)); } finally { rmSync(dir, { recursive: true }); }
});

it('writes the same for Codex, in TOML that parses', async () => {
  const w = await whole(), b = await bundle(w.agent.id, 'codex'), read = (s: string) => python('import sys,json,tomllib; print(json.dumps(tomllib.loads(sys.stdin.read())))', s), agent = read(file(b, '.codex/agents/service-desk.toml'));
  expect(agent).toMatchObject({ name: 'service-desk', description: 'First look at new tickets', model_reasoning_effort: 'high' }); expect(agent.model).toBeUndefined(); expect(agent.developer_instructions).toMatch(/^You sort tickets\.[\s\S]*\$triage-a-ticket/);
  expect(read(file(b, '.codex/config.toml'))).toEqual({ mcp_servers: { tickets: { url: 'https://mcp.example.com/mcp', bearer_token_env_var: 'TICKETS_AUTHORIZATION', http_headers: { 'X-Region': 'us' }, env_http_headers: { 'X-Key': 'TICKETS_X_KEY' } }, files: { command: 'npx', args: ['-y', 'files-mcp'], env_vars: ['FILES_TOKEN'], env: { LEVEL: 'info' } } } });
  expect(file(b, '.agents/skills/greet/SKILL.md')).toContain('Ask for these when they were not given: Who reads it.'); expect(b.notes.join()).toContain('not one of OpenAI’s');
});

it('hands out the keys only to people who may see them, and writes it down', async () => {
  const w = await whole(), keys = (id: string, token?: string) => post(t, `/api/ai/${id}/keys`, {}, token), r = await keys(w.agent.id);
  expect(r.headers['cache-control']).toBe('no-store');
  expect(r.json().items).toEqual([{ name: 'TICKETS_AUTHORIZATION', for: 'tickets, Authorization', value: 'tk-777' }, { name: 'TICKETS_X_KEY', for: 'tickets, X-Key', value: 'tk-777' }, { name: 'FILES_TOKEN', for: 'files, FILES_TOKEN', value: 'tk-777' }]);
  expect((await keys(w.model.id)).json().items).toMatchObject([{ name: 'ANTHROPIC_API_KEY', value: 'tk-777' }]);
  expect((await t.db.prepare("SELECT action FROM activity_log WHERE title = 'Ticket key' AND action ILIKE 'used%'").all() as Rec[]).map((x) => x.action)).toEqual(['used for “Service desk”:', 'used for “Opus”:']);
  const no = await keys(w.agent.id, await t.addUser('tech@example.com')); expect(no.body).not.toContain('tk-777'); expect(no.json().items[0].error).toMatch(/gone/);
  const typed = [{ transport: 'http', url: 'https://x.example', headers: [{ name: 'Authorization', before: 'Bearer ', source: { from: 'text', text: 'abcdef123' } }] }, { transport: 'stdio', command: 'x', args: ['--api-key=abcdef123456'] }, { transport: 'http', url: 'https://x.example/?api_key=abcdef123' }];
  for (const data of typed) expect((await post(t, '/api/ai', { kind: 'connection', name: 'Bad', data })).json().error.message).toMatch(/under Passwords/);
});

it('makes a plugin, and notices what cannot be a part', async () => {
  const w = await whole(), plugin = await make({ kind: 'plugin', name: 'Desk tools', description: 'For the desk', body: '# Desk', data: { uses: [w.agent.id, w.skill.id, w.web.id], version: '1.2.0', author: 'Us', files: [{ path: 'hooks/hooks.json', text: '{"hooks":{}}' }] } }), b = await bundle(plugin.id);
  expect(JSON.parse(file(b, '.claude-plugin/plugin.json'))).toEqual({ name: 'desk-tools', displayName: 'Desk tools', version: '1.2.0', description: 'For the desk', author: { name: 'Us' } });
  expect(b.files.map((f: Rec) => f.path)).toEqual(expect.arrayContaining(['agents/service-desk.md', 'skills/triage-a-ticket/SKILL.md', 'skills/greet/SKILL.md', '.mcp.json', 'hooks/hooks.json', 'README.md', 'scripts/Disks.ps1']));
  expect(file(b, 'agents/service-desk.md')).not.toContain('mcpServers'); expect(Object.keys(JSON.parse(file(b, '.mcp.json')).mcpServers)).toEqual(['tickets', 'files']);
  expect((await post(t, '/api/ai', { kind: 'plugin', name: 'P', data: { uses: [w.model.id] } })).statusCode).toBe(400);
  const own = await make({ kind: 'skill', name: 'Own' }, MINE); expect((await post(t, '/api/ai', { kind: 'agent', name: 'A', data: { uses: [own.id] } })).json().error.message).toMatch(/another client/);
  const mine = await make({ kind: 'agent', name: 'Mine', data: { uses: [own.id, w.skill.id] } }, MINE), copy = (await post(t, `/api/ai/${mine.id}/copy`, { companyId: null })).json(); expect(copy.data.uses).toEqual([w.skill.id]);
  // A plugin in an agent that is itself in the plugin ends somewhere.
  await put(t, `/api/ai/${w.agent.id}`, { data: { uses: [plugin.id] } }); expect((await get(t, `/api/ai/${w.agent.id}/bundle`)).statusCode).toBe(200);
  expect((await del(t, `/api/ai/${w.skill.id}`)).statusCode).toBe(200); expect((await get(t, `/api/ai/${mine.id}`)).json().data.uses).toEqual([own.id]);
});

it('keeps files with a skill', async () => {
  const s = await make({ kind: 'skill', name: 'S' }), add = (files: object[], more: object = {}) => post(t, `/api/ai/${s.id}/files`, { files, ...more } as Rec);
  expect((await add([{ path: 'a/b.md', text: 'x' }, { path: 'logo.png', text: b64(Buffer.from([0, 1, 255])), b64: true }])).json().data.files).toEqual([{ path: 'a/b.md', size: 1, b64: false, text: 'x' }, { path: 'logo.png', size: 3, b64: true }]);
  expect((await add([{ path: 'c.md', text: 'x' }], { rename: 'a/b.md' })).json().data.files.map((f: Rec) => f.path)).toEqual(['c.md', 'logo.png']);
  for (const path of ['../x', '/etc/passwd', 'a/../../b', 'C:\\x', 'SKILL.md']) expect((await add([{ path, text: 'x' }])).statusCode, path).toBe(400);
  expect((await del(t, `/api/ai/${s.id}/files?path=c.md`)).json().data.files).toHaveLength(1); expect((await get(t, '/api/ai')).json().items[0].data.files[0].text).toBeUndefined();
});

it('reads back what it wrote', async () => {
  const w = await whole(), at = { path: 'agent.zip', data: b64((await get(t, `/api/ai/${w.agent.id}/download`)).rawPayload) }, dry = (await take([at], { dry: true, companyId: C })).json();
  expect(dry.items.map((i: Rec) => i.kind).sort()).toEqual(['agent', 'connection', 'connection', 'skill', 'skill']); expect(dry.leftOut).toBe(2); expect(dry.items.every((i: Rec) => !i.exists)).toBe(true);
  const made = (await take([at], { companyId: C })).json().items as Rec[], agent = made.find((i) => i.kind === 'agent')!, skill = made.find((i) => i.slug === 'triage-a-ticket')!;
  expect(agent).toMatchObject({ company: C, description: 'First look at new tickets' }); expect(agent.data).toMatchObject({ effort: 'high', tools: ['Read', 'Grep'], extra: 'model: claude-opus-5-6' }); expect(agent.data.uses).toHaveLength(3);
  expect(skill).toMatchObject({ description: 'Use when a ticket: arrives', body: '# Triage\nRead it.' }); expect(skill.data.files).toMatchObject([{ path: 'reference/levels.md' }]);
  const again = file(await bundle(agent.id), '.claude/agents/service-desk.md'); expect(again).toContain('model: claude-opus-5-6'); expect(again).toContain('mcp__tickets__*');
});

it('reads a plugin out of a repository', async () => {
  const files = [['tools/.claude-plugin/plugin.json', '{"name":"tools","version":"2.0.0","author":{"name":"Me"}}'], ['tools/skills/a/SKILL.md', '---\nname: a\ndescription: >-\n  Folded\n  text\nallowed-tools: Read\n---\nDo a'], ['tools/skills/a/run.sh', 'ls'], ['tools/agents/b.md', '---\nname: b\ndescription: B\nskills:\n  - a\n---\nBe b'], ['tools/hooks/hooks.json', '{}'], ['LICENSE', 'MIT']];
  const got = (await take([{ path: 'p.zip', data: b64(zip(files.map(([path, s]) => ({ path: `repo-main/${path}`, bytes: Buffer.from(s!) })))) }])).json().items as Rec[], p = got.find((i) => i.kind === 'plugin')!, a = got.find((i) => i.slug === 'a')!, b = got.find((i) => i.slug === 'b')!;
  expect(got).toHaveLength(3); expect(p.data).toMatchObject({ version: '2.0.0', author: 'Me', files: [{ path: 'hooks/hooks.json' }] }); expect(p.data.uses.sort()).toEqual([a.id, b.id].sort());
  expect(b.data.uses).toEqual([a.id]); expect(a).toMatchObject({ description: 'Folded text', data: { extra: 'allowed-tools: Read', files: [{ path: 'run.sh' }] } });
});

it('leaves secrets behind when it imports connections', async () => {
  const json = { mcpServers: { gh: { command: 'npx', args: ['-y', 'x', '--token', 'ghp_abcdefghijklmnopqrstuvwxyz123456'], env: { GITHUB_TOKEN: 'abcdef123456', DEBUG: '1', OTHER: '${OTHER}' } }, web: { type: 'http', url: 'https://x.example/mcp?api_key=abcdef99', headers: { Authorization: 'Bearer zzzzzz99' } } } };
  const r = await take([{ path: 'mcp.json', data: b64(JSON.stringify(json)) }]); expect(r.statusCode, r.body).toBe(201); expect(r.body).not.toMatch(/ghp_|abcdef|zzzz/);
  const [gh, web] = r.json().items as Rec[];
  expect(gh!.data.env).toEqual([{ name: 'GITHUB_TOKEN', before: '', source: null }, { name: 'DEBUG', before: '', source: { from: 'text', text: '1' } }, { name: 'OTHER', before: '', source: null }]); expect(gh!.data.args.at(-1)).toBe('${GH_KEY}');
  expect(web!.data).toMatchObject({ url: 'https://x.example/mcp?api_key=${WEB_KEY}', headers: [{ name: 'Authorization', before: 'Bearer ', source: null }] });
});

it('tells the kinds apart, and refuses broken archives', async () => {
  const why = async (data: Buffer) => (await take([{ path: 'x.zip', data: b64(data) }])).json().error.message as string;
  expect(await why(Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(40)]))).toMatch(/cannot be read/); expect(await why(zip([{ path: 'a/../../x.md', bytes: Buffer.from('x') }]))).toMatch(/not allowed/);
  expect(await why(zip([{ path: 'x.md', bytes: Buffer.alloc(13_000_000) }]))).toMatch(/too large/);
  const files: [string, string, string][] = [['CLAUDE.md', '# x', 'config'], ['note.md', 'Hi', 'prompt'], ['rev.md', '---\nname: rev\ntools: Read\n---\nx', 'agent'], ['c.toml', 'model = "x"', 'config'], ['r.toml', 'name = "r"\ndeveloper_instructions = """\nBe r\n"""', 'agent'], ['SKILL.md', '---\nname: s\n---\nx', 'skill'], ['settings.json', '{"a":1}', 'config']];
  for (const [path, s, kind] of files) expect((await take([{ path, data: b64(s) }])).json().items.map((i: Rec) => i.kind), path).toEqual([kind]);
  const h = readHead('---\nname: "a: b"\nd: |\n  one\n  two\nt: Read, Bash(git add *, x)\nl:\n  - a\n  - "b"\nm: [x, y]\nn:\n  - k: 1\n---\n\nText\n')!, f = (k: string) => h.fields.get(k);
  expect([scalar(f('name')), scalar(f('d')), list(f('t')), list(f('l')), list(f('m')), list(f('n')), h.body, readHead('no head')]).toEqual(['a: b', 'one\ntwo', ['Read', 'Bash(git add *, x)'], ['a', 'b'], ['x', 'y'], null, 'Text', null]);
});

it('talks as the agent, with its model and without secrets', async () => {
  const w = await whole(), sent: Rec[] = []; await put(t, '/api/admin/ai', { provider: 'anthropic', key: 'k' }); await put(t, `/api/ai/${w.skill.id}`, { body: '$Password = "Sup3r-S3cret"' });
  provider(sent, 'Hello');
  expect((await post(t, `/api/ai/${w.agent.id}/try`, { turns: [{ role: 'user', text: 'Hi' }] })).json()).toMatchObject({ text: 'Hello', model: 'claude-opus-5-6', left: ['Tickets', 'Files'], hidden: 1 });
  expect(sent[0]!.system).toMatch(/^You sort tickets\.[\s\S]*<skill name="triage-a-ticket">[\s\S]*HIDDEN_SECRET_1/); expect(JSON.stringify(sent)).not.toContain('Sup3r');
  sent.length = 0; provider(sent, 'Shorter.\n<text>\nA\n```\nb\n```\n</text>');
  expect((await post(t, '/api/assistant/script', { kind: 'agent', name: 'A', body: 'long', turns: [{ role: 'user', text: 'Shorter' }] })).json()).toMatchObject({ text: 'Shorter.', code: 'A\n```\nb\n```' }); expect(sent[0]!.system).toContain('its system prompt');
});

it('offers prompts through MCP, and never fills a password into one', async () => {
  const w = await whole(), rpc = async (method: string, p: object = {}) => (await post(t, '/api/mcp', { jsonrpc: '2.0', id: 1, method, params: p })).json().result as Rec;
  expect((await rpc('prompts/list')).prompts).toEqual([{ name: w.prompt.id, title: 'Greet', description: 'Greet', arguments: [{ name: 'Reader', description: 'Who reads it', required: false }] }]);
  expect((await rpc('prompts/get', { name: 'greet', arguments: { Reader: 'Ada' } })).messages[0].content.text).toBe('Greet Ada for $5, {{other}}');
  expect((await rpc('tools/call', { name: 'read', arguments: { type: 'ai', id: w.agent.id } })).content[0].text).toMatch(/Kind: Agent[\s\S]*Triage a ticket \(ai, skill ai_/);
  const f = (await post(t, `/api/ai/${w.prompt.id}/fill`, { values: { Reader: { from: 'password', id: w.pw.id, part: 'password' } } })).json(); expect(f.values[0].error).toMatch(/Leave passwords out/);
  expect((await put(t, `/api/ai/${w.prompt.id}`, { params: [{ name: 'P', type: 'secret' }] })).statusCode).toBe(400);
});
