import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';

/* The page is public; nothing else in the repository is, least of all server/data/atlas.db. */
describe('static files', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp({ dbPath: ':memory:', seed: false, noRoutes: true }); });
  afterAll(async () => { await app.close(); });
  const status = async (url: string) => (await app.inject({ url })).statusCode;

  it('serves the page and its assets', async () => {
    for (const url of ['/', '/index.html', '/share.html', '/article.html', '/portal.html', '/assets/share.js', '/assets/api.js', '/assets/app.css']) expect([url, await status(url)]).toEqual([url, 200]);
  });
  it('loads every script there is', async () => {
    const pages = (await app.inject({ url: '/' })).body + (await app.inject({ url: '/share.html' })).body + (await app.inject({ url: '/article.html' })).body + (await app.inject({ url: '/portal.html' })).body;
    const scripts = readdirSync(new URL('../../assets', import.meta.url)).filter((f) => f.endsWith('.js'));
    expect(scripts.filter((f) => !pages.includes(`src="assets/${f}"`))).toEqual(['data-more.js', 'data.js']); // sample data, only without a server
  });
  it('has a file for every colour icon', async () => {
    const core = (await app.inject({ url: '/assets/app-core.js' })).body;
    const names = /colorIcons = '([^']+)'/.exec(core)![1]!.split(' ');
    const files = readdirSync(new URL('../../assets/brand/icons', import.meta.url)).map((f) => f.replace('.svg', ''));
    expect(names.toSorted()).toEqual(files.toSorted());
    expect(names.filter((n) => core.includes(`\n    ${n}: '`))).toEqual([]);
  });
  it('uses colour icons for every row of the client menu, like the kinds of asset below them', () => {
    const views = readFileSync(new URL('../../assets/app-views.js', import.meta.url), 'utf8');
    const menu = /function clientSidebar[\s\S]*?var core = \[([\s\S]*?)\n    \]/.exec(views)![1]!;
    const icons = [...menu.matchAll(/key: '(\w+)', name: '[^']+', icon: '([^']+)'/g)];
    expect(icons).toHaveLength(11);
    expect(icons.filter((m) => !m[2]!.startsWith('glo:')).map((m) => m[1])).toEqual([]);
  });

  it('has a file for every icon of Admin, Global and the AI library, and none too many', async () => {
    const dir = new URL('../../assets/', import.meta.url), code = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
    for (const [prefix, folder] of [['adm', 'admin'], ['glo', 'global'], ['ai', 'ai']]) {
      const used = new Set([...code.matchAll(new RegExp(`'${prefix}:([\\w-]+)'`, 'g'))].map((m) => m[1]!));
      expect([...used].toSorted()).toEqual(readdirSync(new URL(`brand/${folder}`, dir)).map((f) => f.replace('.svg', '')).toSorted());
    }
  });
  it('serves nothing else', async () => {
    for (const url of ['/server/package.json', '/server/src/app.ts', '/README.md', '/docs/BACKEND.md', '/assets/../server/package.json', '/assets/%2e%2e/server/package.json', '/assets/']) expect([url, [403, 404].includes(await status(url))]).toEqual([url, true]);
  });

  it('sends cookies with every request, so the pages also work behind a sign-in gateway', () => {
    const dir = new URL('../../assets/', import.meta.url);
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.js'))) expect(readFileSync(new URL(f, dir), 'utf8'), f).not.toMatch(/credentials:\s*'omit'/);
  });

  it('gives every button name to one part of the page, so none takes the clicks of another', () => {
    // app-main.js and app-more.js hold the defaults that other files replace on purpose.
    const dir = new URL('../../assets/', import.meta.url), owners = new Map<string, string[]>();
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.js') && n !== 'app-main.js' && n !== 'app-more.js')) {
      const names = new Set([...readFileSync(new URL(f, dir), 'utf8').matchAll(/case '([a-z][a-z0-9]*-[a-z0-9-]+)'/g)].map((m) => m[1]!));
      for (const n of names) owners.set(n, [...(owners.get(n) ?? []), f]);
    }
    expect([...owners].filter(([, files]) => files.length > 1)).toEqual([]);
  });
});
