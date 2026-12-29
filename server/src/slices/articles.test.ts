import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { TestApp } from '../test/app.js';
import { del, get, makeTestApp, post, put } from './test-helpers.js';

describe('knowledge base', () => {
  let t: TestApp;
  beforeAll(async () => { t = await makeTestApp(); });
  afterAll(async () => { await t.close(); });

  it('seeds the exampleco articles and their folders', async () => {
    const r = await get(t, '/api/companies/exampleco/articles');
    expect(r.json().items).toHaveLength(3);
    const plan = r.json().items.find((a: { id: string }) => a.id === 'f60e8fa0aa38');
    expect(plan).toBeTruthy();
    expect(plan.folder).toBe('IT Procedures & Guides');
    expect(plan.archived).toBe(false);
    expect(plan.html).toContain('<h2>1. Identification</h2>');
    const folders = await get(t, '/api/companies/exampleco/article-folders');
    expect(folders.json()).toEqual({ items: [{ name: 'IT Procedures & Guides', count: 3 }] });
    expect((await get(t, '/api/kb')).json().items).toEqual([]);
  });

  it('archives and restores an article', async () => {
    const id = '976975624a10';
    const archived = await post(t, `/api/articles/${id}/archive`, { archived: true });
    expect(archived.json().archived).toBe(true);
    expect((await get(t, '/api/companies/exampleco/articles')).json().items.map((a: { id: string }) => a.id)).not.toContain(id);
    expect((await get(t, '/api/companies/exampleco/articles?archived=true')).json().items.map((a: { id: string }) => a.id)).toEqual([id]);
    expect((await get(t, '/api/companies/exampleco/articles?archived=all')).json().items).toHaveLength(3);
    expect((await get(t, '/api/companies/exampleco/article-folders')).json().items[0].count).toBe(2);
    const restored = await post(t, `/api/articles/${id}/archive`, { archived: false });
    expect(restored.json().archived).toBe(false);
    expect((await get(t, '/api/companies/exampleco/article-folders')).json().items[0].count).toBe(3);
  });

  it('creates company and central articles, updates and deletes them', async () => {
    const c = await post(t, '/api/companies/exampleco/articles', { name: 'VPN Setup', folder: 'Guides', html: '<p>Step 1</p>' });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ company: 'exampleco', folder: 'Guides', html: '<p>Step 1</p>', public: false, archived: false });

    const k = await post(t, '/api/kb', { name: 'Company Holidays', html: '<p>None</p>', public: true });
    expect(k.statusCode).toBe(201);
    expect(k.json()).toMatchObject({ company: null, public: true });
    expect((await get(t, '/api/kb')).json().items.map((a: { id: string }) => a.id)).toEqual([k.json().id]);
    const all = await get(t, '/api/global/articles?archived=all');
    expect(all.json().items.find((a: { id: string }) => a.id === k.json().id)).toMatchObject({ companyName: null });
    expect(all.json().items.find((a: { id: string }) => a.id === c.json().id).companyName).toBe('ExampleCo');

    const u = await put(t, `/api/articles/${c.json().id}`, { name: 'VPN Setup (rev 2)', folder: '' });
    expect(u.json()).toMatchObject({ name: 'VPN Setup (rev 2)', folder: '', html: '<p>Step 1</p>' });
    expect(u.statusCode).toBe(200);
    const listed = (await get(t, '/api/companies/exampleco/articles')).json().items.find((a: { id: string }) => a.id === c.json().id);
    expect(listed.folder).toBe('');

    expect((await del(t, `/api/articles/${k.json().id}`)).statusCode).toBe(200);
    expect((await get(t, `/api/articles/${k.json().id}`)).statusCode).toBe(404);
    expect((await del(t, `/api/articles/${k.json().id}`)).statusCode).toBe(404);
    expect((await get(t, '/api/kb')).json().items).toEqual([]);
  });

  it('404s and 400s', async () => {
    expect((await get(t, '/api/articles/kb_missing')).statusCode).toBe(404);
    expect((await put(t, '/api/articles/kb_missing', { name: 'x' })).statusCode).toBe(404);
    expect((await get(t, '/api/companies/nope/articles')).statusCode).toBe(404);
    const bad = await post(t, '/api/companies/exampleco/articles', { name: '  ' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.name).toBeTruthy();
    const badArchive = await post(t, '/api/articles/f60e8fa0aa38/archive', { archived: 'yes' });
    expect(badArchive.statusCode).toBe(400);
    expect(badArchive.json().error.details.archived).toBeTruthy();
  });
});
