/* The look-up tools, the two provider formats against stand-ins, and the MCP server. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestApp, get, post, put, type TestApp } from './test-helpers.js';

let t: TestApp;
beforeEach(async () => { t = await makeTestApp(); });
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });
const rpc = (method: string, params: object = {}, headers: Record<string, string> = {}) => t.app.inject({ method: 'POST', url: '/api/mcp', payload: { jsonrpc: '2.0', id: 1, method, params }, headers });
const key = async (scope = 'all') => ({ authorization: `Bearer ${(await post(t, '/api/admin/api-keys', { name: 'mcp', scope })).json().key}` });
const call = async (h: Record<string, string>, name: string, args: object) => { const r = (await rpc('tools/call', { name, arguments: args }, h)).json().result; return { text: r.content[0].text as string, failed: !!r.isError }; };

describe('MCP', () => {
  it('speaks the protocol to a key and to nobody else', async () => {
    const h = await key();
    expect((await rpc('initialize')).statusCode).toBe(401);
    expect((await rpc('initialize', { protocolVersion: '2025-03-26' }, h)).json().result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: {} } });
    expect((await t.app.inject({ method: 'POST', url: '/api/mcp', payload: { jsonrpc: '2.0', method: 'notifications/initialized' }, headers: h })).statusCode).toBe(202);
    expect((await rpc('tools/list', {}, h)).json().result.tools.map((x: { name: string }) => x.name)).toEqual(['search', 'read', 'list', 'expiring']);
    expect((await rpc('resources/list', {}, h)).json().error.code).toBe(-32601);
  });
  it('finds and reads records, and hands out no secret', async () => {
    const h = await key(), w = (await get(t, '/api/workspace')).json(), pw = w.passwords[0];
    await put(t, `/api/passwords/${pw.id}`, { password: 'top-secret-1', notes: 'the pin is 9999' });
    const layout = (await post(t, '/api/admin/asset-layouts', { name: 'Doors', fields: [{ id: 'c', label: 'Door code', type: 'secret' }, { id: 'w', label: 'Where', type: 'text' }] })).json();
    const door = (await post(t, '/api/companies/exampleco/assets', { layoutId: layout.id, name: 'Front door', fields: [{ fieldId: 'c', value: 'top-secret-2' }, { fieldId: 'w', value: 'Lobby' }] })).json();
    await post(t, '/api/vault', { name: 'My bank', password: 'x' });
    expect((await call(h, 'search', { query: 'lobby front' })).text).toBe(`asset ${door.id}: Front door [Doors] (ExampleCo) … Doors Door code Where Lobby …`.replace('Door code ', ''));
    expect((await call(h, 'read', { type: 'asset', id: door.id })).text).toContain('Door code: (secret, open it in Atlas)\nWhere: Lobby');
    const login = (await call(h, 'read', { type: 'password', id: pw.id })).text;
    expect(login).toContain(pw.username);
    const everything = [login, ...await Promise.all(['client', 'asset', 'article', 'password', 'process', 'website', 'network', 'rack'].map(async (type) => (await call(h, 'list', { type })).text)), (await call(h, 'search', { query: 'secret' })).text, (await call(h, 'search', { query: 'bank' })).text].join('\n');
    expect(everything).not.toMatch(/top-secret|9999|My bank|v1:/);
    expect((await call(h, 'read', { type: 'network', id: w.networks[0].id })).text).toContain('In use: 4 of 254');
    expect(await call(h, 'list', { type: 'asset', client: 'Nobody' })).toEqual({ text: 'There is no client “Nobody”', failed: true });
    expect((await call(h, 'expiring', { days: 3650 })).text).toContain('Next Battery Replacement');
  });
  it('stays with the client of the key and the rights of its maker', async () => {
    const other = (await post(t, '/api/companies', { name: 'Other' })).json().id, h = await key(other), w = (await get(t, '/api/workspace')).json();
    expect((await call(h, 'list', { type: 'client' })).text).toBe(`1 in all\nclient ${other}: Other`);
    expect((await call(h, 'search', { query: 'server' })).text).toBe('Nothing found');
    expect((await call(h, 'read', { type: 'asset', id: w.assets[0].id })).failed).toBe(true);
    const tech = await t.addUser('tech@ariat.local'), id = (await t.db.prepare("SELECT id FROM users WHERE email = 'tech@ariat.local'").get() as { id: string }).id; void tech;
    const mine = await key(); await t.db.prepare('UPDATE api_keys SET created_by = ?').run(id);
    expect((await call(mine, 'list', { type: 'password' })).text).toBe('None');
  });
});

describe('the assistant', () => {
  type Req = { url: string; headers: Record<string, string>; body: any };
  const provider = (...answers: object[]) => { const seen: Req[] = []; vi.stubGlobal('fetch', async (u: URL, init: { headers: Record<string, string>; body: string }) => { seen.push({ url: String(u), headers: init.headers, body: JSON.parse(init.body) }); return new Response(JSON.stringify(answers.shift() ?? { error: { message: 'no more' } }), { status: 200 }); }); return seen; };
  const ask = (text: string) => post(t, '/api/assistant', { turns: [{ role: 'user', text }] });

  it('is off at first, then works in rounds with Anthropic and names what it read', async () => {
    expect((await ask('Hi')).json().error.message).toContain('The assistant is off');
    expect((await put(t, '/api/admin/ai', { provider: 'anthropic' })).json().error.details.key).toBe('Enter the API key');
    const s = await put(t, '/api/admin/ai', { provider: 'anthropic', key: 'sk-ant-xyz' });
    expect(s.json()).toMatchObject({ provider: 'anthropic', hasKey: true });
    expect(JSON.stringify([s.json(), await t.db.prepare('SELECT * FROM settings').all(), (await get(t, '/api/workspace')).json()])).not.toContain('sk-ant-xyz');
    const nas = (await get(t, '/api/workspace')).json().assets.find((a: { layout: string }) => a.layout === 'nas');
    const thinking = { type: 'thinking', thinking: '', signature: 'sig' };
    const seen = provider(
      { stop_reason: 'tool_use', content: [thinking, { type: 'tool_use', id: 'a', name: 'read', input: { type: 'asset', id: nas.id } }, { type: 'tool_use', id: 'b', name: 'read', input: { type: 'asset', id: 'nope' } }] },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'The NAS is an RS1221+.' }] });
    expect((await ask('Which NAS?')).json()).toEqual({ text: 'The NAS is an RS1221+.', sources: [{ type: 'asset', id: nas.id, name: nas.name }] });
    expect(seen[0]!).toMatchObject({ url: 'https://api.anthropic.com/v1/messages', headers: { 'x-api-key': 'sk-ant-xyz', 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' }, body: { model: 'claude-opus-5-6', thinking: { type: 'adaptive' }, output_config: { effort: 'medium' }, fallbacks: 'default' } });
    expect(Object.keys(seen[0]!.body)).not.toEqual(expect.arrayContaining(['temperature']));
    const [, model, results] = seen[1]!.body.messages; // both results in one message, the model's own words unchanged
    expect(model.content[0]).toEqual(thinking);
    expect(results.content).toMatchObject([{ type: 'tool_result', tool_use_id: 'a', content: expect.stringContaining('RS1221+') }, { tool_use_id: 'b', is_error: true, content: 'There is no such record' }]);
    provider({ stop_reason: 'refusal', content: [] });
    expect((await ask('x')).json().text).toBe('The model declined to answer this question.');
  });

  it('knows which record is open, and names none that is not theirs to see', async () => {
    await put(t, '/api/admin/ai', { provider: 'anthropic', key: 'sk-ant-xyz' });
    const w = (await get(t, '/api/workspace')).json(), nas = w.assets.find((a: { layout: string }) => a.layout === 'nas'), done = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Yes.' }] };
    const seen = provider(done, done, done, done), turns = [{ role: 'user', text: 'Is it covered?' }], sent = (i: number) => seen[i]!.body.messages[0].content as string;
    await post(t, '/api/assistant', { turns, page: { type: 'asset', id: nas.id } });
    expect(sent(0)).toMatch(/^Is it covered\?\n\n\(Open in Atlas while asking: asset /);
    expect(sent(0)).toContain(`${nas.id}: ${nas.name} [`);
    await post(t, '/api/assistant', { turns, page: { type: 'company', id: 'exampleco' } });
    expect(sent(1)).toContain('client exampleco: ExampleCo');
    await post(t, '/api/assistant', { turns, page: { type: 'users', id: 'x' } });
    const tech = await t.addUser('tech@ariat.local');
    expect((await t.as(tech, { method: 'POST', url: '/api/assistant', payload: { turns, page: { type: 'password', id: w.passwords[0].id } } })).statusCode).toBe(200);
    expect([sent(2), sent(3)]).toEqual(['Is it covered?', 'Is it covered?']);
  });

  it('works with a compatible service, without a key if it needs none', async () => {
    await put(t, '/api/admin/ai', { provider: 'openai', baseUrl: 'http://ollama.lan:11434/v1', model: 'qwen3' });
    const seen = provider({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'list', arguments: '{"type":"client"}' } }, { id: 'c2', type: 'function', function: { name: 'list', arguments: '{broken' } }] } }] }, { choices: [{ message: { role: 'assistant', content: 'One client.' } }] });
    expect((await ask('How many clients?')).json().text).toBe('One client.');
    expect([seen[0]!.url, seen[0]!.headers.Authorization]).toEqual(['http://ollama.lan:11434/v1/chat/completions', undefined]);
    expect(seen[1]!.body.messages.slice(-2)).toMatchObject([{ role: 'tool', tool_call_id: 'c1', content: expect.stringContaining('ExampleCo') }, { tool_call_id: 'c2', content: 'The arguments were not valid JSON' }]);
    await put(t, '/api/admin/ai', { key: 'k2' });
    expect((await put(t, '/api/admin/ai', { baseUrl: 'https://elsewhere.example/v1' })).json().hasKey).toBe(false);
  });
});
