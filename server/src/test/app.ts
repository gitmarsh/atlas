/* Test helpers: an in-memory app, seeded, with a ready-made session. */
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { createSession, SESSION_COOKIE } from '../auth.js';
import { newId, nowIso } from '../db.js';
import type { DB } from '../db.js';
import { testDb } from './database.js';
import { type MaybePromise } from '../lib/seq.js';

export interface TestApp {
  app: FastifyInstance;
  db: DB;
  /** Raw session token for the admin user. */
  token: string;
  /** Sends a request as the admin. */
  asAdmin: (opts: InjectOptions) => Promise<InjectResponse>;
  /** Sends a request as the user whose session token is `token`. */
  as: (token: string, opts: InjectOptions) => Promise<InjectResponse>;
  /** Sends a request with no credentials. */
  anon: (opts: InjectOptions) => Promise<InjectResponse>;
  /** Creates another user and returns their session token. */
  addUser: (email: string, role?: string) => MaybePromise<string>;
  close: () => Promise<void>;
}

type InjectResponse = LightMyRequestResponse;

export async function makeTestApp(seed = true): Promise<TestApp> {
  const own = await testDb(seed ? 'sample' : 'tables'), app = await buildApp({ database: own.url, seed, serveStatic: false });
  const db = app.ctx.db;
  const admin = await db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string };
  const token = await createSession(db, admin.id);
  const cookie = (tok: string) => ({ [SESSION_COOKIE]: tok });
  return {
    app,
    db,
    token,
    asAdmin: (opts) => app.inject({ ...opts, cookies: cookie(token) } as InjectOptions),
    as: (tok, opts) => app.inject({ ...opts, cookies: cookie(tok) } as InjectOptions),
    anon: (opts) => app.inject(opts),
    addUser: async (email, role = 'user') => {
      const id = newId('usr');
      const now = nowIso();
      await db.prepare('INSERT INTO users (id, email, name, role, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, email, email.split('@')[0] ?? email, role, '!', now, now);
      return await createSession(db, id);
    },
    close: async () => { await app.close(); await own.drop(); },
  };
}
