/* Mail over a real SMTP conversation, invitations and resets, alerts and workflows, monitoring, secure notes. */
import { createServer as createHttp, type Server as HttpServer } from 'node:http';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkDueDomains, checkDueSites, checkSite, realProbes, registeredDomain, uptime, type Probes } from '../automation/monitor.js';
import { runRules } from '../automation/rules.js';
import { flushMail, queueMail } from '../mail/mailer.js';
import { buildMessage } from '../mail/smtp.js';
import { makeTestApp, del, get, post, put, type TestApp } from './test-helpers.js';

/* A mail server that speaks just enough SMTP and keeps what it was given. */
interface Got { from: string; to: string[]; auth: string; data: string }
let server: Server, port = 0, got: Got[] = [], refuse = '';
beforeAll(async () => {
  server = createServer((s) => {
    let m: Got = { from: '', to: [], auth: '', data: '' }, inData = false, buffer = '';
    s.on('error', () => undefined);
    s.write('220 test ESMTP\r\n');
    s.on('data', (d) => {
      buffer += d.toString();
      for (let i = buffer.indexOf('\r\n'); i >= 0; i = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, i); buffer = buffer.slice(i + 2);
        if (inData) { if (line === '.') { inData = false; got.push(m); m = { from: '', to: [], auth: m.auth, data: '' }; s.write('250 ok\r\n'); } else m.data += `${line.replace(/^\./, '')}\r\n`; continue; }
        if (refuse && line.startsWith(refuse)) { s.write('550 5.1.1 no such user here\r\n'); continue; }
        if (line.startsWith('EHLO')) s.write('250-test\r\n250-SIZE 1000000\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (line.startsWith('AUTH PLAIN ')) { m.auth = Buffer.from(line.slice(11), 'base64').toString(); s.write('235 ok\r\n'); }
        else if (line.startsWith('MAIL')) { m.from = line; s.write('250 ok\r\n'); }
        else if (line.startsWith('RCPT')) { m.to.push(/<(.*)>/.exec(line)![1]!); s.write('250 ok\r\n'); }
        else if (line === 'DATA') { inData = true; s.write('354 go\r\n'); }
        else s.write('250 ok\r\n');
      }
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => { server.close(); });

let t: TestApp;
beforeEach(async () => { t = await makeTestApp(); got = []; refuse = ''; });
afterEach(async () => { vi.unstubAllGlobals(); await t.close(); });
const problem = (r: { json: () => any }) => { const e = r.json().error; return e.details ? Object.values(e.details)[0] : e.message; };
const mail = (more: object = {}) => put(t, '/api/admin/mail', { kind: 'smtp', from: 'atlas@example.com', host: '127.0.0.1', port, security: 'none', user: 'u', password: 'p@ss', publicUrl: 'https://atlas.example/', ...more });
const text = (g: Got) => Buffer.from(/text\/plain[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/.exec(g.data)![1]!, 'base64').toString().replace(/\r\n/g, '\n');
const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); };

describe('email', () => {
  it('is set up once, keeps its password to itself, and sends a test', async () => {
    expect(problem(await put(t, '/api/admin/mail', { kind: 'smtp', from: 'nope' }))).toBe('Enter the address mails come from');
    const s = (await mail()).json();
    expect(s).toMatchObject({ hasPassword: true, publicUrl: 'https://atlas.example' });
    expect(JSON.stringify([s, (await get(t, '/api/workspace')).json(), await t.db.prepare('SELECT * FROM settings').all()])).not.toContain('p@ss');
    expect((await post(t, '/api/admin/mail/test', { to: 'me@example.com' })).statusCode).toBe(200);
    expect(got[0]).toMatchObject({ from: 'MAIL FROM:<atlas@example.com>', to: ['me@example.com'], auth: '\0u\0p@ss' });
    expect(text(got[0]!)).toContain('Atlas can send email');
    refuse = 'RCPT';
    expect(problem(await post(t, '/api/admin/mail/test', { to: 'me@example.com' }))).toBe('The mail server answered 550 to RCPT: 5.1.1 no such user here');
    expect((await mail({ host: 'elsewhere.example', password: '', user: '' })).json().hasPassword).toBe(false); // not handed to another server
  });
  it('writes headers that nobody can smuggle lines into', () => {
    const raw = buildMessage({ from: 'a@b.c', fromName: 'Büro "X"\r\nBcc: all@x.y', to: ['d@e.f'], subject: 'Grüße\r\nBcc: evil@x.y', text: 'hi', html: '<p>hi</p>' });
    expect(raw).not.toMatch(/^Bcc:/m);
    const subject = /Subject: (.*(?:\r\n .*)*)/.exec(raw)![1]!.split('\r\n ').map((w) => Buffer.from(w.slice(10, -2), 'base64').toString()).join('');
    expect(subject).toBe('Grüße Bcc: evil@x.y');
  });
  it('tries again when the server is away and gives up in the end', async () => {
    await mail({ port: 1 });
    await queueMail(t.db, { to: ['x@example.com'], subject: 'Later', text: 'Hi' });
    const again = () => t.db.prepare("UPDATE mail_queue SET next_at = '2020-01-01' WHERE next_at IS NOT NULL").run();
    expect(await flushMail(t.db)).toBe(0);
    expect((await get(t, '/api/admin/mail')).json()).toMatchObject({ waiting: 1, problems: [{ subject: 'Later', error: expect.stringContaining('ECONNREFUSED') }] });
    await mail(); await again();
    await flushMail(t.db);
    expect([got.length, (await get(t, '/api/admin/mail')).json().waiting]).toEqual([1, 0]);
    await mail({ port: 1 });
    await queueMail(t.db, { to: ['x@example.com'], subject: 'Never', text: 'Hi' });
    for (let i = 0; i < 6; i++) { await again(); await flushMail(t.db); }
    expect((await get(t, '/api/admin/mail')).json()).toMatchObject({ waiting: 0, problems: [{ subject: 'Never', next: null }] });
  });
  it('sends through Microsoft Graph', async () => {
    const calls: { url: string; body: string; auth?: string }[] = [];
    vi.stubGlobal('fetch', async (u: URL, init: { body: string; headers: Record<string, string> }) => { calls.push({ url: String(u), body: init.body, auth: init.headers.Authorization }); return new Response(String(u).includes('/token') ? '{"access_token":"tok"}' : null, { status: String(u).includes('/token') ? 200 : 202 }); });
    await put(t, '/api/admin/mail', { kind: 'graph', from: 'atlas@example.com', tenant: 'ten', clientId: 'cid', clientSecret: 'sec' });
    expect((await post(t, '/api/admin/mail/test', { to: 'me@example.com' })).statusCode).toBe(200);
    expect(calls.map((c) => c.url)).toEqual(['https://login.microsoftonline.com/ten/oauth2/v2.0/token', 'https://graph.microsoft.com/v1.0/users/atlas%40example.com/sendMail']);
    expect(calls[1]!.auth).toBe('Bearer tok');
    expect(JSON.parse(calls[1]!.body).message.toRecipients).toEqual([{ emailAddress: { address: 'me@example.com' } }]);
  });
});

describe('invitations and forgotten passwords', () => {
  const anon = (url: string, payload: object) => t.anon({ method: 'POST', url, payload });
  const tokenIn = (g: Got) => /token=([\w-]+)/.exec(text(g))![1]!;
  it('invites by mail, or hands the link to the administrator', async () => {
    const plain = (await post(t, '/api/admin/users', { name: 'Kim', email: 'kim@example.com' })).json();
    expect(plain.invitation).toMatchObject({ mailed: false, link: expect.stringContaining('/#/login/welcome?token=') });
    await mail();
    const dana = (await post(t, '/api/admin/users', { name: 'Dana', email: 'dana@example.com' })).json();
    expect(dana.invitation.mailed).toBe(true);
    await until(() => got.length === 1);
    const token = tokenIn(got[0]!);
    expect((await anon('/api/auth/token', { token })).json()).toEqual({ name: 'Dana', email: 'dana@example.com', kind: 'invite' });
    expect((await anon('/api/auth/reset', { token, password: 'short' })).statusCode).toBe(400);
    expect((await anon('/api/auth/reset', { token, password: 'dana-password' })).json().email).toBe('dana@example.com');
    expect((await anon('/api/auth/reset', { token, password: 'other-password' })).statusCode).toBe(404);
    expect((await anon('/api/auth/login', { email: 'dana@example.com', password: 'dana-password' })).statusCode).toBe(200);
  });
  it('makes the invitation look like Atlas, with its pictures inside the mail', async () => {
    await mail();
    await post(t, '/api/admin/users', { name: 'Dana <b>', email: 'dana@example.com' });
    await until(() => got.length === 1);
    const raw = got[0]!.data, html = Buffer.from(/text\/html[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/.exec(raw)![1]!, 'base64').toString();
    expect(html).toContain('Accept the invitation');
    expect(html).toContain(`https://atlas.example/#/login/welcome?token=${tokenIn(got[0]!)}`);
    expect(html).toContain('Dana &#60;b&#62;');
    expect(html).not.toMatch(/src="http/); // Atlas may not be reachable from the mailbox
    const asked = [...html.matchAll(/src="cid:([^"]+)"/g)].map((m) => m[1]), sent = [...raw.matchAll(/^Content-ID: <([^>]+)>/gm)].map((m) => m[1]);
    expect(asked.length).toBeGreaterThan(3);
    expect([...sent].sort()).toEqual([...new Set(asked)].sort());
  });
  it('leaves the logo of Atlas out for those who use their own', async () => {
    await mail();
    await t.db.prepare("INSERT INTO branding (key, type, data, updated_at) VALUES ('signin', 'image/png', '\\x00', '2026-01-01T00:00:00.000Z')").run();
    await post(t, '/api/admin/users', { name: 'Dana', email: 'dana@example.com' });
    await until(() => got.length === 1);
    expect(got[0]!.data).not.toContain('Content-ID: <logo');
  });
  it('sends the pictures through Microsoft Graph too', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: URL, init: { body: string }) => { calls.push(init.body); return new Response(String(u).includes('/token') ? '{"access_token":"tok"}' : null, { status: String(u).includes('/token') ? 200 : 202 }); });
    await put(t, '/api/admin/mail', { kind: 'graph', from: 'atlas@example.com', tenant: 'ten', clientId: 'cid', clientSecret: 'sec', publicUrl: 'https://atlas.example' });
    await post(t, '/api/admin/users', { name: 'Dana', email: 'dana@example.com' });
    await until(() => calls.length === 2);
    const files = JSON.parse(calls[1]!).message.attachments;
    expect(files[0]).toMatchObject({ '@odata.type': '#microsoft.graph.fileAttachment', isInline: true, contentId: expect.any(String), contentBytes: expect.any(String) });
  });
  it('resets a password without telling who has an account', async () => {
    expect((await t.anon({ url: '/api/meta' })).json().forgot).toBe(false);
    await mail();
    expect((await t.anon({ url: '/api/meta' })).json().forgot).toBe(true);
    const known = await anon('/api/auth/forgot', { email: 'Admin@ariat.local' }), unknown = await anon('/api/auth/forgot', { email: 'nobody@ariat.local' });
    expect([known.body, known.statusCode]).toEqual([unknown.body, unknown.statusCode]);
    await until(() => got.length === 1);
    expect(got.map((g) => g.to)).toEqual([['admin@ariat.local']]);
    await anon('/api/auth/reset', { token: tokenIn(got[0]!), password: 'brand-new-one' });
    expect((await t.asAdmin({ url: '/api/auth/me' })).statusCode).toBe(401); // every session ended
    expect((await anon('/api/auth/login', { email: 'admin@ariat.local', password: 'brand-new-one' })).statusCode).toBe(200);
    for (let i = 0; i < 5; i++) await anon('/api/auth/forgot', { email: 'victim@example.com' });
    expect((await anon('/api/auth/forgot', { email: 'victim@example.com' })).statusCode).toBe(429);
  });
});

describe('alerts and workflows', () => {
  const rule = async (kind: string, trigger: object, actions: object[]) => post(t, '/api/admin/rules', { kind, name: `My ${kind}`, trigger, actions });
  const email = { do: 'email', to: ['it@example.com'] };

  it('tells about matching changes once, from now on, in one mail', async () => {
    expect(problem(await rule('alert', { event: 'record' }, [email]))).toContain('Set up email first');
    await mail(); await runRules(t.db);
    await rule('alert', { event: 'record', types: ['company'], actions: ['created', 'deleted'], words: 'acme' }, [email]);
    await runRules(t.db);
    for (const name of ['Acme One', 'Other', 'ACME Two']) await post(t, '/api/companies', { name });
    expect(await runRules(t.db)).toBe(1);
    expect(await runRules(t.db)).toBe(0);
    await flushMail(t.db);
    expect(got).toHaveLength(1);
    expect(text(got[0]!)).toContain('Acme One: Marshall Hearn created\nhttps://atlas.example/#/c/cmp_');
    expect(text(got[0]!)).toContain('ACME Two');
    expect(text(got[0]!)).not.toContain('Other');
  });

  it('misses nothing between a start and the first round, and ignores what came before the rule', async () => {
    await mail();
    await post(t, '/api/companies', { name: 'Before' });
    await new Promise((r) => setTimeout(r, 5));
    await rule('alert', { event: 'record', types: ['company'] }, [email]);
    await post(t, '/api/companies', { name: 'After' });
    expect(await runRules(t.db)).toBe(1); // the very first round
    await flushMail(t.db);
    expect([text(got[0]!).includes('After'), text(got[0]!).includes('Before')]).toEqual([true, false]);
  });

  it('announces a date at the nearest mark only, and again at the next one', async () => {
    await mail();
    const date = (d: number) => new Date(Date.now() + d * 86400e3).toISOString().slice(0, 10);
    await t.db.exec("UPDATE asset_fields SET expiry_date = NULL; UPDATE websites SET ssl_expires = NULL, domain_expires = NULL");
    await t.db.prepare("UPDATE websites SET ssl_expires = ? WHERE id = 'web-1'").run(date(5));
    await rule('alert', { event: 'expiration', days: [30, 7, 1] }, [email]);
    const round = async (daysLater: number) => { await runRules(t.db, Date.now() + daysLater * 86400e3); await flushMail(t.db); return got.length; };
    expect([await round(0), await round(0), await round(2), await round(4), await round(5), await round(6)]).toEqual([1, 1, 1, 2, 2, 2]);
    expect(text(got[0]!)).toContain(`https://www.example.com (ExampleCo): SSL certificate in 5 days (${date(5)})`);
  });

  it('flags, labels and starts processes, and does not chase its own tail', async () => {
    const flag = (await get(t, '/api/admin/flag-types')).json().items[0].id, label = (await post(t, '/api/admin/labels', { name: 'New', color: '#112233' })).json().id;
    const template = (await post(t, '/api/admin/process-templates', { name: 'Onboarding', desc: '', tasks: [{ name: 'Call', desc: '', subs: ['Now'] }] })).json().id;
    await runRules(t.db);
    expect((await rule('workflow', { event: 'record', types: ['company'] }, [{ do: 'flag', flagTypeId: flag }, { do: 'label', labelId: label }, { do: 'process', templateId: template }])).statusCode).toBe(201);
    const c = (await post(t, '/api/companies', { name: 'Fresh' })).json();
    expect([await runRules(t.db), await runRules(t.db), await runRules(t.db)]).toEqual([1, 0, 0]);
    const ws = (await get(t, '/api/workspace')).json();
    expect(ws.flags.find((f: { record: string }) => f.record === c.id)).toMatchObject({ flag, by: 'My workflow' });
    expect(ws.recordLabels).toEqual([{ label, type: 'company', id: c.id }]);
    expect(ws.processes.find((p: { company: string }) => p.company === c.id)).toMatchObject({ name: 'Onboarding: Fresh', runs: 1 });
    expect(problem(await rule('alert', { event: 'record' }, [{ do: 'label', labelId: label }]))).toContain('only send');
  });

  it('posts to webhooks and shows what went wrong', async () => {
    const sent: { url: string; body: any }[] = []; let status = 200;
    vi.stubGlobal('fetch', async (u: string, init: { body: string }) => { sent.push({ url: u, body: JSON.parse(init.body) }); return new Response('', { status }); });
    await runRules(t.db);
    const r = (await rule('alert', { event: 'account', actions: ['created user'] }, [{ do: 'webhook', url: 'https://chat.example/hook' }, { do: 'webhook', url: 'https://x.westeurope.logic.azure.com/y' }])).json();
    await post(t, '/api/admin/users', { name: 'Lee', email: 'lee@example.com', password: 'lee-password' });
    await runRules(t.db);
    expect(sent[0]!.body).toMatchObject({ text: expect.stringContaining('created user'), rule: 'My alert' });
    expect(sent[1]!.body.attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive');
    status = 500;
    expect(problem(await post(t, `/api/admin/rules/${r.id}/test`, {}))).toBe('The webhook answered 500; The webhook answered 500');
    expect((await get(t, '/api/admin/rules')).json().items[0].runs).toHaveLength(2);
    expect((await t.as(await t.addUser('u@ariat.local'), { url: '/api/admin/rules' })).statusCode).toBe(403);
  });
});

describe('website monitoring', () => {
  const probes = (up: () => boolean): Probes => ({
    http: async () => (up() ? { ok: true, code: 200, ms: 50, error: '' } : { ok: false, code: 0, ms: 9, error: 'Connection refused' }),
    tls: async () => ({ valid: true, expires: '2027-03-01', issuer: 'Test CA', error: '' }),
    dns: async () => ({ a: [{ address: '192.0.2.1', ttl: 60 }], aaaa: [], mx: [], ns: ['ns1.example.com'], spf: 'v=spf1 -all', dmarc: '', dkim: [] }),
    domain: async (d) => (d === 'example.com' ? { expires: '2027-06-01', registrar: 'Names Inc.', registered: '1995-08-14', locked: true, dnssec: false } : null),
    owner: async () => 'Example Hosting LLC',
    page: async () => ({ title: 'Example & Sons', platform: 'WordPress 6.5', server: 'nginx', url: 'https://www.example.com/' }),
  });
  it('checks what is due, calls a site down at the second miss, and tells the alerts', async () => {
    let up = true; const p = probes(() => up);
    expect(await checkDueSites(t.db, p)).toBe(0); // nothing is watched until somebody asks for it
    await put(t, '/api/websites/web-1', { monitor: true });
    await t.db.prepare('UPDATE websites SET monitored_at = NULL').run();
    expect([await checkDueSites(t.db, p), await checkDueSites(t.db, p)]).toEqual([1, 0]);
    expect([await checkDueDomains(t.db, p), await checkDueDomains(t.db, p)]).toEqual([1, 0]);
    const site = async () => (await get(t, '/api/workspace')).json().websites[0];
    expect(await site()).toMatchObject({ state: 'up', status: 'Up, 200, 50 ms', sslExpires: '2027-03-01', domainExpires: '2027-06-01', details: { dns: { spf: 'v=spf1 -all' }, tls: { issuer: 'Test CA' } } });
    await runRules(t.db);
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => { sent.push(JSON.parse(init.body).text); return new Response(''); });
    await post(t, '/api/admin/rules', { kind: 'alert', name: 'Sites', trigger: { event: 'website' }, actions: [{ do: 'webhook', url: 'https://chat.example/' }] });
    const round = async () => { await checkSite(t.db, 'web-1', p); await runRules(t.db); return (await site()).state; };
    up = false;
    expect([await round(), await round(), await round()]).toEqual(['up', 'down', 'down']);
    up = true;
    expect(await round()).toBe('up');
    expect(sent).toEqual(['Sites\n• https://www.example.com (ExampleCo): went down', 'Sites\n• https://www.example.com (ExampleCo): came back']);
    expect((await uptime(t.db, 'web-1')).day).toEqual({ uptime: 40, ms: 50 });
    expect((await get(t, '/api/websites/web-1/uptime')).json().slots).toHaveLength(48);
  });
  it('asks the registry apart from the checks, and again in an hour when it does not answer', async () => {
    let calls = 0, busy = true; const p: Probes = { ...probes(() => true), domain: async () => { calls++; return busy ? undefined : { expires: '2027-06-01', registrar: 'Names Inc.', registered: '', locked: false, dnssec: false }; } };
    await put(t, '/api/websites/web-1', { monitor: true });
    expect(await checkDueDomains(t.db, p)).toBe(0); // its address in DNS is not known yet
    await checkDueSites(t.db, p); expect(calls).toBe(0);
    await checkDueDomains(t.db, p); busy = false; await checkDueDomains(t.db, p); expect(calls).toBe(1);
    await checkDueDomains(t.db, p, Date.now() + 61 * 60_000); await checkDueDomains(t.db, p, Date.now() + 61 * 60_000);
    expect(calls).toBe(2);
    expect((await get(t, '/api/websites/web-1')).json()).toMatchObject({ domainExpires: '2027-06-01', found: { registrar: 'Names Inc.' } });
  });
  it('does not let one registry that is silent keep the others, or a check by hand, waiting', async () => {
    const p: Probes = { ...probes(() => true), domain: async (d) => (d === 'example.com' ? undefined : { expires: '2028-01-01', registrar: 'B', registered: '', locked: false, dnssec: false }) };
    const b = (await post(t, '/api/companies/exampleco/websites', { name: 'https://b-site.com', monitor: true })).json().id; await put(t, '/api/websites/web-1', { monitor: true });
    await checkDueSites(t.db, p); await checkDueDomains(t.db, p);
    expect((await get(t, `/api/websites/${b}`)).json().domainExpires).toBe('2028-01-01');
    const start = Date.now(); await checkSite(t.db, b, { ...p, domain: () => new Promise(() => {}) }, true, 50);
    expect(Date.now() - start).toBeLessThan(2000);
  });
  it('reads the title, the platform and where a page ends up', async () => {
    const web = createHttp((req, res) => { if (req.url === '/') { res.writeHead(301, { Location: '/home' }); res.end(); } else { res.writeHead(200, { 'Content-Type': 'text/html', Server: 'nginx/1.2' }); res.end(req.url === '/plain' ? '<p>hi' : req.url === '/shop' ? '<title>Shop</title><script src="https://cdn.shopify.com/x.js"></script>' : '<html><head><meta content="WordPress 6.5" name="generator">\n<title>\n Smith &amp; Co &#8211; Home</title>' + 'x'.repeat(600_000)); } }).listen(0, '127.0.0.1');
    await new Promise((r) => web.once('listening', r));
    const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
    expect(await realProbes.page(`${base}/`)).toEqual({ title: 'Smith & Co \u2013 Home', platform: 'WordPress 6.5', server: 'nginx/1.2', url: `${base}/home` });
    expect(await realProbes.page(`${base}/shop`)).toMatchObject({ title: 'Shop', platform: 'Shopify' });
    expect(await realProbes.page(`${base}/plain`)).toMatchObject({ title: '', platform: '' });
    web.close(); web.closeAllConnections();
    expect(await realProbes.page('http://127.0.0.1:1/')).toBeNull();
  });
  it('really asks a server, follows redirects and understands refusals', async () => {
    const web: HttpServer = createHttp((req, res) => { if (req.url === '/go') { res.writeHead(302, { Location: '/ok' }); res.end(); } else if (req.url === '/loop') { res.writeHead(302, { Location: '/loop' }); res.end(); } else { res.writeHead({ '/ok': 200, '/login': 401 }[req.url!] ?? 500); res.end('x'.repeat(1e6)); } }).listen(0, '127.0.0.1');
    await new Promise((r) => web.once('listening', r));
    const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`, ask = async (path: string) => { const r = await realProbes.http(base + path); return [r.ok, r.code, r.error]; };
    expect([await ask('/go'), await ask('/login'), await ask('/bad'), await ask('/loop')]).toEqual([[true, 200, ''], [true, 401, ''], [false, 500, 'HTTP 500'], [false, 302, 'It redirects in circles']]);
    web.close(); web.closeAllConnections();
    expect((await realProbes.http('http://127.0.0.1:1/')).error).toBe('Connection refused');
  });
  it('finds the registered domain', () => {
    expect(['www.example.com', 'a.b.example.co.uk', 'example.de', '10.0.0.1', 'intranet', 'x.com.au'].map(registeredDomain)).toEqual(['example.com', 'example.co.uk', 'example.de', '', '', 'x.com.au']);
  });
});

describe('secure notes', () => {
  const open = (path: string, token: string) => t.anon({ method: 'POST', url: `/api/public/note${path}`, payload: { token } });
  it('can be read once and leaves nothing behind', async () => {
    const n = (await post(t, '/api/notes', { title: 'Wi-Fi', text: 'pass <b>open-sesame</b>', hours: 24 })).json(), token = n.path.split('#')[1];
    expect(JSON.stringify(await t.db.prepare('SELECT * FROM secure_notes').all())).not.toContain('sesame');
    expect([(await open('', token)).json().once, (await open('', token)).statusCode]).toEqual([true, 200]);
    expect((await open('/open', token)).json()).toEqual({ text: 'pass <b>open-sesame</b>' }); // its name is only for the sender
    expect((await open('/open', token)).statusCode).toBe(404);
    expect(await t.db.prepare('SELECT body FROM secure_notes').get()).toEqual({ body: '' });
    expect((await get(t, '/api/notes')).json().items[0]).toMatchObject({ title: 'Wi-Fi', readable: false, opened: expect.any(String) });
    const other = await t.addUser('n@ariat.local');
    expect((await t.as(other, { url: '/api/notes' })).json().items).toEqual([]);
    expect((await t.as(other, { method: 'DELETE', url: `/api/notes/${n.id}` })).statusCode).toBe(404);
    expect((await del(t, `/api/notes/${n.id}`)).statusCode).toBe(200);
  });
  it('stops with the sharing switch', async () => {
    const n = (await post(t, '/api/notes', { text: 'x', hours: 1, once: false })).json(), token = n.path.split('#')[1];
    expect([(await open('/open', token)).statusCode, (await open('/open', token)).statusCode]).toEqual([200, 200]);
    await put(t, '/api/admin/settings/security', { sharing: false });
    expect([(await open('/open', token)).statusCode, (await post(t, '/api/notes', { text: 'x', hours: 1 })).statusCode]).toEqual([404, 403]);
  });
});
