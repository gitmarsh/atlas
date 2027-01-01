import { beforeEach, expect, it, vi } from 'vitest';
import { splitAnswer } from '../assistant/scripts.js';
import { findSecrets, Mask } from '../lib/script-secrets.js';
import { get, makeTestApp, post, put, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp;
beforeEach(async () => { t = await makeTestApp(); return async () => { vi.unstubAllGlobals(); await t.close(); }; });
const make = async (o: object = {}, url = '/api/scripts') => (await post(t, url, { name: 'Disk space', language: 'powershell', body: 'Get-Volume', ...o })).json() as Rec;
const ws = async () => (await get(t, '/api/workspace')).json() as Rec;
const MINE = '/api/companies/exampleco/scripts';

it('keeps a library and the scripts of each client', async () => {
  const lib = await make({ category: 'Reports' }), own = await make({ name: 'Map drives', language: 'bash', body: 'mount -a' }, MINE);
  expect(lib).toMatchObject({ company: '', language: 'powershell', category: 'Reports', versions: 0, secrets: [], updatedBy: 'Marshall Hearn' });
  expect((await get(t, '/api/scripts')).json().items.map((s: Rec) => s.name)).toEqual(['Disk space']);
  expect((await get(t, MINE)).json().items.map((s: Rec) => s.id)).toEqual([own.id]);
  expect((await get(t, '/api/global/scripts')).json().items).toHaveLength(2);
  expect((await ws()).scripts.map((s: Rec) => [s.name, s.company])).toEqual([['Disk space', ''], ['Map drives', 'exampleco']]);
  expect((await post(t, '/api/scripts', { name: '', body: '' })).statusCode).toBe(400);
  expect((await post(t, '/api/scripts', { name: 'x', language: 'cobol' })).statusCode).toBe(400);
  expect((await get(t, '/api/search?q=volume&comprehensive=1')).json().script).toMatchObject([{ id: lib.id }]);
});

it('sends the text of a script only when it is asked for', async () => {
  const s = await make({ body: 'Get-Volume\n$Password = "hunter22"' }), [w] = (await ws()).scripts;
  expect(w).toEqual({ ...s, body: undefined }); expect(w.secrets).toHaveLength(1);
  expect((await get(t, `/api/scripts/${s.id}`)).json().body).toContain('Get-Volume');
  expect((await get(t, '/api/global/scripts')).json().items[0].body).toContain('Get-Volume');
  await put(t, `/api/scripts/${s.id}`, { body: 'Get-Volume' }); expect((await ws()).scripts[0].secrets).toEqual([]);
});

it('remembers what a script was, and does not lose the work of two people', async () => {
  const s = await make();
  const second = (await put(t, `/api/scripts/${s.id}`, { body: 'Get-Volume\r\nGet-Disk\r\n', was: s.updated })).json();
  expect(second).toMatchObject({ body: 'Get-Volume\nGet-Disk\n', versions: 1 });
  expect((await put(t, `/api/scripts/${s.id}`, { body: 'other', was: s.updated })).json().error).toMatchObject({ code: 'conflict', message: expect.stringContaining('Marshall Hearn saved this script') });
  await put(t, `/api/scripts/${s.id}`, { name: 'Disks' }); // only the text makes a version
  const [v] = (await get(t, `/api/scripts/${s.id}/versions`)).json().items;
  expect(v).toMatchObject({ by: 'Marshall Hearn', lines: 1 });
  expect((await get(t, `/api/scripts/${s.id}/versions/${v.id}`)).json().body).toBe('Get-Volume');
  const other = await make({ name: 'Other' });
  expect((await get(t, `/api/scripts/${other.id}/versions/${v.id}`)).statusCode).toBe(404);
});

it('gives a client a copy that knows where it came from', async () => {
  const lib = await make(), copy = (await post(t, `/api/scripts/${lib.id}/copy`, { companyId: 'exampleco' })).json();
  expect(copy).toMatchObject({ company: 'exampleco', name: 'Disk space', body: 'Get-Volume', from: lib.id, fromAt: lib.updated });
  await put(t, `/api/scripts/${lib.id}`, { body: 'Get-Volume | Sort Size' });
  expect((await get(t, `/api/scripts/${copy.id}`)).json().body).toBe('Get-Volume');
  const newer = (await get(t, `/api/scripts/${lib.id}`)).json();
  expect((await put(t, `/api/scripts/${copy.id}`, { body: newer.body, current: true })).json().fromAt).toBe(newer.updated);
  expect((await post(t, `/api/scripts/${copy.id}/copy`, { companyId: null, name: 'Back in the library' })).json()).toMatchObject({ company: '', from: null });
});

it('archives, restores, moves and deletes like any record', async () => {
  const s = await make(), one = { items: [{ type: 'script', id: s.id }] };
  await post(t, '/api/records/archive', { ...one, archived: true });
  expect((await ws()).scripts).toEqual([]); expect((await ws()).museum).toMatchObject([{ type: 'script', name: 'Disk space', company: null }]);
  await post(t, '/api/records/archive', { ...one, archived: false });
  expect((await post(t, `/api/records/script/${s.id}/move`, { companyId: 'exampleco' })).statusCode).toBe(200);
  expect((await get(t, MINE)).json().items).toHaveLength(1);
  expect((await post(t, `/api/records/script/${s.id}/move`, { companyId: null })).statusCode).toBe(200);
  expect((await get(t, '/api/activity')).json().items[0]).toMatchObject({ action: 'moved to the script library', title: 'Disk space' });
  await put(t, `/api/scripts/${s.id}`, { body: 'x' });
  expect((await t.asAdmin({ method: 'DELETE', url: `/api/scripts/${s.id}` })).statusCode).toBe(200);
  expect(await t.db.prepare('SELECT COUNT(*) n FROM script_versions').get()).toEqual({ n: 0 });
});

it('downloads a file its system can read', async () => {
  const ps = await make({ name: 'Grüße: alle/neu.ps1', body: '# ü\nGet-Volume' }), sh = await make({ language: 'bash', body: '#!/bin/bash\nls' });
  const a = await get(t, `/api/scripts/${ps.id}/download`), b = await get(t, `/api/scripts/${sh.id}/download`);
  expect(a.rawPayload.toString('utf8')).toBe('\uFEFF# ü\r\nGet-Volume');
  expect(a.headers['content-disposition']).toContain(encodeURIComponent('Grüße- alle-neu.ps1'));
  expect(b.rawPayload.toString('utf8')).toBe('#!/bin/bash\nls'); expect(b.headers['content-disposition']).toContain('Disk space.sh');
});

it('notices secrets, and not everything that sounds like one', () => {
  const text = ['$Password = "Sup3r-S3cret"', "New-LocalUser -Password 'hunter-1987'", 'ConvertTo-SecureString "Plain!Text" -AsPlainText -Force', 'export DB_PASSWORD=abc12345', 'curl https://me:pa55word@host/x', 'mysql --password=topsecret9', '"client_secret": "a1b2c3d4e5"', 'git clone https://ghp_abcdefghijklmnopqrstuvwxyz123456@github.com/x'].join('\n');
  expect(findSecrets(text).map((s) => s.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(findSecrets(text).map((s) => text.slice(s.start, s.end))).toEqual(['Sup3r-S3cret', 'hunter-1987', 'Plain!Text', 'abc12345', 'pa55word', 'topsecret9', 'a1b2c3d4e5', 'ghp_abcdefghijklmnopqrstuvwxyz123456']);
  expect(findSecrets(['$Password = Read-Host -AsSecureString', '$pw = "$env:PW"', 'PASSWORD="$1"', 'param([string]$Password)', '$SecretName = "kv/prod/app"', 'token_url="https://login.example.com"', '--password "$PASS"', '$Password = "changeme"', 'Write-Host "Enter the password: now"'].join('\n'))).toEqual([]);
  const m = new Mask(), hidden = m.hide(`${text}\necho Sup3r-S3cret`);
  expect(hidden).not.toMatch(/Sup3r|hunter|Plain!Text|abc12345|pa55word|topsecret9|a1b2c3|ghp_/);
  expect(m.show(hidden)).toBe(`${text}\necho Sup3r-S3cret`);
});

it('asks the assistant with the script, and never with its secrets', async () => {
  const sent: Rec[] = [];
  vi.stubGlobal('fetch', async (_u: string, o: RequestInit) => {
    const body = JSON.parse(String(o.body)) as Rec; sent.push(body);
    return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'It now reports free space.\n\n```script\n$Password = "HIDDEN_SECRET_1"\nGet-Volume | Sort-Object SizeRemaining\n```\n\nTake the password out.' }] }));
  });
  const ask = (o: object = {}) => post(t, '/api/assistant/script', { name: 'Disk space', language: 'powershell', body: '$Password = "Sup3r-S3cret"\nGet-Volume', companyId: 'exampleco', turns: [{ role: 'user', text: 'Sort it. The password is Sup3r-S3cret' }], ...o });
  expect((await ask()).json().error.message).toContain('The assistant is off');
  await put(t, '/api/admin/ai', { provider: 'anthropic', key: 'k-1' });
  const r = (await ask({ selection: 'Get-Volume' })).json();
  expect(r).toEqual({ text: 'It now reports free space.\n\n\n\nTake the password out.', code: '$Password = "Sup3r-S3cret"\nGet-Volume | Sort-Object SizeRemaining', sources: [], hidden: 1 });
  expect(JSON.stringify(sent)).not.toContain('Sup3r');
  expect(sent[0]!.system).toMatch(/PowerShell script in Atlas/); expect(sent[0]!.system).toContain('belongs to the client ExampleCo');
  expect(sent[0]!.messages.at(-1).content).toMatch(/<current>\n\$Password = "HIDDEN_SECRET_1"[\s\S]*<selection>\nGet-Volume\n<\/selection>[\s\S]*Request: Sort it\. The password is HIDDEN_SECRET_1/);
  await ask({ companyId: null, language: 'bash', body: '' });
  expect(sent[1]!.system).toContain('has to work for every client'); expect(sent[1]!.messages.at(-1).content).toContain('is empty');
  expect((await ask({ body: 'x'.repeat(130_000) })).statusCode).toBe(400);
});

it('tells a script from an example in an answer', () => {
  expect(splitAnswer('Fine as it is. Try:\n```powershell\nGet-Help\n```', 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj')).toMatchObject({ code: null });
  expect(splitAnswer('Here:\n```bash\na\nb\nc\nd\n```', 'a\nb')).toEqual({ text: 'Here:', code: 'a\nb\nc\nd' });
  expect(splitAnswer('```script\nx\n```\nand `y`', '')).toEqual({ text: 'and `y`', code: 'x' });
});

it('lets the assistant and a key for one client see what they may', async () => {
  const lib = await make({ body: '$Password = "Sup3r-S3cret"' }), own = await make({ name: 'Own' }, MINE);
  const key = (await post(t, '/api/admin/api-keys', { name: 'one', scope: 'exampleco' })).json().key as string, as = (method: 'GET' | 'POST', url: string, payload?: object) => t.app.inject({ method, url, headers: { 'x-api-key': key }, ...(payload ? { payload } : {}) });
  expect([(await as('GET', `/api/scripts/${own.id}`)).statusCode, (await as('GET', `/api/scripts/${lib.id}`)).statusCode, (await as('GET', '/api/scripts')).statusCode, (await as('GET', '/api/global/scripts')).statusCode]).toEqual([200, 403, 403, 403]);
  const copyOut = await as('POST', `/api/scripts/${own.id}/copy`, { companyId: null }); expect(copyOut.statusCode).toBe(403);
  const mcp = async (name: string, args: object) => (await t.asAdmin({ method: 'POST', url: '/api/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } })).json().result.content[0].text as string;
  expect(await mcp('read', { type: 'script', id: lib.id })).toMatch(/Language: PowerShell[\s\S]*HIDDEN_SECRET_1/);
  expect(await mcp('search', { query: 'Sup3r' })).toBe('Nothing found');
});
