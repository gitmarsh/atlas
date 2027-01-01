/* Writing in an article: automatic saves, earlier versions, two people at once, and pictures that must not get lost. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { all, one, run } from '../db.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

type Rec = Record<string, any>;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

describe('writing in an article', () => {
  let t: TestApp, dana: string, id: string;
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, token?: string) => {
    const o = { method, url, ...(payload ? { payload } : {}) }, r = await (token ? await t.as(token, o) : await t.asAdmin(o));
    return { status: r.statusCode, body: r.json() as Rec };
  };
  const save = (body: Rec, token?: string) => call('PUT', `/api/articles/${id}`, body, token);
  const versions = async () => (await call('GET', `/api/articles/${id}/versions`)).body.items as Rec[];
  /** As if the last save had been some minutes ago. */
  const later = async (minutes: number) => { const at = new Date(Date.now() - minutes * 60_000).toISOString(); await run(t.db, 'UPDATE articles SET text_at = ?, run_at = ? WHERE id = ?', at, at, id); };
  const upload = async (bytes = PNG, type = 'application/octet-stream') => t.asAdmin({ method: 'POST', url: `/api/articles/${id}/pictures?name=rack.png`, payload: bytes, headers: { 'content-type': type } });

  beforeEach(async () => {
    t = await makeTestApp(); dana = await t.addUser('dana@example.com');
    id = (await call('POST', '/api/companies/exampleco/articles', { name: 'VPN', html: '<p>one</p>' })).body.id;
  });
  afterEach(async () => await t.close());

  it('keeps what the text was before each save, and gives it back', async () => {
    expect(await versions()).toEqual([]);
    await save({ html: '<p>two</p>' }, dana); await save({ name: 'VPN access' });
    const [last, first] = await versions();
    expect(last).toMatchObject({ name: 'VPN', by: 'dana' });
    expect((await call('GET', `/api/articles/${id}/versions/${first!.id}`)).body).toMatchObject({ name: 'VPN', html: '<p>one</p>' });
    expect((await call('GET', `/api/articles/${id}/versions/av_none`)).status).toBe(404);
  });

  it('knows from the start who wrote an imported article, and keeps that text on the first change', async () => {
    expect((await call('POST', '/api/companies/exampleco/articles/import', { csv: 'name,content\nBackups,Every night\n' }, dana)).body).toEqual({ imported: 1 });
    id = (await one<{ id: string }>(t.db, "SELECT id FROM articles WHERE name = 'Backups'"))!.id;
    expect((await call('GET', `/api/articles/${id}`)).body).toMatchObject({ rev: 1, textBy: 'dana' });
    await save({ html: '<p>Every hour</p>', rev: 1 });
    const [v] = await versions();
    expect((await call('GET', `/api/articles/${id}/versions/${v!.id}`)).body).toMatchObject({ html: '<p>Every night</p>', by: 'dana' });
    expect((await save({ html: '<p>Never</p>', rev: 1 })).status).toBe(409);
  });

  it('makes no version when only the folder or the portal switch changed, or nothing', async () => {
    await save({ folder: 'Network' }); await save({ public: true }); await save({ html: '<p>one</p>' });
    expect(await versions()).toEqual([]);
    expect((await call('GET', `/api/articles/${id}`)).body.rev).toBe(1);
  });

  it('counts the automatic saves of one sitting as one version and one entry in the activity log', async () => {
    const entries = async () => (await one<{ n: number }>(t.db, "SELECT COUNT(*) n FROM activity_log WHERE record_id = ? AND action = 'updated'", id))!.n;
    await later(60);
    for (const n of [1, 2, 3]) await save({ html: `<p>draft ${n}</p>`, auto: true });
    expect((await versions()).length).toBe(1);
    expect(await entries()).toBe(1);
    await later(11); await save({ html: '<p>after lunch</p>', auto: true });
    expect((await versions()).length).toBe(2);
    await save({ html: '<p>dana goes on</p>', auto: true }, dana);
    expect((await versions()).length).toBe(3);
    expect(await entries()).toBe(3);
  });

  it('starts a new version now and then in a long sitting', async () => {
    await later(60); await save({ html: '<p>a</p>', auto: true });
    await run(t.db, 'UPDATE articles SET run_at = ? WHERE id = ?', new Date(Date.now() - 31 * 60_000).toISOString(), id);
    await save({ html: '<p>b</p>', auto: true });
    expect((await versions()).length).toBe(2);
  });

  it('refuses a save over a text the sender has not seen', async () => {
    const rev = (await call('GET', `/api/articles/${id}`)).body.rev;
    expect((await save({ html: '<p>from dana</p>', rev, auto: true }, dana)).body.rev).toBe(rev + 1);
    const no = await save({ html: '<p>from me</p>', rev, auto: true });
    expect(no.status).toBe(409);
    expect(no.body.error.message).toBe('dana changed this article while you were writing');
    expect((await call('GET', `/api/articles/${id}`)).body.html).toBe('<p>from dana</p>');
    // The same text twice is no conflict: an answer that got lost on the way is sent again.
    expect((await save({ html: '<p>from dana</p>', rev, auto: true }, dana)).status).toBe(200);
    // Another folder in between is no conflict either.
    await save({ folder: 'Network' }, dana);
    expect((await save({ html: '<p>both</p>', rev: rev + 1, auto: true })).status).toBe(200);
  });

  it('tells who else is writing, until they stop', async () => {
    const here = (tab: string, token?: string, done = false) => call('POST', `/api/articles/${id}/editing`, { tab, done }, token);
    expect((await here('a')).body).toMatchObject({ rev: 1, others: [] });
    expect((await here('b', dana)).body.others).toEqual([{ name: 'Marshall Hearn', you: false }]);
    expect((await here('a')).body.others).toEqual([{ name: 'dana', you: false }]);
    await here('b', dana, true);
    expect((await here('a')).body.others).toEqual([]);
    expect((await here('c')).body.others).toEqual([{ name: 'Marshall Hearn', you: true }]);
  });

  it('keeps a picture as long as the text or an earlier version shows it', async () => {
    const files = async () => (await all<{ id: string }>(t.db, "SELECT id FROM files WHERE record_id = ? AND kind = 'inline'", id)).length;
    const url = (await upload()).json().url as string;
    expect(url).toMatch(/^\/api\/files\/file_/);
    await save({ html: '<p>not placed yet</p>', auto: true }); expect(await files()).toBe(1); // still on its way into the text
    await save({ html: `<p><img src="${url}"></p>` }); await save({ html: '<p>gone</p>' });
    await run(t.db, "UPDATE files SET created_at = '2020-01-01T00:00:00.000Z'");
    await save({ html: '<p>still gone</p>' }); expect(await files()).toBe(1); // an earlier version shows it
    await run(t.db, 'DELETE FROM article_versions'); await save({ html: '<p>nobody needs it</p>' }); expect(await files()).toBe(0);
  });

  it('takes only pictures', async () => {
    expect((await upload(Buffer.from('<svg onload=alert(1)>'))).statusCode).toBe(400);
  });

  it('shows a public link only the pictures of the text as it is now', async () => {
    const url = (await upload()).json().url as string, file = url.split('/').pop()!;
    await save({ html: `<p><img src="${url}"></p>` });
    const token = (await call('POST', `/api/articles/${id}/share`)).body.share as string;
    const open = async () => (await t.anon({ method: 'GET', url: `/api/public/article/file?token=${token}&id=${file}` })).statusCode;
    expect(await open()).toBe(200);
    await save({ html: '<p>without it</p>' });
    expect(await open()).toBe(404);
  });

  it('keeps the versions when the article moves, and deletes them with it', async () => {
    await save({ html: '<p>two</p>' });
    await call('POST', `/api/records/article/${id}/move`, { companyId: null });
    expect((await versions()).length).toBe(1);
    await call('DELETE', `/api/articles/${id}`);
    expect(await all(t.db, 'SELECT id FROM article_versions')).toEqual([]);
  });
});
