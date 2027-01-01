import { beforeEach, expect, it } from 'vitest';
import { get, makeTestApp, post, put, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
let t: TestApp, admin: Rec, firewall: Rec, script: Rec;
const C = 'exampleco', params = [
  { name: 'Phone', source: { from: 'client', field: 'phone' } }, { name: 'Gateway', source: { from: 'asset', layout: 'firewalls', field: 'Test address' } },
  { name: 'Password', type: 'secret', required: true, source: { from: 'password', name: 'Fill Admin', part: 'password' } }, { name: 'User', source: { from: 'password', name: 'fill admin', part: 'username' } },
  { name: 'All', type: 'switch' }, { name: 'Days', type: 'number', source: { from: 'text', text: '30' } },
];
beforeEach(async () => {
  t = await makeTestApp();
  await put(t, `/api/companies/${C}`, { phone: "555 'x'" });
  admin = (await post(t, `/api/companies/${C}/passwords`, { name: 'Fill Admin', username: 'adm', password: "s3cr'et$1", otp: 'JBSWY3DPEHPK3PXP' })).json();
  const layout = await t.db.prepare("SELECT fields FROM asset_layouts WHERE id = 'firewalls'").get() as { fields: string };
  await t.db.prepare("UPDATE asset_layouts SET fields = ? WHERE id = 'firewalls'").run(JSON.stringify([...JSON.parse(layout.fields), { id: 'ta', label: 'Test address', type: 'text' }, { id: 'ts', label: 'Test secret', type: 'secret' }]));
  await t.db.prepare("DELETE FROM assets WHERE layout_id = 'firewalls'").run();
  firewall = (await post(t, `/api/companies/${C}/assets`, { layoutId: 'firewalls', name: 'FW', fields: [{ fieldId: 'ta', value: '10.0.0.1' }, { fieldId: 'ts', value: 'psk-99' }] })).json();
  script = (await post(t, '/api/scripts', { name: 'Join', language: 'powershell', body: 'param([securestring]$Password, [switch]$All, [int]$Days)\n$p = {{Phone}}; $g = "gw {{Gateway}}"; $u = {{User}}', params })).json();
  return () => t.close();
});
const fill = async (o: object = {}, id = script.id) => { const r = await post(t, `/api/scripts/${id}/fill`, { companyId: C, ...o }); return { code: r.statusCode, head: r.headers, ...(r.json() as Rec) } as Rec; };
const used = async () => (await t.db.prepare("SELECT action, title FROM activity_log WHERE action ILIKE '%“Join”%' OR (title = 'Join' AND action ILIKE 'filled%') ORDER BY seq").all() as Rec[]).map((r) => `${r.action} ${r.title}`);

it('takes values from the documentation, and shows no secret before it is asked for', async () => {
  const r = await fill();
  expect(r.ready, JSON.stringify(r)).toBe(true); expect(r.head['cache-control']).toBe('no-store');
  expect(r.body).toContain("$p = '555 ''x'''; $g = \"gw 10.0.0.1\"; $u = 'adm'");
  expect(r.command).toBe(".\\Join.ps1 -Password (ConvertTo-SecureString '••••••••' -AsPlainText -Force) -Days 30");
  expect(JSON.stringify(r)).not.toContain('s3cr'); expect(r.secrets).toBe(1); expect(await used()).toEqual([]);
  const open = await fill({ reveal: true, values: { All: { from: 'text', text: 'true' } } });
  expect(open.command).toBe(".\\Join.ps1 -Password (ConvertTo-SecureString 's3cr''et$1' -AsPlainText -Force) -All -Days 30");
  expect(await used()).toEqual(['used for “Join”: Fill Admin', 'filled in for ExampleCo Join']);
  // The choice stays for this client, the secret does not.
  expect((await fill()).command).toContain('-All'); expect(JSON.stringify(await t.db.prepare('SELECT * FROM fill_choices').all())).not.toContain('s3cr');
});

it('says what is missing, and takes another record for once', async () => {
  const none = await fill({ companyId: null }), by = (r: Rec, n: string) => r.values.find((v: Rec) => v.name === n);
  expect([by(none, 'Phone').error, by(none, 'Password').error, none.ready]).toEqual(['Choose a client first', 'Choose a client first', false]);
  await post(t, `/api/companies/${C}/passwords`, { name: 'Fill admin', password: 'x' });
  expect(by(await fill(), 'Password').error).toBe('There are 2 that fit. Choose one');
  expect((await fill({ reveal: true })).code).toBe(400);
  const r = await fill({ reveal: true, values: { Password: { from: 'asset', id: firewall.id, field: 'Test secret' }, User: { from: 'password', id: admin.id, part: 'otp' } } });
  expect(r.command).toContain("'psk-99'"); expect(r.body).toMatch(/\$u = '\d{6}'/);
  expect((await used()).slice(0, 2)).toEqual(['used Test secret for “Join”: FW', 'used for “Join”: Fill Admin']);
  expect(by(await fill({ values: { Password: { from: 'text', text: 'typed!' } } }), 'Password')).toMatchObject({ secret: true, shown: '••••••••' });
});

it('keeps secrets out of scripts and from people without access', async () => {
  expect((await put(t, `/api/scripts/${script.id}`, { params: [{ name: 'P', type: 'secret', source: { from: 'text', text: 'hunter2' } }] })).statusCode).toBe(400);
  expect((await put(t, `/api/scripts/${script.id}`, { params: [{ name: 'P' }, { name: 'p' }] })).statusCode).toBe(400);
  const tech = await t.addUser('tech@example.com'), r = (await post(t, `/api/scripts/${script.id}/fill`, { companyId: C, values: { User: { from: 'password', id: admin.id, part: 'username' } } }, tech)).json();
  expect(r.values.map((v: Rec) => v.error).filter(Boolean)).toEqual(['You do not have access to this client’s passwords', 'The password chosen here is gone. Choose another']);
  const key = (await post(t, '/api/admin/api-keys', { name: 'one', scope: C })).json().key as string, other = (await post(t, '/api/companies', { name: 'Other' })).json().id;
  const theirs = (await post(t, `/api/companies/${other}/passwords`, { name: 'Theirs', password: 'zzz' })).json(), own = (await post(t, `/api/companies/${C}/scripts`, { name: 'Own', body: '{{P}}', params: [{ name: 'P', source: { from: 'password', id: theirs.id } }] })).json();
  const as = async (id: string, payload: object) => t.app.inject({ method: 'POST', url: `/api/scripts/${id}/fill`, headers: { 'x-api-key': key }, payload });
  expect((await as(script.id, { companyId: C })).statusCode).toBe(403);
  expect((await as(own.id, { companyId: other, reveal: true })).json().error.message).toMatch(/gone/);
  expect((await as(own.id, { values: { P: { from: 'client', field: 'phone' } } })).json().body).toContain('555');
});

it('looks at the new client when a script goes there', async () => {
  const own = (await post(t, `/api/companies/${C}/scripts`, { name: 'Own', body: '{{P}}', params: [{ name: 'P', source: { from: 'password', id: admin.id } }] })).json(), other = (await post(t, '/api/companies', { name: 'Other' })).json().id;
  const copy = (await post(t, `/api/scripts/${own.id}/copy`, { companyId: other })).json(), P = { name: 'P', source: { from: 'password', name: 'Fill Admin', part: 'password' } };
  expect(copy.params).toMatchObject([P]); expect(copy.params[0].source.id).toBeUndefined();
  expect((await post(t, `/api/scripts/${copy.id}/fill`, {})).json().values[0].error).toBe('This client has no password “Fill Admin”. Choose one');
  await post(t, `/api/records/script/${own.id}/move`, { companyId: null });
  const moved = (await get(t, `/api/scripts/${own.id}`)).json(); expect(moved.params).toMatchObject([P]); expect(moved.params[0].source.id).toBeUndefined();
});
