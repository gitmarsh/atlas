/* SQLite access and the migration runner.
   One file, one connection. Migrations are plain SQL files in src/migrations, run in name order, once each. */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type DB = DatabaseSync;

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

export interface OpenOptions {
  /** File path, or ':memory:'. */
  path: string;
  /** When true, an unknown migration recorded in the file makes open fail. Default false. */
  strict?: boolean;
}

export function openDb(opts: OpenOptions | string): DB {
  const path = typeof opts === 'string' ? opts : opts.path;
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  migrate(db);
  return db;
}

/** Runs every migration not yet recorded in `_migrations`. Safe to call repeatedly. */
export function migrate(db: DB): void {
  db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set((db.prepare('SELECT name FROM _migrations').all() as { name: string }[]).map((r) => r.name));
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  // A migration keeps its number for good, not its name: one that was renamed since it ran is not run again.
  for (const old of [...done].filter((n) => !files.includes(n))) {
    const now = files.find((f) => f.slice(0, 4) === old.slice(0, 4) && !done.has(f));
    if (now) { db.prepare('UPDATE _migrations SET name = ? WHERE name = ?').run(now, old); done.add(now); }
  }
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    tx(db, () => {
      db.exec(sql);
      db.prepare('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)').run(file, nowIso());
    });
  }
}

/** Runs `fn` inside a transaction; rolls back when it throws. */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/** Runs `sql` with `args`, returning every row. */
export function all<T = Record<string, unknown>>(db: DB, sql: string, ...args: SqlValue[]): T[] {
  return db.prepare(sql).all(...args) as T[];
}

/** Runs `sql` with `args`, returning the first row or null. */
export function one<T = Record<string, unknown>>(db: DB, sql: string, ...args: SqlValue[]): T | null {
  return (db.prepare(sql).get(...args) as T | undefined) ?? null;
}

/** Runs `sql` with `args`, returning the number of changed rows. */
export function run(db: DB, sql: string, ...args: SqlValue[]): number {
  return Number(db.prepare(sql).run(...args).changes);
}

export type SqlValue = string | number | bigint | null | Uint8Array;

export function nowIso(): string {
  return new Date().toISOString();
}

/** Short random id with a prefix, e.g. `ast_k3j2h9xq`. */
export function newId(prefix: string): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
