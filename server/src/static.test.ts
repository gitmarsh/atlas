import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';

/* The page is public; nothing else in the repository is, least of all server/data/atlas.db. */
describe('static files', () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildApp({ dbPath: ':memory:', seed: false, noRoutes: true }); });
  afterAll(async () => { await app.close(); });
  const status = async (url: string) => (await app.inject({ url })).statusCode;

  it('serves the page and its assets', async () => {
    for (const url of ['/', '/index.html', '/share.html', '/assets/share.js', '/assets/api.js', '/assets/app.css']) expect([url, await status(url)]).toEqual([url, 200]);
  });
  it('serves nothing else', async () => {
    for (const url of ['/server/package.json', '/server/src/app.ts', '/README.md', '/docs/BACKEND.md', '/assets/../server/package.json', '/assets/%2e%2e/server/package.json', '/assets/']) expect([url, [403, 404].includes(await status(url))]).toEqual([url, true]);
  });
});
