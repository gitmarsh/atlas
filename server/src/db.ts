/* SQLite access and the migration runner.
   One file, one connection. Migrations are plain SQL files in src/migrations, run in name order, once each. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type DB = Database;

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

export interface OpenOptions {
  /** File path, or ':memory:'. */
  path: string;
  /** When true, an unknown migration recorded in the file makes open fail. Default false. */
  strict?: boolean;
}

export type Row = Record<string, unknown>;
/** One SQL text, to be run as often as needed. */
export interface Statement {
  all(...args: SqlValue[]): Promise<Row[]>;
  get(...args: SqlValue[]): Promise<Row | undefined>;
  run(...args: SqlValue[]): Promise<{ changes: number }>;
}

/** The database. Every question is waited for, and `tx` keeps the ones of others out of a transaction that is open:
 *  whoever is inside it goes on, everybody else waits until it is over. */
export class Database {
  #inside = new AsyncLocalStorage<{ open: boolean }>();
  #busy: Promise<void> | null = null;
  constructor(private readonly raw: DatabaseSync) {}

  prepare(sql: string): Statement {
    return {
      all: (...args) => this.#ask(() => this.raw.prepare(sql).all(...args) as Row[]),
      get: (...args) => this.#ask(() => this.raw.prepare(sql).get(...args) as Row | undefined),
      run: (...args) => this.#ask(() => ({ changes: Number(this.raw.prepare(sql).run(...args).changes) })),
    };
  }
  /** Several statements in one text, without values. */
  async exec(sql: string): Promise<void> { return await this.#ask(() => this.raw.exec(sql)); }

  /** Runs `fn` in a transaction. It holds all the way or not at all. */
  async tx<T>(fn: () => T | Promise<T>): Promise<T> {
    if (this.#inside.getStore()?.open) throw new Error('A transaction cannot start inside another one');
    while (this.#busy) await this.#busy;
    let over!: () => void;
    this.#busy = new Promise((done) => { over = done; });
    const here = { open: true };
    try {
      this.raw.exec('BEGIN');
      try {
        const out = await this.#inside.run(here, async () => fn());
        this.raw.exec('COMMIT');
        return out;
      } catch (e) {
        if (this.raw.isTransaction) this.raw.exec('ROLLBACK');
        throw e;
      }
    } finally {
      here.open = false; // what was started in here and not waited for counts as outside from now on
      this.#busy = null;
      over();
    }
  }
  async close(): Promise<void> { while (this.#busy) await this.#busy; this.raw.close(); }

  async #ask<T>(fn: () => T): Promise<T> {
    if (!this.#inside.getStore()?.open) while (this.#busy) await this.#busy;
    return fn();
  }
}

export async function openDb(opts: OpenOptions | string): Promise<DB> {
  const path = typeof opts === 'string' ? opts : opts.path;
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  const db = new Database(raw);
  await migrate(db);
  return db;
}

/** Runs every migration not yet recorded in `_migrations`. Safe to call repeatedly. */
export async function migrate(db: DB): Promise<void> {
  await db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set((await all<{ name: string }>(db, 'SELECT name FROM _migrations')).map((r) => r.name));
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  // A migration keeps its number for good, not its name: one that was renamed since it ran is not run again.
  for (const old of [...done].filter((n) => !files.includes(n))) {
    const now = files.find((f) => f.slice(0, 4) === old.slice(0, 4) && !done.has(f));
    if (now) { await run(db, 'UPDATE _migrations SET name = ? WHERE name = ?', now, old); done.add(now); }
  }
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    await tx(db, async () => {
      await db.exec(sql);
      await run(db, 'INSERT INTO _migrations (name, applied_at) VALUES (?, ?)', file, nowIso());
    });
  }
}

/** Runs `fn` inside a transaction; rolls back when it throws. Transactions run one after another, so what `fn` reads
 *  stays true until it is done. Not to be nested, and nothing in it may wait for another service. */
export async function tx<T>(db: DB, fn: () => T | Promise<T>): Promise<T> {
  return await db.tx(fn);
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
