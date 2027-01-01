/* The connection to Postgres. SQL is written with `?` for values, and every question is waited for. Helpers and migrations: db.ts. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import pg from 'pg';

export type SqlValue = string | number | bigint | null | Uint8Array;
export type Row = Record<string, unknown>;
/** One SQL text, to be run as often as needed. */
export interface Statement {
  all(...args: SqlValue[]): Promise<Row[]>;
  get(...args: SqlValue[]): Promise<Row | undefined>;
  run(...args: SqlValue[]): Promise<{ changes: number }>;
}

const INT8 = 20, NUMERIC = 1700;
/** Counts and sums arrive as numbers, not as texts. Nothing here comes near 2^53. */
const types = { getTypeParser: ((oid: number, format?: 'text' | 'binary') => (oid === INT8 || oid === NUMERIC ? Number : pg.types.getTypeParser(oid, format as 'text'))) as typeof pg.types.getTypeParser };
/** One transaction at a time, also when two servers share the database. Any number will do, as long as it stays the same. */
const WRITER = 4_127_001;
const DEADLOCK = '40P01';

const numbered = new Map<string, string>();
/** `?` -> `$1`, `$2` and so on, outside quotes and comments. */
export function placeholders(sql: string): string {
  let out = numbered.get(sql);
  if (out === undefined) {
    let n = 0;
    out = sql.replace(/'(?:[^']|'')*'|"[^"]*"|--[^\n]*|\?/g, (m) => (m === '?' ? `$${++n}` : m));
    if (numbered.size > 5000) numbered.clear(); // texts with a list in them are all different
    numbered.set(sql, out);
  }
  return out;
}
const plans = new Map<string, string>();
/** A name for a text that comes again, so that Postgres works out only once how to answer it. Texts with a list of values in them stay without. */
function planOf(text: string): string | undefined {
  if (!/^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/.test(text)) return undefined;
  const name = plans.get(text);
  if (name === undefined && plans.size < 2000 && text.length < 2000) plans.set(text, '');
  else if (name === '') plans.set(text, `q${plans.size}_${createHash('sha1').update(text).digest('hex').slice(0, 16)}`);
  return name || undefined;
}
/** Postgres has no place for a NUL character in a text. Nobody types one, but vendors send them. */
const clean = (v: SqlValue) => (typeof v === 'string' && v.includes('\0') ? v.replaceAll('\0', '') : v);

interface Inside { open: boolean; client: pg.PoolClient }

/** `tx` runs one after another: what is read in one stays true until it is over. Whoever only reads waits for nobody and sees
 *  what was there before. */
export class Database {
  #inside = new AsyncLocalStorage<Inside>();
  #busy: Promise<void> | null = null;
  #pool: pg.Pool;
  constructor(readonly url: string, max = 10) {
    this.#pool = new pg.Pool({ connectionString: url, max, types, application_name: 'atlas' });
    // A connection that was waiting got cut; the next question opens another.
    this.#pool.on('error', (e) => console.error('Database:', e.message));
  }

  prepare(sql: string): Statement {
    const text = placeholders(sql), ask = (args: SqlValue[]) => this.#ask(text, args.map(clean));
    return {
      all: async (...args) => (await ask(args)).rows as Row[],
      get: async (...args) => (await ask(args)).rows[0] as Row | undefined,
      run: async (...args) => ({ changes: (await ask(args)).rowCount ?? 0 }),
    };
  }
  /** Several statements in one text, without values. */
  async exec(sql: string): Promise<void> { await this.#ask(sql); }

  async #ask(text: string, values?: SqlValue[]): Promise<pg.QueryResult> {
    const here = this.#inside.getStore(), q = { text, values, name: values && planOf(text) };
    if (here?.open) return await here.client.query(q);
    // A single change can get in the way of a transaction that touches the same rows in another order. Postgres ends one of them.
    try { return await this.#pool.query(q); } catch (e) { if ((e as { code?: string }).code !== DEADLOCK) throw e; return await this.#pool.query(q); }
  }

  /** Runs `fn` in a transaction. It holds all the way or not at all. */
  async tx<T>(fn: () => T | Promise<T>): Promise<T> {
    if (this.#inside.getStore()?.open) throw new Error('A transaction cannot start inside another one');
    // They wait here and not in Postgres, where each would hold a connection that readers need.
    while (this.#busy) await this.#busy;
    let over!: () => void;
    this.#busy = new Promise((done) => { over = done; });
    try { return await this.#within(`BEGIN; SELECT pg_advisory_xact_lock(${WRITER})`, fn); } finally { this.#busy = null; over(); }
  }
  /** Everything `fn` reads is from one moment, however long it takes. It cannot write, and keeps nobody waiting. */
  async snapshot<T>(fn: () => T | Promise<T>): Promise<T> { return await this.#within('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', fn); }

  async #within<T>(begin: string, fn: () => T | Promise<T>): Promise<T> {
    const client = await this.#pool.connect(), here: Inside = { open: true, client };
    let broken: Error | undefined;
    try {
      await client.query(begin);
      const out = await this.#inside.run(here, async () => fn());
      here.open = false; // what was started in here and not waited for counts as outside from now on
      await client.query('COMMIT');
      return out;
    } catch (e) {
      here.open = false;
      await client.query('ROLLBACK').catch((x: Error) => { broken = x; });
      throw e;
    } finally { client.release(broken); }
  }
  /** Inside a transaction: a step that may fail without taking the rest with it. */
  async attempt<T>(fn: () => T | Promise<T>): Promise<T> {
    const here = this.#inside.getStore();
    if (!here?.open) return await fn();
    await here.client.query('SAVEPOINT attempt');
    try {
      const out = await fn();
      await here.client.query('RELEASE SAVEPOINT attempt');
      return out;
    } catch (e) {
      await here.client.query('ROLLBACK TO SAVEPOINT attempt; RELEASE SAVEPOINT attempt');
      throw e;
    }
  }
  async close(): Promise<void> {
    while (this.#busy) await this.#busy;
    await this.#pool.end();
  }
}
