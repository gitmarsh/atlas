/* The database and the migration runner. Migrations are plain SQL files in src/migrations, run in name order, once each. */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Database, type SqlValue } from './database.js';

export type { Row, SqlValue, Statement } from './database.js';
export type DB = Database;
export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

export function databaseUrl(): string {
  const url = process.env.ATLAS_DATABASE_URL;
  if (!url) throw new Error('ATLAS_DATABASE_URL is not set. It says where the Postgres database is, like postgres://atlas@127.0.0.1:5432/atlas');
  return url;
}

/** `max`: how many connections at most. */
export async function openDb(url = databaseUrl(), max?: number): Promise<DB> {
  const db = new Database(url, max);
  try { await migrate(db); } catch (e) { await db.close(); throw e; }
  return db;
}

/** Runs every migration not yet recorded in `_migrations`. Safe to call repeatedly, and by two servers at once. `only`: no others than these. */
export async function migrate(db: DB, only?: ReadonlySet<string>): Promise<void> {
  await tx(db, async () => {
    await db.exec('CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at text NOT NULL)');
    const done = new Set((await all<{ name: string }>(db, 'SELECT name FROM _migrations')).map((r) => r.name));
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    // A migration keeps its number for good, not its name: one that was renamed since it ran is not run again.
    for (const old of [...done].filter((n) => !files.includes(n))) {
      const now = files.find((f) => f.slice(0, 4) === old.slice(0, 4) && !done.has(f));
      if (now) { await run(db, 'UPDATE _migrations SET name = ? WHERE name = ?', now, old); done.add(now); }
    }
    for (const file of files) {
      if (done.has(file) || (only && !only.has(file))) continue;
      await db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
      await run(db, 'INSERT INTO _migrations (name, applied_at) VALUES (?, ?)', file, nowIso());
    }
  });
}

/** Whether a change was refused because it clashes with a record that is there, or names one that is not. */
export const isConstraint = (e: unknown): boolean => /^23/.test(String((e as { code?: unknown } | null)?.code ?? ''));

/** Runs `fn` inside a transaction; rolls back when it throws. Transactions run one after another, so what `fn` reads
 *  stays true until it is done. Not to be nested, and nothing in it may wait for another service.
 *  A statement that fails ends the whole transaction, also when the error is caught: use `attempt` for one that may. */
export function tx<T>(db: DB, fn: () => T | Promise<T>): Promise<T> {
  return db.tx(fn);
}
/** A step of a transaction that may fail without taking the rest with it. It throws like any other. */
export function attempt<T>(db: DB, fn: () => T | Promise<T>): Promise<T> {
  return db.attempt(fn);
}

/** Runs `sql` with `args`, returning every row. */
export async function all<T = Record<string, unknown>>(db: DB, sql: string, ...args: SqlValue[]): Promise<T[]> {
  return (await db.prepare(sql).all(...args)) as T[];
}

/** Runs `sql` with `args`, returning the first row or null. */
export async function one<T = Record<string, unknown>>(db: DB, sql: string, ...args: SqlValue[]): Promise<T | null> {
  return ((await db.prepare(sql).get(...args)) as T | undefined) ?? null;
}

/** Runs `sql` with `args`, returning the number of changed rows. */
export async function run(db: DB, sql: string, ...args: SqlValue[]): Promise<number> {
  return (await db.prepare(sql).run(...args)).changes;
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** Short random id with a prefix, e.g. `ast_k3j2h9xq`. */
export function newId(prefix: string): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
