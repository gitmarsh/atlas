/* The assistant as an administrator: everything there is to do, with their rights, with a click where it matters, and without
   a secret on its way to the provider. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIONS, asks, closed, findActions, routeOf } from '../assistant/actions.js';
import { del, get, makeTestApp, post, put, type TestApp } from './test-helpers.js';

let t: TestApp;
beforeEach(async () => { t = await makeTestApp(); await put(t, '/api/admin/ai', { provider: 'anthropic', key: 'sk-ant-xyz' }); });
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });
type Call = [method: string, path: string, body?: unknown, more?: object] | ((last: string) => [method: string, path: string, body?: unknown]);
/** A model that makes these calls one after another and then says something, which may quote the last result. */
const model = (calls: Call[], say: string | ((last: string) => string) = 'Ready.') => {
  const sent: any[] = [], results: { text: string; failed: boolean }[] = []; let i = 0;
  vi.stubGlobal('fetch', async (_u: URL, init: { body: string }) => {
    const body = JSON.parse(init.body); sent.push(body);
    const back = body.messages.at(-1).content; if (Array.isArray(back)) results.push({ text: back[0].content, failed: !!back[0].is_error });
    const last = results.at(-1)?.text ?? '', next = calls[i++], c = typeof next === 'function' ? next(last) : next;
    return new Response(JSON.stringify(c ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `c${i}`, name: 'atlas', input: { method: c[0], path: c[1], ...(c[2] === undefined ? {} : { body: c[2] }), ...c[3] } }] } : { stop_reason: 'end_turn', content: [{ type: 'text', text: typeof say === 'string' ? say : say(last) }] }), { status: 200 });
  });
  return { sent, results };
};
const ask = async (token?: string, files?: object[]) => (await post(t, '/api/assistant', { files, turns: [{ role: 'user', text: 'Please do it' }] }, token)).json();
const log = async () => await t.db.prepare('SELECT actor_name AS who, action, title FROM activity_log ORDER BY seq DESC LIMIT 5').all() as { who: string; action: string; title: string }[];

describe('what there is to do', () => {
  it('has every route of Atlas, or a reason why not', () => {
    const name = (m: string, u: string) => `${m} ${u}`, known = new Set(ACTIONS.map((a) => name(a.method, a.url)));
    expect(t.app.ctx.routes.map((r) => name(r.method, r.url)).filter((n) => !known.has(n) && !closed(...(n.split(' ') as [string, string])))).toEqual([]);
    const real = new Set(t.app.ctx.routes.map((r) => name(r.method, r.url)));
    expect([...known].filter((n) => !real.has(n))).toEqual([]);
    expect(known.size).toBe(ACTIONS.length); // none twice
    // Of administration only what needs a picture or a browser is left out.
    expect([...new Set(t.app.ctx.routes.filter((r) => r.url.startsWith('/api/admin/') && closed(r.method, r.url)).map((r) => r.url.replace(/branding\/\w+/, 'branding/…')))].sort()).toEqual(['/api/admin/ai/test', '/api/admin/integrations/:id/signin', '/api/admin/integrations/signin']);
  });
  it('asks for a click where something is lost, leaves the house or changes who may do what', () => {
    const q = (m: string, u: string, b?: object, acts: 'ask' | 'all' = 'ask') => asks(acts, ACTIONS.find((a) => a.method === m && a.url === u)!, b);
    expect(ACTIONS.filter((a) => a.method === 'DELETE' && !q('DELETE', a.url))).toEqual([]);
    expect(ACTIONS.filter((a) => a.method !== 'GET' && /users|groups|api-keys|settings|mail|backup|\/links|notes$|move|portal/.test(a.url) && !asks('ask', a, {}))).toEqual([]);
    expect([q('POST', '/api/companies'), q('PUT', '/api/articles/:id', { html: 'x' }), q('PUT', '/api/articles/:id', { public: true }), q('PUT', '/api/scripts/:id'), q('PUT', '/api/passwords/:id')]).toEqual([false, false, true, true, true]);
    expect([q('DELETE', '/api/companies/:id', {}, 'all'), q('PUT', '/api/admin/ai', { acts: 'all' }, 'all')]).toEqual([false, true]);
  });
  it('is found by words, and by the address', () => {
    expect(findActions('create a user').map((a) => `${a.method} ${a.url}`)).toContain('POST /api/admin/users');
    expect(findActions('warranties')[0]!.url).toBe('/api/warranties');
    expect(routeOf('GET', '/api/admin/integrations/providers')!.action.url).toBe('/api/admin/integrations/providers');
    expect(routeOf('GET', '/api/admin/integrations/int_1')!.params).toEqual({ id: 'int_1' });
  });
});

describe('the assistant of an administrator', () => {
  it('does the work at once, with the checks of Atlas, and the log says so', async () => {
    const m = model([['POST', '/api/companies', { name: '' }], ['POST', '/api/companies', { name: 'Example Two' }], (last) => ['POST', `/api/companies/${JSON.parse(last.slice(6)).id}/passwords`, { name: 'Router', password: '«new password»' }]]), r = await ask();
    expect(m.results[0]).toEqual({ text: expect.stringContaining('Validation failed: name'), failed: true });
    const two = (await get(t, '/api/companies')).json().items.find((c: { name: string }) => c.name === 'Example Two'), pw = (await get(t, `/api/companies/${two.id}/passwords`)).json().items[0];
    expect(r.done.map((d: { title: string }) => d.title)).toEqual(['Clients: Create a client', 'Passwords: Create a password']);
    expect(r.done[1].lines).toEqual(['Example Two', 'name: Router', 'password: ••••']);
    expect(r.sources.map((s: { id: string }) => s.id)).toEqual([two.id, pw.id]);
    const secret = (await get(t, `/api/passwords/${pw.id}/reveal`)).json().password;
    expect(secret).toMatch(/^\S{20}$/);
    expect(JSON.stringify([m.sent, r])).not.toContain(secret);
    expect((await log()).find((l) => l.title === 'Example Two')!.who).toMatch(/ \(assistant\)$/);
    expect((await log()).find((l) => l.action === 'revealed')!.who).not.toContain('assistant');
  });

  it('prepares what is hard to undo, and the click is the same request', async () => {
    const two = (await post(t, '/api/companies', { name: 'Example Two' })).json();
    const m = model([['DELETE', `/api/companies/${two.id}`], ['DELETE', '/api/companies/nope'], ['POST', '/api/admin/users', { name: 'Dana', email: 'dana@example.com', role: 'admin' }]]), r = await ask();
    expect(m.results.map((x) => x.failed)).toEqual([false, true, false]);
    expect(m.results[0]!.text).toContain('not done');
    expect(r.done).toBeUndefined();
    expect(r.proposals).toMatchObject([{ kind: 'action', method: 'DELETE', url: `/api/companies/${two.id}`, lines: ['Example Two'] }, { method: 'POST', url: '/api/admin/users', lines: ['name: Dana', 'email: dana@example.com', 'role: admin'] }]);
    expect((await get(t, `/api/companies/${two.id}`)).statusCode).toBe(200);
    expect((await get(t, '/api/admin/users')).json().items).toHaveLength(1);
    expect((await del(t, r.proposals[0].url)).statusCode).toBeLessThan(300);
    await put(t, '/api/admin/ai', { acts: 'all' });
    const three = (await post(t, '/api/companies', { name: 'Example Three' })).json();
    model([['DELETE', `/api/companies/${three.id}`], ['PUT', '/api/admin/ai', { provider: 'off' }]]);
    const all = await ask();
    expect(all.done).toMatchObject([{ lines: ['Example Three'] }]);
    expect(all.proposals).toHaveLength(1); // its own settings wait even now
    expect((await get(t, `/api/companies/${three.id}`)).statusCode).toBe(404);
  });

  it('shows a password to the person and never to the provider', async () => {
    const pw = (await get(t, '/api/workspace')).json().passwords[0];
    await put(t, `/api/passwords/${pw.id}`, { password: 'top-Secret-1', notes: 'the pin is Pin-Zulu-9' });
    const m = model([['GET', `/api/passwords/${pw.id}`], ['GET', `/api/passwords/${pw.id}/reveal`], (last) => ['PUT', `/api/companies/${pw.company}`, { notes: JSON.parse(last).password }]], (last) => `Here: ${/«secret:\w+»/.exec(JSON.stringify(m.results[1]))![0]}${last ? '' : ''}`), r = await ask();
    // With what is around it, so that a failure says where it came from. The stand-ins are random and must not look like the secret.
    expect([...JSON.stringify(m.sent).matchAll(/.{0,80}(?:top-Secret-1|Pin-Zulu-9).{0,20}/g)].map((x) => x[0])).toEqual([]);
    expect(Object.values(r.secrets)).toEqual(['top-Secret-1']);
    expect(r.text).toBe(`Here: ${Object.keys(r.secrets)[0]}`);
    // Written somewhere else, it waits for a click even where the same change would not.
    expect(r.proposals).toMatchObject([{ secret: true, body: { notes: 'top-Secret-1' } }]);
    expect(JSON.stringify(r.proposals[0].lines)).not.toContain('top-Secret-1');
    const later = model([['PUT', `/api/companies/${pw.company}`, { notes: Object.keys(r.secrets)[0] }]]); await ask();
    expect(later.results[0]).toEqual({ text: expect.stringContaining('earlier question'), failed: true });
  });

  it('reads everything an administrator can read without a secret in it', async () => {
    const S = 'hush-Hush-77', w = (await get(t, '/api/workspace')).json(), pw = w.passwords[0], cid = 'exampleco';
    await put(t, `/api/passwords/${pw.id}`, { password: S, notes: `pin ${S}`, otp: 'JBSWY3DPEHPK3PXP' });
    const layout = (await post(t, '/api/admin/asset-layouts', { name: 'Doors', fields: [{ id: 'c', label: 'Door code', type: 'secret' }] })).json(), door = (await post(t, `/api/companies/${cid}/assets`, { layoutId: layout.id, name: 'Door', fields: [{ fieldId: 'c', value: S }] })).json();
    const entry = (await post(t, '/api/vault', { name: 'Bank', password: S, notes: S })).json(), script = (await post(t, '/api/scripts', { name: 'X', language: 'powershell', body: `$Password = "${S}"` })).json();
    await put(t, '/api/admin/mail', { kind: 'smtp', from: 'a@example.com', host: 'mail.example.com', user: 'a', password: S });
    await put(t, '/api/admin/backup', { endpoint: 'https://s3.example.com', bucket: 'b', accessKey: 'AK', secretKey: S });
    const int = (await post(t, '/api/admin/integrations', { provider: 'ninjaone', credentials: { clientId: 'id', clientSecret: S } })).json(), ids: Record<string, string> = { passwords: pw.id, vault: entry.id, scripts: script.id, integrations: int.id, assets: door.id, companies: cid, 'asset-layouts': layout.id };
    const reads = ACTIONS.filter((a) => a.method === 'GET' && !closed('GET', a.url)).map((a) => a.url.split('/').map((p, i, all) => (p === ':cid' ? cid : p === ':layoutId' ? layout.id : p === ':fieldId' ? 'c' : p === ':type' ? 'password' : p === ':section' ? 'security' : p === ':id' ? ids[all[i - 1]!] ?? pw.id : p.startsWith(':') ? 'x' : p)).join('/')).filter((u) => !/custom-fields|templates|mapping|field-targets/.test(u));
    const calls = [...reads, `/api/search?q=door&comprehensive=1`, `/api/search?q=${S}&comprehensive=1`].map((u) => ['GET', u] as Call), heard: string[] = [];
    for (let i = 0; i < calls.length; i += 28) { const m = model(calls.slice(i, i + 28)); await ask(); heard.push(...m.results.map((r) => r.text)); }
    expect(heard).toHaveLength(calls.length);
    expect(heard.map((h, i) => (/hush-Hush|JBSWY3DP|v1:/.test(h) ? (calls[i] as string[])[1] : '')).filter((u) => u && !u.includes(S))).toEqual([]);
    expect(heard.filter((h) => h.includes('«secret:')).length).toBeGreaterThan(4); // it did look at them
  }, 60_000);

  it('gives files to the person with a button, and nothing of them to the provider', async () => {
    const put1 = await t.app.inject({ method: 'POST', url: '/api/records/company/exampleco/files?name=plan.txt', headers: { 'content-type': 'application/octet-stream' }, cookies: { atlas_session: t.token }, payload: Buffer.from('the-hidden-plan') }), file = put1.json();
    await post(t, '/api/vault', { name: 'Bank', password: 'x' });
    const m = model([['GET', `/api/files/${file.id}`], ['GET', '/api/companies/exampleco/assets/computer-assets/export.csv'], ['POST', '/api/vault/export'], ['GET', '/api/files/nope']]), r = await ask();
    expect(m.results.map((x) => x.failed)).toEqual([false, false, false, true]);
    expect(JSON.stringify([m.sent, r])).not.toContain('the-hidden-plan');
    expect(r.downloads).toMatchObject([{ method: 'GET', url: `/api/files/${file.id}`, lines: ['plan.txt'] }, { url: '/api/companies/exampleco/assets/computer-assets/export.csv' }, { method: 'POST', url: '/api/vault/export' }]);
    expect((await get(t, r.downloads[0].url)).payload).toBe('the-hidden-plan');
    expect((await log()).some((l) => l.action === 'exported')).toBe(false); // not before the click
  });

  it('puts attached files where they belong, by the rules for clicks, and knows only their names', async () => {
    const files = [{ ref: 'file-1', name: 'logo.png', type: 'image/png', size: 70 }, { ref: 'file-2', name: 'clients.csv', type: 'text/csv', size: 20 }], by = (f: string) => ({ file: f });
    const m = model([['POST', '/api/records/company/exampleco/files', undefined, by('file-1')], ['PUT', '/api/companies/exampleco/logo', undefined, by('file-1')], ['PUT', '/api/admin/branding/header', undefined, by('file-1')], ['POST', '/api/companies/import', { csv: '«file-2»' }], ['POST', '/api/companies/exampleco/photos', undefined, by('file-9')], ['POST', '/api/companies', { name: 'X' }, by('file-1')], ['PUT', '/api/companies/exampleco/logo']]), r = await ask(undefined, files);
    expect(m.results.map((x) => x.failed)).toEqual([false, false, false, false, true, true, true]);
    expect(m.sent[0].system).toContain('file-2: clients.csv (text/csv, 20 bytes)');
    expect(r.proposals).toMatchObject([{ method: 'POST', url: '/api/records/company/exampleco/files?name=logo.png', file: 'file-1', auto: true, lines: ['company', 'ExampleCo', 'file: logo.png'] }, { url: '/api/companies/exampleco/logo', file: 'file-1' }, { url: '/api/admin/branding/header', file: 'file-1' }, { url: '/api/companies/import', body: { csv: '«file-2»' }, lines: ['csv: clients.csv'] }]);
    expect(r.proposals.map((p: { auto?: boolean }) => !!p.auto)).toEqual([true, false, false, false]);
    expect(r.done).toBeUndefined(); // the page does it, and says how it went
    const bad = await post(t, '/api/assistant', { turns: [{ role: 'user', text: 'x' }], files: [{ ref: 'x', name: 'a', type: '', size: 1 }] });
    expect(bad.statusCode).toBe(400);
  });

  it('stays out of sign-in, other addresses and itself', async () => {
    const m = model([['POST', '/api/auth/password', { current: 'x', next: 'y' }], ['POST', '/api/assistant', {}], ['GET', 'https://example.com/api/x'], ['GET', '/api/companies/../admin/users'], ['GET', '/api/nothing']]); await ask();
    expect(m.results.map((r) => r.failed)).toEqual([true, true, true, true, true]);
    expect(m.results[0]!.text).toContain('only changed by that person');
  });

  it('tells what was done when the provider stops in the middle', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async () => (n++ ? new Response(JSON.stringify({ error: { message: 'overloaded' } }), { status: 400 }) : new Response(JSON.stringify({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'a', name: 'atlas', input: { method: 'POST', path: '/api/companies', body: { name: 'Halfway' } } }] }), { status: 200 })));
    const r = await ask();
    expect(r.text).toContain('stopped in the middle');
    expect(r.done).toHaveLength(1);
  });

  it('is only for administrators, and can be switched off', async () => {
    const names = (m: { sent: any[] }) => m.sent[0].tools.map((x: { name: string }) => x.name), tech = await t.addUser('tech@example.com');
    const a = model([['POST', '/api/companies', { name: 'No' }]]); await ask(tech);
    expect(names(a)).toEqual(['search', 'read', 'list', 'expiring']);
    expect(a.results[0]!.failed).toBe(true);
    await put(t, '/api/admin/ai', { acts: 'off' });
    const b = model([]); await ask();
    expect(names(b)).toEqual(['search', 'read', 'list', 'expiring']);
    expect((await get(t, '/api/companies')).json().items.map((c: { name: string }) => c.name)).not.toContain('No');
  });
});
