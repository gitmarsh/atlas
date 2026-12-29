/* buildApp(): one Fastify instance over one SQLite file.
   Routes are auto-discovered: every src/routes/*.routes.ts exports `default (app, ctx)`, registered
   in file-name order. Each slice owns its own files; nobody edits this file to add a route. */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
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

/** Changes whenever the page or one of its scripts and styles does, so an open tab can tell that it is out of date. */
let version = '';
function pageVersion(web: string): string {
  if (version) return version;
  const sum = createHash('sha256').update(readFileSync(join(web, 'index.html')));
  for (const f of readdirSync(join(web, 'assets')).filter((n) => /\.(js|css)$/.test(n)).sort()) sum.update(f).update(readFileSync(join(web, 'assets', f)));
  return (version = sum.digest('hex').slice(0, 12));
}

export async function buildApp(opts: BuildOptions = {}): Promise<FastifyInstance> {
  const dbPath = opts.dbPath ?? process.env.ATLAS_DB_PATH ?? './data/atlas.db';
  const db = openDb(dbPath);
  const ctx: RequestContext = { db, routes: [], publicPaths: new Set(['/api/health', '/api/auth/login']), setupCode: null };

  const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024, trustProxy: process.env.ATLAS_TRUST_PROXY || false });
  app.ctx = ctx;
  app.addHook('onRoute', (r) => { for (const method of [r.method].flat()) if (method !== 'HEAD' && r.url.startsWith('/api/')) ctx.routes.push({ method, url: r.url }); });
  await app.register(cookie);
  if (opts.serveStatic !== false) {
    // Only the page and its assets: the repository root also holds the database and the server's source.
    const web = WEB;
    await app.register(fastifyStatic, { root: join(web, 'assets'), prefix: '/assets/', index: false, redirect: false });
    app.get('/', (_req, reply) => reply.sendFile('index.html', web));
    app.get('/index.html', (_req, reply) => reply.sendFile('index.html', web));
    app.get('/article.html', (_req, reply) => reply.header('Referrer-Policy', 'no-referrer').sendFile('article.html', web));
    app.get('/portal.html', (_req, reply) => reply.sendFile('portal.html', web));
    app.get('/share.html', (_req, reply) => reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer').sendFile('share.html', web));
  }

  if (opts.seed !== false) await seedDatabase(db, opts.seed !== 'base');

  /* Scripts only from Atlas itself: an article or note with HTML in it cannot run anything. Pages may embed only the
     frame sources listed in Admin > Security, and nobody may embed Atlas. */
  const PAGES = new Set(['/', '/index.html', '/share.html', '/article.html', '/portal.html']);
  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    if (!reply.hasHeader('Referrer-Policy')) reply.header('Referrer-Policy', 'same-origin');
    // By address, not by content type: a "304 Not Modified" has none, and the browser takes its headers over.
    if (opts.serveStatic !== false && (req.url.startsWith('/api/') || PAGES.has(req.url.split('?')[0]!))) reply.header('X-Atlas-Version', pageVersion(WEB));
    if (!PAGES.has(req.url.split('?')[0]!)) return;
    const frames = (getSettings<{ frames?: string[] }>(db, 'security')?.frames ?? []).filter((f) => /^https:\/\/[^\s;,'"]+$/.test(f));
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
    requireAllowedIp(db, req, path);
    const token =
      req.cookies[SESSION_COOKIE] ??
      (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null);
    if (token) req.user = userForToken(db, token, getSettings<{ idleMinutes?: number }>(db, 'security')?.idleMinutes ?? WEEK_MINUTES);
    if (token && req.user && !path.startsWith('/api/auth/') && !ctx.publicPaths.has(path) && mustSetUp(db, tokenHash(token))) {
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


