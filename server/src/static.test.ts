import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { testDb } from './test/database.js';

/* The page is public; nothing else in the repository is, least of all server/data/atlas.db. */
describe('static files', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp({ database: (await testDb('tables')).url, seed: false, noRoutes: true }); });
  afterAll(async () => { await app.close(); });
  const status = async (url: string) => (await app.inject({ url })).statusCode;

  it('serves the page and its assets', async () => {
    for (const url of ['/', '/index.html', '/share.html', '/article.html', '/portal.html', '/assets/share.js', '/assets/api.js', '/assets/app.css']) expect([url, await status(url)]).toEqual([url, 200]);
  });
  it('loads every script there is', () => {
    const root = new URL('../../', import.meta.url), pages = ['index', 'share', 'article', 'portal'].map((n) => readFileSync(new URL(`${n}.html`, root), 'utf8')).join('');
    const scripts = readdirSync(new URL('assets', root)).filter((f) => f.endsWith('.js'));
    expect(scripts.filter((f) => !pages.includes(`src="assets/${f}"`))).toEqual(['data-more.js', 'data.js']); // sample data, only without a server
  });
  it('sends the scripts of the app as one file, in their order, under an address that changes with them', async () => {
    const page = await app.inject({ url: '/' }), source = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const srcs = [...page.body.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]!), own = [...source.matchAll(/<script src="assets\/([^"]+)"/g)].map((m) => m[1]!).filter((f) => f !== 'theme.js');
    expect(srcs.map((s) => s.split('?')[0])).toEqual(['assets/theme.js', 'assets/atlas.js']);
    const all = await app.inject({ url: `/${srcs[1]}` });
    expect(all.body).toBe(own.map((f) => readFileSync(new URL(`../../assets/${f}`, import.meta.url), 'utf8')).join('\n;\n'));
    expect(() => new Function(all.body)).not.toThrow();
    expect(all.headers['cache-control']).toContain('immutable');
    expect((await app.inject({ url: '/assets/atlas.js?v=000000000000' })).headers['cache-control']).toBe('no-cache');
  });
  it('lets a browser keep what cannot change, and ask about the rest', async () => {
    const cache = async (url: string) => String((await app.inject({ url })).headers['cache-control']);
    for (const url of ['/', '/article.html', '/portal.html', '/assets/app.css']) expect([url, await cache(url)]).toEqual([url, 'no-cache']);
    expect(await cache('/share.html')).toBe('no-store');
    expect(await cache('/assets/brand/favicon.svg')).toContain('max-age=86400');
    for (const page of ['/', '/share.html', '/article.html', '/portal.html']) for (const [, url] of (await app.inject({ url: page })).body.matchAll(/(?:src|href)="(assets\/[^"]+\.(?:js|css)[^"]*)"/g)) expect([url, await cache(`/${url}`)]).toEqual([url, 'public, max-age=31536000, immutable']);
    expect(String((await app.inject({ url: '/assets/none.js' })).headers['cache-control'])).not.toContain('immutable');
  });
  it('has a file for every colour icon, and none too many', () => {
    const dir = new URL('../../assets/', import.meta.url), code = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
    const list = (re: RegExp) => re.exec(code)![1]!, renamed = Object.fromEntries([...list(/RENAMED = \{([^}]+)\}/).matchAll(/'([\w-]+)': '([\w-]+)'/g)].map((m) => [m[1], m[2]]));
    const layouts = list(/colorIcons = '([^']+)'/).split(' '), dark = [...list(/IN_DARK = \{([^}]+)\}/).matchAll(/([\w-]+)'?: 1/g)].map((m) => `${m[1]}-dark`);
    const used = new Set([...layouts.map((n) => renamed[n] ?? n), ...[...code.matchAll(/'c:([\w-]+)'/g)].map((m) => m[1]!), ...dark]);
    expect([...used].toSorted()).toEqual(readdirSync(new URL('brand/icons', dir)).map((f) => f.replace('.svg', '')).toSorted());
    expect(layouts.filter((n) => code.includes(`\n    ${n}: '<`))).toEqual([]); // no line icon of the same name
  });
  it('uses colour icons for every row of the client menu, like the kinds of asset below them', () => {
    const views = readFileSync(new URL('../../assets/app-views.js', import.meta.url), 'utf8');
    const menu = /function clientSidebar[\s\S]*?var core = \[([\s\S]*?)\n    \]/.exec(views)![1]!;
    const icons = [...menu.matchAll(/key: '(\w+)', name: '[^']+', icon: '([^']+)'/g)];
    expect(icons).toHaveLength(11);
    expect(icons.filter((m) => !m[2]!.startsWith('c:')).map((m) => m[1])).toEqual([]);
  });

  it('has an effect for every part of the page that says how it stands', () => {
    const dir = new URL('../../assets/', import.meta.url), code = readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'app-motion.js').map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
    const all = code + readFileSync(new URL('app-motion.js', dir), 'utf8'), kinds = [...new Set([...code.matchAll(/data-live="(\w+) /g)].map((m) => m[1]!))];
    expect(kinds.toSorted()).toEqual(['gauge', 'gear', 'rack', 'step']);
    expect(kinds.filter((k) => !new RegExp(`live\\.${k} = function`).test(all))).toEqual([]);
  });

  it('titles a record with what it is, not with its name; only clients and articles keep theirs', () => {
    const dir = new URL('../../assets/', import.meta.url), code = readdirSync(dir).filter((f) => /^app-.*\.js$/.test(f)).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
    const pages = Object.fromEntries(code.split(/\n  (?=V\.\w+ = function|A\.rackPage = function)/).map((p) => [/^[VA]\.(\w+) =/.exec(p)?.[1], p]));
    for (const page of ['asset', 'password', 'process', 'network', 'website', 'rackPage', 'script', 'ai']) expect([page, /recordTitle\([^)]*/.test(pages[page]!), /<h1>' \+ esc\(\w\.name\)/.test(pages[page]!)]).toEqual([page, true, false]);
    expect(code.match(/<h1>' \+ esc\(\w\.name\)/g)).toHaveLength(3); // the client's page, the client on paper, and the article
  });
  it('has every picture and font its styles ask for', () => {
    const dir = new URL('../../assets/', import.meta.url);
    for (const f of ['app.css', 'login.css', 'share.css']) for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/url\("(brand\/[^"]+)"\)/g)) expect([m[1], existsSync(new URL(m[1]!, dir))]).toEqual([m[1], true]);
  });
  it('has a sky for every hour: the picture, its small one and what is behind the ball, each with a colour and the right ink', () => {
    const dir = new URL('../../assets/', import.meta.url), box: any = {}, read = (f: string) => readFileSync(new URL(f, dir), 'utf8');
    new Function('globalThis', read('atlas-sky.js'))(box);
    const times = box.AtlasSky.schedule(7 * 60, 19 * 60), at = (h: number) => box.AtlasSky.stateAt(h * 60, times, 25), css = read('login.css');
    expect(times.map((t: [string, number]) => t[0])).toEqual(['predawn', 'dawn', 'morning', 'midday', 'golden', 'sunset', 'evening', 'night']);
    for (const [name] of times) for (const f of [`${name}.webp`, `${name}-small.webp`, `${name}-behind.webp`]) expect([f, existsSync(new URL(`brand/img/sky/${f}`, dir))]).toEqual([f, true]);
    for (const [name] of times) if (!['midday', 'night'].includes(name)) expect(css).toContain(`[data-sky-phase="${name}"] .auth { --tone: #`); // those two are the plain light and dark
    for (const f of ['logo-light.svg', 'logo-dark.svg', 'logo-light-orbit.svg', 'logo-dark-orbit.svg']) expect(existsSync(new URL(`brand/img/sky/${f}`, dir))).toBe(true);
    expect([0, 6.6, 7.5, 9, 13, 18, 19.4, 20, 23].map((h) => at(h).theme)).toEqual(['dark', 'dark', 'light', 'light', 'light', 'light', 'dark', 'dark', 'dark']);
    // Only these two fades go between light and dark: app-sky.js puts the haze behind the form in them.
    const dark = (n: string) => ['predawn', 'sunset', 'evening', 'night'].includes(n), names = times.map((t: [string, number]) => t[0]);
    expect(names.filter((n: string, i: number) => dark(n) !== dark(names[(i + 1) % 8]!))).toEqual(['predawn', 'golden']);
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
