/* buildApp(): one Fastify instance over one SQLite file.
   Routes are auto-discovered: every src/routes/*.routes.ts exports `default (app, ctx)`, registered
   in file-name order. Each slice owns its own files; nobody edits this file to add a route. */
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGzip, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { openDb, type DB } from './db.js';
import { ApiError, sendError } from './http.js';
import { SESSION_COOKIE, tokenHash, userForToken, type SessionUser } from './auth.js';
import { mustSetUp } from './identity/two-factor.js';
import { requireScope } from './identity/scope.js';
import { requireAllowedIp } from './identity/ip.js';
import { getSettings } from './identity/shared.js';
import { seedDatabase } from './seed/seed-database.js';

export interface RequestContext {
  db: DB;
  /** Every route there is, for the API description and for tests that must not miss one. */
  routes: { method: string; url: string }[];
  /** Paths served without a session. Add to it from a plugin before `ready`. */
  publicPaths: Set<string>;
  /** While there is no account yet: the code that lets somebody create the first administrator. */
  setupCode: string | null;
  /** Installed by the identity slice before `ready`; the auth hook asks it about `X-API-Key` when no session was found. */
  apiKeyAuth?: (req: FastifyRequest) => Promise<SessionUser | null>;
}

export type RoutePlugin = (app: FastifyInstance, ctx: RequestContext) => void | Promise<void>;

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
  interface FastifyInstance {
    /** Everything a route needs: the database and the public-path set. */
    ctx: RequestContext;
  }
}

export interface BuildOptions {
  /** SQLite path or ':memory:'. Default: $ATLAS_DB_PATH or ./data/atlas.db */
  dbPath?: string;
  /** What an empty database starts with: `true` a sample client and a sample administrator (tests and demos), 'base' only layouts, flags and settings. */
  seed?: boolean | 'base';
  /** Skip auto-discovering route plugins (used by foundation tests). Default false. */
  noRoutes?: boolean;
  /** Serve the prototype (../index.html and ../assets) at `/`. Default true; off in tests. */
  serveStatic?: boolean;
}

const WEEK_MINUTES = 7 * 24 * 60;
const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROUTES_DIR = join(dirname(fileURLToPath(import.meta.url)), 'routes');

/** The pages as they are sent. Each names its scripts and styles with the version in the address, so a browser keeps
 *  them for good and still never runs an old one; the scripts of the app itself travel as a single file. */
interface Site { version: string; pages: Map<string, { html: string; etag: string }>; bundle: string }
let site: Site | null = null, stamp = '', looked = 0;
function readSite(web: string): Site {
  // Read again when a file has changed, which is looked at once a second at most.
  if (site && Date.now() - looked < 1000) return site;
  looked = Date.now();
  const assets = join(web, 'assets'), names = ['index.html', 'share.html', 'article.html', 'portal.html'];
  const files = ['', 'orb/'].flatMap((d) => readdirSync(join(assets, d)).filter((n) => /\.(js|css)$/.test(n)).map((n) => d + n)).sort();
  const now = [...names.map((n) => join(web, n)), ...files.map((f) => join(assets, f))].map((f) => { const { size, mtimeMs } = statSync(f); return `${f} ${size} ${mtimeMs}`; }).join('\n');
  if (site && now === stamp) return site;
  const sources = new Map(names.map((n) => [n, readFileSync(join(web, n), 'utf8')]));
  const sum = createHash('sha256');
  for (const [n, html] of sources) sum.update(n).update(html);
  for (const f of files) sum.update(f).update(readFileSync(join(assets, f)));
  const version = sum.digest('hex').slice(0, 12), script = /[ \t]*<script src="assets\/([^"]+)"><\/script>\n?/g;
  const own = [...sources.get('index.html')!.matchAll(script)].map((m) => m[1]!).filter((f) => f !== 'theme.js');
  const bundle = own.map((f) => readFileSync(join(assets, f), 'utf8')).join('\n;\n');
  const pages = new Map([...sources].map(([n, source]) => {
    const one = n !== 'index.html' ? source : source.replace(script, (tag, f: string) => (f === 'theme.js' ? tag : f === own[0] ? '  <script src="assets/atlas.js"></script>\n' : ''));
    const html = one.replace(/(src|href)="(assets\/[^"?]+\.(?:js|css))"/g, `$1="$2?v=${version}"`);
    return ['/' + n, { html, etag: `"${createHash('sha256').update(html).digest('hex').slice(0, 20)}"` }] as const;
  }));
  stamp = now;
  return (site = { version, pages, bundle });
}

export async function buildApp(opts: BuildOptions = {}): Promise<FastifyInstance> {
  const dbPath = opts.dbPath ?? process.env.ATLAS_DB_PATH ?? './data/atlas.db';
  const db = await openDb(dbPath);
  const ctx: RequestContext = { db, routes: [], publicPaths: new Set(['/api/health', '/api/auth/login']), setupCode: null };

  const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024, trustProxy: process.env.ATLAS_TRUST_PROXY || false });
  app.ctx = ctx;
  app.addHook('onRoute', (r) => { for (const method of [r.method].flat()) if (method !== 'HEAD' && r.url.startsWith('/api/')) ctx.routes.push({ method, url: r.url }); });
  await app.register(cookie);
  if (opts.serveStatic !== false) {
    // Only the page and its assets: the repository root also holds the database and the server's source.
    /* An address that names the current version may be kept for good. Pictures and fonts have none: a day, then the old one
       is shown while the browser looks for a new one. */
    const forGood = 'public, max-age=31536000, immutable';
    const keep = (url: string, file: string) => /\.(js|css)$/.test(file) ? (/[?&]v=([0-9a-f]+)/.exec(url)?.[1] === readSite(WEB).version ? forGood : 'no-cache') : 'public, max-age=86400, stale-while-revalidate=604800';
    await app.register(fastifyStatic, { root: join(WEB, 'assets'), prefix: '/assets/', index: false, redirect: false, cacheControl: false });
    app.addHook('onSend', async (req, reply) => {
      const file = req.url.split('?')[0]!;
      if (file.startsWith('/assets/') && [200, 206, 304].includes(reply.statusCode)) reply.header('Cache-Control', keep(req.url, file));
    });
    app.get('/assets/atlas.js', (_req, reply) => reply.type('text/javascript; charset=utf-8').send(readSite(WEB).bundle));
    const page = (name: string) => (req: FastifyRequest, reply: FastifyReply) => {
      const { html, etag } = readSite(WEB).pages.get(name)!;
      // A private link must leave nothing behind in the browser.
      if (name === '/share.html') return reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer').type('text/html; charset=utf-8').send(html);
      if (name === '/article.html') reply.header('Referrer-Policy', 'no-referrer');
      reply.header('Cache-Control', 'no-cache').header('ETag', etag);
      if (String(req.headers['if-none-match'] ?? '').includes(etag)) return reply.code(304).send();
      return reply.type('text/html; charset=utf-8').send(html);
    };
    app.get('/', page('/index.html'));
    for (const name of ['/index.html', '/article.html', '/portal.html', '/share.html']) app.get(name, page(name));
  }

  if (opts.seed !== false) await seedDatabase(db, opts.seed !== 'base');

  /* Scripts only from Atlas itself: an article or note with HTML in it cannot run anything. Pages may embed only the
     frame sources listed in Admin > Security, and nobody may embed Atlas. */
  const PAGES = new Set(['/', '/index.html', '/share.html', '/article.html', '/portal.html']);
  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    if (!reply.hasHeader('Referrer-Policy')) reply.header('Referrer-Policy', 'same-origin');
    // By address, not by content type: a "304 Not Modified" has none, and the browser takes its headers over.
    if (opts.serveStatic !== false && (req.url.startsWith('/api/') || PAGES.has(req.url.split('?')[0]!))) reply.header('X-Atlas-Version', readSite(WEB).version);
    if (!PAGES.has(req.url.split('?')[0]!)) return;
    const frames = ((await getSettings<{ frames?: string[] }>(db, 'security'))?.frames ?? []).filter((f) => /^https:\/\/[^\s;,'"]+$/.test(f));
    reply.header('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; frame-src ${["'self'", ...frames].join(' ')}`);
  });

  /* Scripts, styles, pages and the workspace travel compressed. Other answers stay as they are: compressing what
     mixes secrets with something a stranger can put in would tell them about the secrets. */
  app.addHook('onSend', async (req, reply, payload) => {
    const path = req.url.split('?')[0]!;
    if (reply.statusCode !== 200 || !payload || reply.hasHeader('content-encoding') || !/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) return payload;
    if (!(path.startsWith('/assets/') || PAGES.has(path) || path === '/api/workspace') || !/javascript|css|html|json|svg/.test(String(reply.getHeader('content-type') ?? ''))) return payload;
    reply.header('Content-Encoding', 'gzip').header('Vary', 'Accept-Encoding').removeHeader('content-length');
    if (typeof payload === 'string' || Buffer.isBuffer(payload)) return promisify(gzip)(payload);
    const packed = createGzip(), source = payload as Readable;
    source.on('error', (e) => packed.destroy(e));
    return source.pipe(packed);
  });

  /* resolve the user for every /api request: cookie, bearer header, or an API-key hook a slice installs */
  app.addHook('onRequest', async (req: FastifyRequest) => {
    req.user = null;
    const path = req.url.split('?')[0] ?? req.url;
    if (!path.startsWith('/api/')) return;
    await requireAllowedIp(db, req, path);
    const token =
      req.cookies[SESSION_COOKIE] ??
      (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null);
    if (token) req.user = await userForToken(db, token, (await getSettings<{ idleMinutes?: number }>(db, 'security'))?.idleMinutes ?? WEEK_MINUTES);
    if (token && req.user && !path.startsWith('/api/auth/') && !ctx.publicPaths.has(path) && await mustSetUp(db, tokenHash(token))) {
      throw new ApiError(403, 'two_factor_required', 'Your administrator requires two-factor sign-in. Sign in again to set it up');
    }
    if (!req.user && ctx.apiKeyAuth) req.user = await ctx.apiKeyAuth(req);
    // An account of the client portal reaches its own pages and nothing else, whatever routes there are.
    if (req.user?.role === 'portal' && !/^\/api\/(portal|auth)(\/|$)/.test(path) && !ctx.publicPaths.has(path)) throw new ApiError(403, 'portal_only', 'This account can only use the client portal');
    if (!req.user && !ctx.publicPaths.has(path)) {
      throw new ApiError(401, 'unauthorized', 'Sign in to continue');
    }
  });

  app.addHook('preHandler', async (req) => requireScope(db, req));

  app.setNotFoundHandler((_req, reply) => {
    sendError(reply, new ApiError(404, 'not_found', 'No such endpoint'));
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ApiError) return sendError(reply, err);
    if (err && typeof err === 'object' && (err as { code?: string }).code === 'FST_ERR_VALIDATION') {
      return sendError(reply, ApiError.badRequest('Malformed request body'));
    }
    const anyErr = err as { code?: string; message?: string; statusCode?: number };
    // Fastify's own refusals: malformed JSON, a body over the limit, a forbidden static path.
    if (anyErr?.statusCode && anyErr.statusCode >= 400 && anyErr.statusCode < 500) {
      return sendError(reply, new ApiError(anyErr.statusCode, 'bad_request', anyErr.message ?? 'Bad request'));
    }
    if (anyErr?.code?.startsWith('SQLITE_CONSTRAINT')) {
      return sendError(reply, ApiError.badRequest('The record conflicts with existing data'));
    }
    if (process.env.ATLAS_DEBUG) console.error(err);
    return sendError(reply, new ApiError(500, 'internal', 'Internal server error'));
  });

  if (!opts.noRoutes) {
    for (const file of readdirSync(ROUTES_DIR).filter((f) => f.endsWith('.routes.ts')).sort()) {
      const mod = (await import(pathToFileURL(join(ROUTES_DIR, file)).href)) as { default?: RoutePlugin };
      if (!mod.default) throw new Error(`${file} must export default (app, ctx) => {}`);
      await app.register(async (scope) => {
        await mod.default!(scope, ctx);
      });
    }
  }

  return app;
}


