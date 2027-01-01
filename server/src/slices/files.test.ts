/* Files on records, photos, pictures inside texts, public article links, client details, own branding. */
import { existsSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { filesDir } from '../lib/files.js';
import { plainText } from '../lib/asset-fields.js';
import { makeTestApp, del, get, post, put, type TestApp } from './test-helpers.js';

let t: TestApp;
beforeAll(async () => { t = await makeTestApp(); });
afterAll(async () => { await t.close(); });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), DATA = `data:image/png;base64,${PNG.toString('base64')}`;
const upload = (url: string, body: Buffer, method: 'POST' | 'PUT' = 'POST', token = t.token) => t.as(token, { method, url, payload: body, headers: { 'content-type': 'application/octet-stream' } });
const onDisk = async () => readdirSync(await filesDir(t.db)).length;
const problem = (r: { json: () => any }) => { const e = r.json().error; return e.details ? Object.values(e.details)[0] : e.message; };

describe('files', () => {
  it('stores, serves, renames and deletes a file, and never lets it act as a page', async () => {
    const html = Buffer.from('<script>alert(1)</script>'), before = await onDisk();
    const f = (await upload('/api/records/company/exampleco/files?name=..%2F..%2Fevil%0A.html', html)).json();
    expect(f).toMatchObject({ name: '.. .. evil .html', mime: 'application/octet-stream', size: html.length, by: 'Marshall Hearn' });
    const got = await get(t, f.url);
    expect(got.rawPayload.equals(html)).toBe(true);
    expect([got.headers['content-type'], got.headers['content-disposition'], got.headers['content-security-policy']]).toEqual(['application/octet-stream', "attachment; filename*=UTF-8''..%20..%20evil%20.html", "default-src 'none'; sandbox"]);
    expect((await t.anon({ url: f.url })).statusCode).toBe(401);
    expect((await put(t, `/api/files/${f.id}`, { name: 'notes.txt' })).json().name).toBe('notes.txt');
    expect((await get(t, '/api/workspace')).json().files.map((x: { name: string }) => x.name)).toEqual(['notes.txt']);
    await del(t, `/api/files/${f.id}`);
    expect([await onDisk(), (await get(t, f.url)).statusCode]).toEqual([before, 404]);
    expect(problem(await upload('/api/records/company/exampleco/files', Buffer.alloc(0)))).toBeTruthy();
    expect(await onDisk()).toBe(before);
  });

  it('shows the files of a password only to people who may see the password', async () => {
    const pw = (await get(t, '/api/workspace')).json().passwords[0].id, user = await t.addUser('files@ariat.local');
    const f = (await upload(`/api/records/password/${pw}/files?name=key.pem`, Buffer.from('KEY'))).json();
    expect((await t.as(user, { url: f.url })).statusCode).toBe(404);
    expect((await upload(`/api/records/password/${pw}/files?name=x`, PNG, 'POST', user)).statusCode).toBe(404);
    expect((await t.as(user, { url: '/api/workspace' })).json().files).toEqual([]);
    const before = await onDisk();
    await del(t, `/api/passwords/${pw}`);
    expect(await onDisk()).toBe(before - 1); // gone with its record
  });

  it('sorts photos into folders and refuses anything that is no picture', async () => {
    const folder = (await post(t, '/api/companies/exampleco/photo-folders', { name: 'Server room' })).json();
    const p = (await upload(`/api/companies/exampleco/photos?name=rack.png&folder=${folder.id}`, PNG)).json();
    expect([p.mime, p.folder, (await get(t, p.url)).headers['content-disposition']]).toEqual(['image/png', folder.id, "inline; filename*=UTF-8''rack.png"]);
    expect(problem(await upload('/api/companies/exampleco/photos?name=x.png', Buffer.from('<svg onload="x">')))).toContain('Use a PNG');
    await del(t, `/api/photo-folders/${folder.id}`);
    expect((await get(t, '/api/workspace')).json().photos).toMatchObject([{ id: p.id, company: 'exampleco', folder: '' }]);
  });
});

describe('formatted texts', () => {
  it('turns pasted pictures into files, which go with the article', async () => {
    const before = await onDisk();
    const a = (await post(t, '/api/companies/exampleco/articles', { name: 'Guide', html: `<h2>One</h2><img src="${DATA}" alt="x"><img src="data:image/png;base64,PHN2Zz4=">` })).json();
    const url = /src="(\/api\/files\/file_[\w]+)"/.exec(a.html)![1]!;
    expect(a.html).toBe(`<h2>One</h2><img src="${url}" alt="x"><img src="">`);
    expect((await get(t, url)).rawPayload.equals(PNG)).toBe(true);
    await put(t, `/api/articles/${a.id}`, { name: 'Guide 2' });
    expect(await onDisk()).toBe(before + 1);
    await put(t, `/api/articles/${a.id}`, { html: '<p>Nothing</p>' });
    expect(await onDisk()).toBe(before + 1); // the earlier version still shows it; article-versions.test.ts has the rest
    await del(t, `/api/articles/${a.id}`);
    expect(await onDisk()).toBe(before);
  });

  it('keeps the pictures of both client texts and the logo apart', async () => {
    const pic = `<img src="${DATA}">`, c = async (b: Record<string, unknown>) => (await put(t, '/api/companies/exampleco', b)).json();
    const first = await c({ notes: pic, portalNotes: pic });
    await upload('/api/companies/exampleco/logo', PNG, 'PUT');
    const n = await onDisk(), again = await c({ notes: first.notes });
    expect([await onDisk(), again.portalNotes, (await get(t, again.logo)).statusCode]).toEqual([n, first.portalNotes, 200]);
    await c({ portalNotes: '' });
    expect(await onDisk()).toBe(n - 1);
    await del(t, '/api/companies/exampleco/logo');
    expect(await onDisk()).toBe(n - 2);
  });

  it('stores the formatting of long asset fields next to their words', async () => {
    const field = (await get(t, '/api/workspace')).json().layouts.find((l: { id: string }) => l.id === 'computer-assets').fields.find((f: { label: string }) => f.label === 'Notes');
    expect(field.type).toBe('rich');
    const a = (await post(t, '/api/companies/exampleco/assets', { layoutId: 'computer-assets', name: 'PC', fields: [{ fieldId: field.id, value: `<p>Hello <b>you</b></p><img src="${DATA}">` }] })).json();
    const notes = (x: { fields: { l?: string }[] }) => x.fields.find((f) => f.l === 'Notes') as { v: string; html?: string };
    expect(notes(a)).toMatchObject({ v: 'Hello you', html: expect.stringContaining('/api/files/file_') });
    const plain = (await put(t, `/api/assets/${a.id}`, { fields: [{ fieldId: field.id, value: 'a < b' }] })).json();
    expect([notes(plain).v, notes(plain).html]).toEqual(['a < b', undefined]);
    expect(plainText('<p>One &amp; two</p><ul><li>x</li></ul>')).toBe('One & two\nx');
  });
});

describe('public article links', () => {
  it('works without an account, for that article only, until it is taken back', async () => {
    const a = (await post(t, '/api/kb', { name: 'VPN', html: `<p>Hi</p><img src="${DATA}">` })).json(), other = (await post(t, '/api/kb', { name: 'Secret', html: `<img src="${DATA}">` })).json();
    const { share } = (await post(t, `/api/articles/${a.id}/share`, {})).json(), url = (s: string) => `/api/public/article?token=${s}`;
    expect((await post(t, `/api/articles/${a.id}/share`, {})).json().share).toBe(share); // the same link again
    const seen = (await t.anon({ url: url(share) })).json(), pic = /src="([^"]+)"/.exec(seen.html)![1]!;
    expect([seen.name, Object.keys(seen).sort()]).toEqual(['VPN', ['html', 'name', 'updated']]);
    expect((await t.anon({ url: pic })).rawPayload.equals(PNG)).toBe(true);
    const foreign = /file_\w+/.exec(other.html)![0];
    expect((await t.anon({ url: `/api/public/article/file?token=${share}&id=${foreign}` })).statusCode).toBe(404);
    for (const bad of ['', 'x'.repeat(32)]) expect((await t.anon({ url: url(bad) })).statusCode).toBe(404);
    await put(t, '/api/admin/settings/security', { sharing: false });
    expect([(await t.anon({ url: url(share) })).statusCode, (await post(t, `/api/articles/${other.id}/share`, {})).statusCode]).toEqual([404, 403]);
    await put(t, '/api/admin/settings/security', { sharing: true });
    await del(t, `/api/articles/${a.id}/share`);
    expect((await t.anon({ url: url(share) })).statusCode).toBe(404);
  });
});

it('keeps more about a client and rules out circles of parents', async () => {
  const a = (await post(t, '/api/companies', { name: 'Holding', nickname: 'HQ', address2: 'Floor 3', country: 'US' })).json();
  expect(a).toMatchObject({ nickname: 'HQ', address2: 'Floor 3', country: 'US', parent: null });
  expect((await put(t, '/api/companies/exampleco', { parentId: a.id })).json().parent).toBe(a.id);
  expect(problem(await put(t, `/api/companies/${a.id}`, { parentId: 'exampleco' }))).toBe('A client cannot be its own parent');
  await del(t, `/api/companies/${a.id}`);
  expect((await get(t, '/api/companies/exampleco')).json().parent).toBeNull();
});

it('serves own logos and stylesheet to everybody, set by administrators only', async () => {
  const user = await t.addUser('brand@ariat.local');
  expect((await upload('/api/admin/branding/header', PNG, 'PUT', user)).statusCode).toBe(403);
  const urls = (await upload('/api/admin/branding/header', PNG, 'PUT')).json();
  expect((await t.anon({ url: '/api/meta' })).json().branding).toEqual(urls);
  expect((await t.anon({ url: urls.header })).headers['content-type']).toBe('image/png');
  expect(problem(await upload('/api/admin/branding/favicon', Buffer.from('<svg>'), 'PUT'))).toContain('Use a PNG');
  await upload('/api/admin/branding/css', Buffer.from('body{}'), 'PUT');
  expect((await t.anon({ url: '/api/branding/css' })).headers['content-type']).toBe('text/css; charset=utf-8');
  expect((await del(t, '/api/admin/branding/header')).json().header).toBeUndefined();
  expect(existsSync(await filesDir(t.db))).toBe(true);
});
