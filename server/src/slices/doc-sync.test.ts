/* Documentation in step with NinjaOne, against a stand-in with the shapes of its Public API 2.0 spec. It rewrites the
   texts it is given, as an editor does, and signs the addresses of pictures anew with every answer. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { folderOf } from '../integrations/adapters/ninjaone-docs.js';
import { docsProvider } from '../integrations/doc-providers.js';
import { alike, decide, hash, type Base } from '../integrations/doc-merge.js';
import { sendEdited } from '../integrations/doc-sync.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const field = (fieldName: string, fieldType: string, more: Rec = {}) => ({ fieldId: 1, fieldLabel: more.label ?? fieldName, fieldName, fieldType, fieldApiPermission: 'READ_WRITE', ...more });

let t: TestApp, id: string, clock: number, sign: number, writes: string[], scopes: string[], mayWrite: boolean, refuse: (path: string, body: any) => number | undefined;
let kb: Rec[], docs: Rec[], templates: Rec[], next: number, lists: boolean, keepsPictures: boolean;
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => { const r = await t.asAdmin({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.body ? r.json() : null }; };
const tidy = (html: string) => (keepsPictures ? html : html.replace(/<img[^>]*>/g, '')).replace(/<b>/g, '<strong>').replace(/<\/b>/g, '</strong>').replace(/<p>/g, '<p class="n">');
const shown = (a: Rec) => ({ ...a, content: a.content && { html: a.content.html.replace(/SIGNED/g, `X-Amz-Signature=${++sign}`) } });

beforeEach(async () => {
  clock = 1000; sign = 0; next = 100; writes = []; scopes = []; mayWrite = true; refuse = () => undefined; lists = true; keepsPictures = true;
  kb = [
    { id: 1, organizationId: 10, name: 'VPN', path: 'Network|VPN', isNinjaArticle: true, isArchived: false, updateTime: 1, content: { html: '<p>Use <b>WireGuard</b>.</p>' } },
    { id: 2, organizationId: 20, name: 'Not mapped', isNinjaArticle: true, updateTime: 1, content: { html: '<p>x</p>' } },
    { id: 3, organizationId: 10, name: 'manual.pdf', isNinjaArticle: false, updateTime: 1 },
    { id: 4, organizationId: null, name: 'Naming rules', isNinjaArticle: true, updateTime: 1, content: { html: '<p>Global</p>' } },
  ];
  templates = [{ id: 7, name: 'Edge box', description: 'One per site', archived: false, fields: [
    { uiElementType: 'TITLE', uiElementName: 'General', uiElementValue: 'General' }, field('model', 'TEXT', { label: 'Model' }), field('ha', 'CHECKBOX', { label: 'High availability' }),
    field('vendor', 'DROPDOWN', { label: 'Vendor', fieldContent: { values: [{ id: 'g1', name: 'Fortinet' }, { id: 'g2', name: 'Sophos' }] } }), field('ends', 'DATE', { label: 'License expires' }),
    field('notes', 'WYSIWYG', { label: 'Notes' }), field('admin', 'TEXT_ENCRYPTED', { label: 'Admin password' }), field('cost', 'MONETARY', { label: 'Cost' })] }, { id: 8, name: 'Never used', fields: [] }];
  docs = [{ documentId: 50, organizationId: 10, documentTemplateId: 7, documentName: 'HQ firewall', documentUpdateTime: 1, fields: [{ name: 'model', value: 'FG-60F' }, { name: 'ha', value: true }, { name: 'vendor', value: 'g1' }, { name: 'ends', value: 1830211200000 }, { name: 'notes', value: { html: '<p>In rack 1</p>', text: 'In rack 1' } }, { name: 'admin', value: '*****' }, { name: 'cost', value: 100 }] }];
  vi.stubGlobal('fetch', async (input: URL | string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const url = new URL(String(input)), path = url.pathname, method = init.method ?? 'GET', json = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status });
    if (url.host === 'files.example.com') return new Response(PNG, { status: url.search.includes('Signature') ? 200 : 403 });
    if (path === '/ws/oauth/token') { const scope = new URLSearchParams(init.body).get('scope')!; scopes.push(scope); return scope.includes('management') && !mayWrite ? json({ error: 'invalid_scope' }, 400) : json({ access_token: scope, expires_in: 3600 }); }
    const body = init.body ? JSON.parse(init.body) : null;
    if (method !== 'GET') { const no = refuse(path, body); if (no) return json({ message: 'no thanks' }, no); writes.push(`${method} ${path}`); if (init.headers!.Authorization !== 'Bearer monitoring management') return json({}, 403); }
    const orgs = (url.searchParams.get('organizationIds') ?? '').split(','), art = (a: Rec) => (lists ? shown(a) : { ...a, content: undefined });
    switch (`${method} ${path}`) {
      case 'GET /v2/organizations': return json([{ id: 10, name: 'ExampleCo' }, { id: 20, name: 'Globex' }].filter((o) => o.id > Number(url.searchParams.get('after') ?? 0)));
      case 'GET /v2/devices-detailed': case 'GET /v2/locations': return json([]);
      case 'GET /v2/queries/antivirus-status': case 'GET /v2/queries/software': return json({ results: [] });
      case 'GET /v2/document-templates': return json(templates);
      case 'GET /v2/knowledgebase/global/articles': return json(kb.filter((a) => !a.organizationId && !a.isArchived).map(art));
      case 'GET /v2/knowledgebase/organization/articles': return json(kb.filter((a) => orgs.includes(String(a.organizationId)) && !a.isArchived).map(art));
      case 'GET /v2/organization/documents': return json(docs.filter((d) => orgs.includes(String(d.organizationId)) && !d.archived));
      case 'GET /v2/knowledgebase/folder': return url.searchParams.get('folderPath') === 'Security' ? json({ id: 900 }) : json({}, 404);
      case 'PATCH /v2/knowledgebase/folders/move': kb.find((a) => a.id === body.documentIds[0])!.path = 'Security'; return json(null, 204);
      case 'POST /v2/knowledgebase/articles': { const a = { id: next++, organizationId: body[0].organizationId ?? null, name: body[0].name, path: body[0].destinationFolderPath ?? '', isNinjaArticle: true, updateTime: ++clock, content: { html: tidy(body[0].content.html) } }; kb.push(a); return json([a]); }
      case 'PATCH /v2/knowledgebase/articles': { const a = kb.find((x) => x.id === body[0].id)!; if (body[0].name) a.name = body[0].name; if (body[0].content) a.content = { html: tidy(body[0].content.html) }; a.updateTime = ++clock; return json([a]); }
      case 'POST /v2/knowledgebase/articles/archive': case 'POST /v2/knowledgebase/articles/restore': kb.find((a) => a.id === body[0])!.isArchived = path.endsWith('archive'); return json(null, 204);
      case 'POST /v2/organization/documents/archive': case 'POST /v2/organization/documents/restore': docs.find((d) => d.documentId === body[0])!.archived = path.endsWith('archive'); return json([]);
      case 'POST /v2/organization/documents': { const d = { documentId: next++, organizationId: body[0].organizationId, documentTemplateId: body[0].documentTemplateId, documentName: body[0].documentName, documentUpdateTime: ++clock, fields: Object.entries(body[0].fields).map(([name, value]) => ({ name, value })) }; docs.push(d); return json([d]); }
      case 'PATCH /v2/organization/documents': { const d = docs.find((x) => x.documentId === body[0].documentId)!; if (body[0].documentName) d.documentName = body[0].documentName; for (const [name, value] of Object.entries(body[0].fields ?? {})) { d.fields = d.fields.filter((f: Rec) => f.name !== name); d.fields.push({ name, value }); } d.documentUpdateTime = ++clock; return json([d]); }
    }
    const one = /^\/v2\/knowledgebase\/(?:global\/)?article\/(\d+)$/.exec(path), pics = /article\/(\d+)\/signed-urls$/.exec(path), of = /^\/v2\/organization\/(\d+)\/documents$/.exec(path);
    if (one) { const a = kb.find((x) => x.id === Number(one[1])); return a ? json(shown(a)) : json({}, 404); }
    if (pics) return json({ pic1: `https://files.example.com/pic1.png?X-Amz-Signature=${++sign}` });
    if (of) return json(docs.filter((d) => d.organizationId === Number(of[1]) && !d.archived));
    return json({ message: 'nope' }, 404);
  });
  t = await makeTestApp();
  for (const table of ['articles', 'asset_comments']) await t.db.prepare(`DELETE FROM ${table}`).run();
  id = (await call('POST', '/api/admin/integrations', { provider: 'ninjaone', name: 'Ninja', credentials: { clientId: `c-${Math.random()}`, clientSecret: 's' }, schedule: 'manual' })).body.id;
  await call('POST', `/api/admin/integrations/${id}/sync`, {});
  await call('PUT', `/api/admin/integrations/${id}/sources`, { items: [{ kind: 'organization', id: '10', companyId: 'exampleco' }] });
  return async () => { vi.unstubAllGlobals(); await t.close(); };
});
afterEach(() => vi.unstubAllGlobals());

const set = (docsMode: string, more: Rec = {}) => call('PUT', `/api/admin/integrations/${id}`, { config: { docs: docsMode, ...more } });
const sync = async () => (await call('POST', `/api/admin/integrations/${id}/sync`, { sync: 'docs' })).body.runs[0] as Rec;
const articles = async () => (await call('GET', '/api/workspace')).body.articles as Rec[];
const article = async (name: string) => (await articles()).find((a) => a.name === name)!;
const asset = async (name: string) => ((await call('GET', '/api/workspace')).body.assets as Rec[]).find((a) => a.name === name)!;
const value = (a: Rec, label: string) => { const f = a.fields.find((x: Rec) => x.l === label); return f?.html ?? f?.v; };
const editAsset = async (a: Rec, changes: Record<string, unknown>) => { const l = (await call('GET', '/api/asset-layouts')).body.items.find((x: Rec) => x.id === a.layout) as Rec; return await call('PUT', `/api/assets/${a.id}`, { fields: l.fields.map((f: Rec) => ({ fieldId: f.id, value: changes[f.label] ?? value(a, f.label) ?? '' })) }); };
/** Time passes, so that an edit is later than the last comparison. */
const tick = () => new Promise((r) => setTimeout(r, 5));

describe('two versions of a document', () => {
  const at = (h: string, a: string): Base => ({ name: [hash(h), hash(a)] }), run = (mode: 'in' | 'out' | 'both', base: Base, mine: string, theirs: string) => { const d = decide(mode, base, { name: mine }, { name: theirs }, new Set()); return Object.entries(d).filter(([, v]) => v.length).map(([k]) => k).join(); };
  it('knows who changed it', () => {
    expect([run('both', at('a', 'A!'), 'a', 'A!'), run('both', at('a', 'A!'), 'b', 'A!'), run('both', at('a', 'A!'), 'a', 'B'), run('both', at('a', 'A!'), 'b', 'c'), run('both', at('a', 'A!'), 'b', 'b')]).toEqual(['', 'send', 'take', 'clash', 'agree']);
    expect([run('in', at('a', 'a'), 'b', 'c'), run('out', at('a', 'a'), 'b', 'c'), run('out', at('a', 'a'), 'a', 'c')]).toEqual(['take', 'send', 'send']);
    expect([run('both', {}, 'a', 'b'), run('both', {}, 'a', ''), run('both', {}, '', 'b'), run('out', {}, 'a', 'b'), run('in', {}, 'a', 'b')]).toEqual(['clash', 'send', 'take', 'clash', 'take']);
    expect(decide('both', at('a', 'a'), { name: 'b' }, { name: 'a' }, new Set(['name'])).take).toEqual(['name']);
  });
  it('sends nothing over a value it has not seen, and takes nothing where Atlas is right', () => {
    const unseen = (mode: 'in' | 'out' | 'both', base: Base, mine: string) => { const d = decide(mode, base, { 's:x': mine }, {}, new Set()); return Object.entries(d).filter(([, v]) => v.length).map(([k]) => k).join(); };
    const b: Base = { 's:x': [hash('a'), hash('a')] };
    expect([unseen('both', b, 'a'), unseen('both', b, 'b'), unseen('both', {}, 'b'), unseen('both', {}, ''), unseen('in', b, 'b'), unseen('out', b, 'b')]).toEqual(['', 'unread', 'unread', '', 'unread', 'send']);
    expect([run('out', {}, '', 'b'), run('out', { other: ['x', 'x'] }, '', 'b')]).toEqual(['', '']);
    expect(Object.entries(decide('both', b, { 's:x': 'a' }, { 's:x': '' }, new Set())).filter(([, v]) => v.length).map(([k]) => k)).toEqual(['clash']); // a password emptied there is asked about
  });
  it('does not take a new signature or other spacing for a change', () => {
    expect(hash('<img src="https://x/p.png?sig=1">')).toBe(hash('<img src="https://x/p.png?sig=2">'));
    expect(alike('<p>a</p>\n<p>b</p>', '<p>a</p><p>b</p>')).toBe(true);
    expect([folderOf('Network|VPN', 'VPN'), folderOf('/A/B/T', 'T'), folderOf('', 'T'), folderOf(undefined, 'T')]).toEqual(['Network', 'A / B', '', '']);
  });
});

describe('documentation from NinjaOne', () => {
  it('stays off until somebody turns it on', async () => {
    const r = await call('POST', `/api/admin/integrations/${id}/sync`, {});
    expect(r.body.runs.map((x: Rec) => x.sync)).toEqual(['devices', 'software']);
    expect(await articles()).toEqual([]);
  });

  it('brings articles and documents of mapped clients, read-only', async () => {
    await set('in');
    expect(await sync()).toMatchObject({ status: 'ok', note: '3 added, 1 uploaded file stays in NinjaOne' });
    const vpn = await article('VPN'), fw = await asset('HQ firewall');
    expect(vpn).toMatchObject({ company: 'exampleco', folder: 'Network', html: '<p>Use <b>WireGuard</b>.</p>', public: false, synced: { name: 'Ninja', mode: 'in', clash: 0 } });
    expect(await article('Naming rules')).toMatchObject({ company: '' });
    expect((await articles()).length).toBe(2);
    expect([value(fw, 'Model'), value(fw, 'High availability'), value(fw, 'Vendor'), value(fw, 'License expires'), value(fw, 'Notes'), value(fw, 'Cost'), value(fw, 'Admin password')]).toEqual(['FG-60F', 'Yes', 'Fortinet', '2027-12-31', '<p>In rack 1</p>', '100', undefined]);
    const layouts = (await call('GET', '/api/asset-layouts')).body.items as Rec[], layout = layouts.find((l) => l.name === 'Edge box')!;
    expect(layout.fields.map((f: Rec) => [f.section, f.type, f.expiry])).toContainEqual(['General', 'date', true]);
    expect(layouts.some((l) => l.name === 'Never used')).toBe(false);
    // Nobody changes the copy here, but whether the client sees it in the portal is up to Atlas.
    expect((await call('PUT', `/api/articles/${vpn.id}`, { html: '<p>mine</p>' })).status).toBe(409);
    expect((await call('POST', `/api/articles/${vpn.id}/archive`, { archived: true })).status).toBe(409);
    expect((await call('POST', '/api/records/archive', { items: [{ type: 'asset', id: fw.id }], archived: true })).status).toBe(409);
    expect((await call('POST', `/api/records/article/${vpn.id}/move`, { companyId: null })).status).toBe(409);
    expect((await call('PUT', `/api/articles/${vpn.id}`, { name: 'VPN', folder: vpn.folder, html: vpn.html, public: true })).status).toBe(200);
    expect((await editAsset(fw, { Model: 'other' })).status).toBe(409);
    expect((await editAsset(fw, {})).status).toBe(200);
    expect(value(await asset('HQ firewall'), 'Model')).toBe('FG-60F');
    expect([writes, new Set(scopes)]).toEqual([[], new Set(['monitoring'])]);
    expect(await sync()).toMatchObject({ upserted: 0, note: '1 uploaded file stays in NinjaOne' });
  });

  it('follows changes, archives what is gone, and leaves a copy deleted in Atlas alone', async () => {
    await set('in'); lists = false; await sync(); // a list without the texts
    expect((await article('VPN')).html).toContain('WireGuard');
    kb[0]!.content = { html: '<p>New</p>' }; kb[0]!.updateTime = 2; kb[0]!.name = 'VPN access'; lists = true;
    docs[0]!.fields[0].value = 'FG-80F';
    expect((await sync()).note).toMatch(/^2 updated/);
    expect((await article('VPN access')).html).toBe('<p>New</p>'); expect(value(await asset('HQ firewall'), 'Model')).toBe('FG-80F');
    kb[0]!.isArchived = true; docs[0]!.archived = true;
    expect((await sync()).note).toMatch(/^2 archived/);
    expect((await article('VPN access')).archived).toBe(true); expect(await asset('HQ firewall')).toBeUndefined();
    kb[0]!.isArchived = false; docs[0]!.archived = false;
    await sync(); expect((await article('VPN access')).archived).toBe(false); expect(await asset('HQ firewall')).toBeTruthy();
    await call('DELETE', `/api/articles/${(await article('VPN access')).id}`);
    expect((await sync()).note).toMatch(/1 skipped, deleted in Atlas/); expect(await article('VPN access')).toBeUndefined();
  });

  it('sees a new text also when the list does not carry the texts', async () => {
    lists = false; await set('in'); await sync();
    kb[0]!.content = { html: '<p>New</p>' }; kb[0]!.updateTime = 2; await sync();
    expect((await article('VPN')).html).toBe('<p>New</p>');
  });

  it('brings pictures along, once, and never takes over what somebody wrote', async () => {
    kb[0]!.content.html = '<p>a</p><img src="https://files.example.com/pic1.png?SIGNED">';
    await call('POST', '/api/kb', { name: 'Naming rules', html: '<p>Ours</p>' });
    await set('in'); await sync();
    const a = await article('VPN'); expect(a.html).toMatch(/^<p>a<\/p><img src="\/api\/files\/file_[\w-]+">$/);
    await sync(); expect((await article('VPN')).html).toBe(a.html);
    expect((await articles()).filter((x) => x.name === 'Naming rules').map((x) => x.html).sort()).toEqual(['<p>Global</p>', '<p>Ours</p>']);
  });

  it('lets go of a client that is no longer mapped, and does not believe an empty list', async () => {
    docs.push({ ...docs[0]!, documentId: 51, documentName: 'B' }, { ...docs[0]!, documentId: 52, documentName: 'C' });
    await set('in'); await sync(); const all = docs; docs = [];
    expect(await sync()).toMatchObject({ status: 'error', error: expect.stringContaining('left alone') });
    docs = all; await call('PUT', `/api/admin/integrations/${id}/sources`, { items: [{ kind: 'organization', id: '10', companyId: null }] }); await sync();
    expect((await article('VPN')).synced).toBeNull(); expect((await asset('HQ firewall')).doc).toBeNull();
    expect((await call('PUT', `/api/articles/${(await article('VPN')).id}`, { html: '<p>mine</p>' })).status).toBe(200);
  });
});

describe('documentation both ways', () => {
  const start = async (more: Rec = {}) => { await set('both', more); await sync(); await tick(); };

  it('sends edits within a minute and is not confused by how NinjaOne rewrites them', async () => {
    await start();
    const vpn = await article('VPN');
    await call('PUT', `/api/articles/${vpn.id}`, { name: 'VPN', html: '<p>Use <b>OpenVPN</b></p>', folder: 'Security' });
    const fw = await asset('HQ firewall'); expect((await editAsset(fw, { Model: 'FG-100F', Vendor: 'Sophos', 'High availability': 'No', 'License expires': '2029-01-31', Notes: '<p>Moved</p>' })).status).toBe(200);
    await sendEdited(t.db, docsProvider, new Set());
    expect(kb[0]).toMatchObject({ path: 'Security', content: { html: '<p class="n">Use <strong>OpenVPN</strong></p>' } });
    expect(Object.fromEntries(docs[0]!.fields.map((f: Rec) => [f.name, f.value]))).toMatchObject({ model: 'FG-100F', vendor: 'g2', ha: false, ends: Date.UTC(2029, 0, 31), notes: { html: '<p>Moved</p>' }, admin: '*****', cost: 100 });
    writes = []; const again = await sync();
    expect([writes, again.upserted, (await article('VPN')).html]).toEqual([[], 0, '<p>Use <b>OpenVPN</b></p>']);
    kb[0]!.content = { html: '<p>From there</p>' }; kb[0]!.updateTime = ++clock; await sync();
    expect((await article('VPN')).html).toBe('<p>From there</p>');
  });

  it('asks when both sides changed the same text, and keeps the version that was chosen', async () => {
    await start();
    for (const [n, keep, here, there] of [[1, 'atlas', '<p>mine 1</p>', '<p class="n">mine 1</p>'], [2, 'theirs', '<p>theirs 2</p>', '<p>theirs 2</p>']] as const) {
      const a = await article('VPN'); await tick();
      await call('PUT', `/api/articles/${a.id}`, { html: `<p>mine ${n}</p>` }); kb[0]!.content = { html: `<p>theirs ${n}</p>` }; kb[0]!.updateTime = ++clock;
      expect((await sync()).note).toContain('1 needs a decision');
      expect(await article('VPN')).toMatchObject({ html: `<p>mine ${n}</p>`, synced: { clash: 1 } });
      expect(((await call('GET', '/api/admin/integrations')).body.items.find((x: Rec) => x.id === id) as Rec).docs).toMatchObject([{ name: 'VPN', type: 'article' }]);
      expect((await call('GET', `/api/articles/${a.id}/sync`)).body).toMatchObject({ provider: 'NinjaOne', fields: [{ label: 'Text', atlas: `<p>mine ${n}</p>`, theirs: `<p>theirs ${n}</p>` }] });
      expect((await call('POST', `/api/articles/${a.id}/sync`, { keep })).body).toMatchObject({ html: here, synced: { clash: 0 } });
      expect(kb[0]!.content.html).toBe(there);
      expect((await sync()).note).not.toContain('decision');
    }
  });

  it('keeps asking while the list does not carry the texts, and overwrites nothing meanwhile', async () => {
    lists = false; await start(); const a = await article('VPN'); await tick();
    await call('PUT', `/api/articles/${a.id}`, { html: '<p>mine</p>' }); kb[0]!.content = { html: '<p>theirs</p>' }; kb[0]!.updateTime = ++clock;
    for (const run of [1, 2, 3]) { expect((await sync()).note, `run ${run}`).toContain('1 needs a decision'); expect([kb[0]!.content.html, (await article('VPN')).synced.clash], `run ${run}`).toEqual(['<p>theirs</p>', 1]); }
    await call('PUT', `/api/articles/${a.id}`, { html: '<p>mine again</p>' }); await sendEdited(t.db, docsProvider, new Set()); expect(kb[0]!.content.html).toBe('<p>theirs</p>');
    await call('POST', `/api/articles/${a.id}/sync`, { keep: 'atlas' }); expect(kb[0]!.content.html).toBe('<p class="n">mine again</p>'); expect((await sync()).note).not.toContain('decision');
  });

  it('keeps trying a value that does not fit the type an admin gave the field, and leaves one that is there alone', async () => {
    await start(); const layout = async () => (await call('GET', '/api/asset-layouts')).body.items.find((l: Rec) => l.name === 'Edge box') as Rec;
    const type = async (label: string, to: string) => { const l = await layout(); expect((await call('PUT', `/api/admin/asset-layouts/${l.id}`, { ...l, fields: l.fields.map((f: Rec) => (f.label === label ? { ...f, type: to } : f)) })).status).toBe(200); };
    const there = (name: string, v: unknown) => { docs[0]!.fields.find((f: Rec) => f.name === name).value = v; docs[0]!.documentUpdateTime = ++clock; };
    await type('Model', 'number'); there('cost', 200); expect(await sync()).toMatchObject({ status: 'ok' }); // "FG-60F" stays, though it is no number
    expect([value(await asset('HQ firewall'), 'Cost'), value(await asset('HQ firewall'), 'Model')]).toEqual(['200', 'FG-60F']);
    there('model', 'FG-80F'); for (const run of [1, 2]) { await sync(); expect((await asset('HQ firewall')).doc.problem, `run ${run}`).toContain('“Model” does not fit'); expect(value(await asset('HQ firewall'), 'Model'), `run ${run}`).toBe('FG-60F'); }
    writes = []; await type('Model', 'text'); await sync(); expect([value(await asset('HQ firewall'), 'Model'), (await asset('HQ firewall')).doc.problem, writes]).toEqual(['FG-80F', '', []]);
  });

  it('does nothing for a connection that is paused, also when somebody decides', async () => {
    await start(); const a = await article('VPN'); await tick(); await call('PUT', `/api/articles/${a.id}`, { html: '<p>mine</p>' });
    await call('PUT', `/api/admin/integrations/${id}`, { status: 'paused' }); writes = [];
    expect([(await call('POST', `/api/articles/${a.id}/sync`, { keep: 'atlas' })).status, writes]).toEqual([409, []]);
  });

  it('creates nothing in NinjaOne before somebody agreed, and shows what it would be', async () => {
    await call('POST', '/api/companies/exampleco/articles', { name: 'Offboarding', folder: 'HR / Leaving', html: '<p>Ours</p>' });
    await call('POST', '/api/kb', { name: 'For all', html: '<p>All</p>' });
    await set('both'); const before = JSON.stringify([kb, docs]);
    const p = (await call('POST', `/api/admin/integrations/${id}/preview`, {})).body;
    expect([p.here.added.length, p.there.added.map((x: Rec) => [x.name, x.client])]).toEqual([3, [['For all', 'Knowledge Base'], ['Offboarding', 'ExampleCo']]]);
    expect([(await articles()).length, JSON.stringify([kb, docs]) === before, (await call('GET', '/api/asset-layouts')).body.items.some((l: Rec) => l.name === 'Edge box')]).toEqual([2, true, false]);
    expect((await sync()).note).toContain('2 only in Atlas'); expect(kb.length).toBe(4);
    await set('both', { docsNew: true });
    expect((await sync()).note).toContain('2 created in NinjaOne');
    expect(kb.slice(4).map((a) => [a.name, a.organizationId, a.path])).toEqual([['For all', null, ''], ['Offboarding', 10, 'HR|Leaving']]);
    const fw = await asset('HQ firewall');
    await call('POST', '/api/companies/exampleco/assets', { layoutId: fw.layout, name: 'Branch firewall', fields: [] });
    writes = []; await sync(); expect([docs.at(-1)!.documentName, docs.at(-1)!.documentTemplateId, writes]).toEqual(['Branch firewall', 7, ['POST /v2/organization/documents']]);
    writes = []; await sync(); expect(writes).toEqual([]);
  });

  it('archives on the other side instead of deleting, and brings back what changed meanwhile', async () => {
    await start(); const vpn = await article('VPN');
    await call('POST', `/api/articles/${vpn.id}/archive`, { archived: true }); await sync(); expect(kb[0]!.isArchived).toBe(true);
    await call('POST', `/api/articles/${vpn.id}/archive`, { archived: false }); await sync(); expect(kb[0]!.isArchived).toBe(false);
    await call('DELETE', `/api/assets/${(await asset('HQ firewall')).id}`); await sync(); expect(docs[0]!.archived).toBe(true);
    await call('DELETE', `/api/articles/${vpn.id}`); kb[0]!.updateTime = ++clock; kb[0]!.content = { html: '<p>still used</p>' }; await sync();
    expect((await article('VPN')).html).toBe('<p>still used</p>'); expect(kb[0]!.isArchived).toBe(false);
  });

  it('joins two articles with the same title instead of doubling them', async () => {
    await call('POST', '/api/companies/exampleco/articles', { name: 'vpn', folder: 'Old', html: '<p>Other words</p>' });
    await call('POST', '/api/kb', { name: 'Naming rules', html: '<p>Global</p>' });
    await start();
    expect((await articles()).length).toBe(2);
    expect([(await article('vpn')).synced.clash, (await article('Naming rules')).synced.clash]).toEqual([3, 0]);
  });

  it('keeps pictures: its own go back by address, new ones travel in the text, lost ones are said', async () => {
    kb[0]!.content.html = '<p>a</p><img src="https://files.example.com/pic1.png?SIGNED">';
    await start(); const a = await article('VPN'), data = `data:image/png;base64,${PNG.toString('base64')}`;
    await call('PUT', `/api/articles/${a.id}`, { html: `${a.html}<p>b</p><img src="${data}">` }); await sendEdited(t.db, docsProvider, new Set());
    expect(kb[0]!.content.html).toMatch(/^<p class="n">a<\/p><img src="https:\/\/files\.example\.com\/pic1\.png\?X-Amz-Signature=\d+"><p class="n">b<\/p><img src="data:image\/png;base64,/);
    keepsPictures = false; const b = await article('VPN'); await tick();
    await call('PUT', `/api/articles/${a.id}`, { html: `${b.html}<p>c</p>` }); await sendEdited(t.db, docsProvider, new Set());
    expect((await article('VPN')).synced.problem).toBe('NinjaOne did not keep the pictures of this text');
    kb[0]!.content = { html: '<p>rewritten there</p>' }; kb[0]!.updateTime = ++clock; await sync();
    expect(await article('VPN')).toMatchObject({ html: expect.stringContaining('/api/files/'), synced: { clash: 1 } });
  });

  it('says what is wrong: no right to write, a refused document, a choice that does not exist', async () => {
    await call('POST', '/api/kb', { name: 'For all', html: '<p>All</p>' }); mayWrite = false; await set('both', { docsNew: true });
    expect(await sync()).toMatchObject({ status: 'error', error: expect.stringContaining('"Management" scope') });
    expect(await article('VPN')).toBeTruthy(); // what comes in does not wait for that
    mayWrite = true; refuse = (path, body) => (path.endsWith('/articles') && body[0].name === 'For all' ? 400 : undefined);
    expect((await sync()).note).toContain('1 refused by NinjaOne (Provider answered 400: no thanks)');
    refuse = () => undefined; await tick(); await editAsset(await asset('HQ firewall'), { Vendor: 'Cisco' }); await sync();
    expect((await asset('HQ firewall')).doc).toMatchObject({ problem: '“Cisco” is not one of the choices of this field in NinjaOne' });
    await editAsset(await asset('HQ firewall'), { Vendor: 'sophos' });
    expect((await call('POST', `/api/assets/${(await asset('HQ firewall')).id}/sync`, {})).body.doc).toMatchObject({ problem: '', clash: 0 });
  });

  it('adds a field a template gets later, but not one an admin took out', async () => {
    await start(); const layout = async () => (await call('GET', '/api/asset-layouts')).body.items.find((l: Rec) => l.name === 'Edge box') as Rec, l = await layout();
    await call('PUT', `/api/admin/asset-layouts/${l.id}`, { name: l.name, icon: l.icon, fields: l.fields.filter((f: Rec) => f.label !== 'Cost') });
    templates[0]!.fields.push(field('fw', 'TEXT', { label: 'Firmware' })); docs[0]!.fields.push({ name: 'fw', value: '7.4' }); await sync();
    expect((await layout()).fields.map((f: Rec) => f.label)).toEqual(['Model', 'High availability', 'Vendor', 'License expires', 'Notes', 'Firmware']);
    expect(value(await asset('HQ firewall'), 'Firmware')).toBe('7.4');
  });
});

describe('choosing which templates come along', () => {
  const second = () => { templates[1]!.fields = [field('mail', 'TEXT', { label: 'Mail' })]; docs.push({ documentId: 60, organizationId: 10, documentTemplateId: 8, documentName: 'Ada', documentUpdateTime: 1, fields: [{ name: 'mail', value: 'ada@example.com' }] }, { documentId: 61, organizationId: 20, documentTemplateId: 8, documentName: 'Not mapped', documentUpdateTime: 1, fields: [] }); };

  it('lists the templates with how many documents each has, and whether the API app may write', async () => {
    second(); mayWrite = false;
    expect((await call('GET', `/api/admin/integrations/${id}/templates`)).body).toEqual({ writes: false, items: [{ id: '7', name: 'Edge box', documents: 1 }, { id: '8', name: 'Never used', documents: 1 }] });
    mayWrite = true; expect((await call('GET', `/api/admin/integrations/${id}/templates`)).body.writes).toBe(true);
    expect(writes).toEqual([]);
  });

  it('leaves out what was not chosen, and brings it once it is', async () => {
    second(); await set('in', { docsSkip: ['8'] });
    expect((await call('POST', `/api/admin/integrations/${id}/preview`, {})).body.here.added.map((e: Rec) => e.name).sort()).toEqual(['HQ firewall', 'Naming rules', 'VPN']);
    expect((await sync()).note).toMatch(/^3 added/); expect(await asset('Ada')).toBeUndefined();
    expect((await call('GET', '/api/asset-layouts')).body.items.some((l: Rec) => l.name === 'Never used')).toBe(false);
    await set('in'); expect((await sync()).note).toMatch(/^1 added/); expect(value(await asset('Ada'), 'Mail')).toBe('ada@example.com');
  });

  it('keeps what came in as ordinary records when a template is no longer chosen, and picks them up again', async () => {
    second(); await set('in'); await sync(); await set('in', { docsSkip: ['8'] });
    expect((await call('POST', `/api/admin/integrations/${id}/preview`, {})).body).toMatchObject({ here: { archived: [] }, rested: [{ name: 'Ada' }] });
    expect((await sync()).note).toMatch(/1 no longer synced/); expect((await asset('Ada')).doc).toBeNull();
    expect((await editAsset(await asset('Ada'), { Mail: 'ours@example.com' })).status).toBe(200);
    expect((await sync()).note).not.toMatch(/no longer|archived/); expect(value(await asset('Ada'), 'Mail')).toBe('ours@example.com');
    await set('in'); await sync(); expect(value(await asset('Ada'), 'Mail')).toBe('ada@example.com'); expect((await asset('Ada')).doc).toMatchObject({ mode: 'in' });
    expect(((await call('GET', '/api/workspace')).body.assets as Rec[]).filter((a) => a.name === 'Ada').length).toBe(1);
  });

  it('does not archive a record of a template that is not chosen when it goes away in NinjaOne', async () => {
    second(); await set('in'); await sync(); await set('in', { docsSkip: ['8'] }); await sync();
    docs = docs.filter((d) => d.documentId !== 60); await sync();
    expect(await asset('Ada')).toBeTruthy();
  });

  it('sends nothing of a template that is not chosen, neither edits nor new records', async () => {
    second(); await set('both', { docsNew: true }); await sync(); await tick(); await set('both', { docsNew: true, docsSkip: ['8'] });
    const ada = await asset('Ada'); await editAsset(ada, { Mail: 'ours@example.com' }); writes = [];
    await sendEdited(t.db, docsProvider, new Set()); expect(writes).toEqual([]);
    await call('POST', '/api/companies/exampleco/assets', { name: 'Grace', layoutId: ada.layout, fields: [] }); await sync();
    expect(await asset('Grace')).toBeTruthy(); expect(writes).toEqual([]);
  });

  it('believes an empty list no more than before', async () => {
    second(); docs.push({ ...docs[0]!, documentId: 51, documentName: 'B' }, { ...docs[0]!, documentId: 52, documentName: 'C' });
    await set('in'); await sync(); await set('in', { docsSkip: ['7'] }); expect((await sync()).status).toBe('ok');
    await set('in'); await sync(); docs = []; expect(await sync()).toMatchObject({ status: 'error', error: expect.stringContaining('left alone') });
  });
});

describe('many documents', () => {
  it('lets Atlas answer while they come in, and writes nothing when nothing changed', async () => {
    for (let n = 0; n < 600; n++) docs.push({ ...docs[0]!, documentId: 1000 + n, documentName: `Site ${n}` });
    await set('in'); let over = false; const seen = new Set<number>(), count = async () => (await t.db.prepare('SELECT COUNT(*) AS n FROM doc_links').get() as { n: number }).n;
    const look = (async () => { for (; !over; await new Promise((r) => setTimeout(r, 1))) seen.add(await count()); })(); await sync(); over = true; await look;
    expect(await count()).toBe(603); expect([...seen].filter((n) => n > 0 && n < 603).length).toBeGreaterThan(1);
    // `xmin` changes with every write of a row, also one that puts the same values there.
    const rows = () => Promise.all(['doc_links', 'articles', 'assets', 'asset_fields'].map((x) => t.db.prepare(`SELECT xmin::text, * FROM ${x} ORDER BY 1, 2, 3, 4`).all()));
    const before = await rows(); await tick(); expect((await sync()).upserted).toBe(0);
    expect(await rows()).toEqual(before);
  }, 30_000);
});

describe('documentation from Atlas', () => {
  it('sends articles and puts back what was changed there', async () => {
    await call('POST', '/api/companies/exampleco/articles', { name: 'Offboarding', html: '<p>Ours</p>' });
    await set('out', { docsNew: true }); await sync();
    expect((await articles()).map((a) => a.name)).toEqual(['Offboarding']);
    const there = kb.at(-1)!; expect(there).toMatchObject({ name: 'Offboarding', organizationId: 10 });
    there.content = { html: '<p>changed there</p>' }; there.updateTime = ++clock; await sync();
    expect([there.content.html, (await article('Offboarding')).html]).toEqual(['<p class="n">Ours</p>', '<p>Ours</p>']);
    there.isArchived = true; await sync(); expect(there.isArchived).toBe(false);
  });
});
