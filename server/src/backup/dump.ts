/* The whole database as text, and back. One JSON value per line: what it is, then each table with its rows, then the counts. Needs no
   program besides Atlas, and says at the end whether it is complete.
   What the database holds encrypted stays encrypted, so ATLAS_SECRET is needed to use it. */
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { all, migrate, one, run, tx, MIGRATIONS_DIR, type DB, type SqlValue } from '../db.js';
import { readdirSync } from 'node:fs';

type Cell = string | number | null | { b: string };
type Line = { atlas: 1; made: string; migrations: string[] } | { table: string; columns: string[] } | Cell[] | { end: Record<string, number> };
export interface Table { name: string; columns: string[]; rows: AsyncIterable<SqlValue[]> | Iterable<SqlValue[]> }

const AT_ONCE = 500;
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const pack = (v: unknown): Cell => (v instanceof Uint8Array ? { b: Buffer.from(v).toString('base64') } : (v as Cell));
const unpack = (c: Cell): SqlValue => (c !== null && typeof c === 'object' ? Buffer.from(c.b, 'base64') : c);

/** Every table with its columns, as the database has them now. */
export async function tablesOf(db: DB): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const c of await all<{ t: string; c: string }>(db, `SELECT c.table_name AS t, c.column_name AS c FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
    WHERE c.table_schema = current_schema() AND x.table_type = 'BASE TABLE' ORDER BY c.table_name, c.ordinal_position`)) out.set(c.t, [...(out.get(c.t) ?? []), c.c]);
  return out;
}

/** Writes everything as it is at one moment. `also` reads from that same moment. Returns the number of rows per table. */
export async function writeDump<T>(db: DB, out: Writable, also: () => Promise<T>): Promise<{ counts: Record<string, number>; also: T }> {
  const say = async (line: Line) => { if (!out.write(JSON.stringify(line) + '\n')) await once(out, 'drain'); };
  return await db.snapshot(async () => {
    const counts: Record<string, number> = {}, extra = await also();
    await say({ atlas: 1, made: new Date().toISOString(), migrations: (await all<{ name: string }>(db, 'SELECT name FROM _migrations ORDER BY name')).map((m) => m.name) });
    for (const [table, columns] of await tablesOf(db)) {
      if (table === '_migrations') continue;
      await say({ table, columns });
      counts[table] = 0;
      await db.exec(`DECLARE rows NO SCROLL CURSOR FOR SELECT ${columns.map(quote).join(', ')} FROM ${quote(table)}`);
      for (;;) {
        const rows = await all(db, `FETCH ${AT_ONCE} FROM rows`);
        for (const r of rows) await say(columns.map((c) => pack(r[c])));
        counts[table] += rows.length;
        if (rows.length < AT_ONCE) break;
      }
      await db.exec('CLOSE rows');
    }
    await say({ end: counts });
    return { counts, also: extra };
  });
}

/** Replaces what is in the tables. Inside a transaction, so that it holds all the way or not at all. Returns the number of rows. */
export async function fill(db: DB, tables: AsyncIterable<Table>): Promise<Record<string, number>> {
  const known = await tablesOf(db), counts: Record<string, number> = {};
  known.delete('_migrations');
  // Rows come in any order, also children before their parents. The links between tables are checked at the end, all of them.
  const links = await all<{ t: string; name: string; def: string }>(db, "SELECT conrelid::regclass::text AS t, conname AS name, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE contype = 'f' AND connamespace = current_schema()::regnamespace");
  for (const l of links) await db.exec(`ALTER TABLE ${l.t} DROP CONSTRAINT ${quote(l.name)}`);
  await db.exec(`TRUNCATE ${[...known.keys()].map(quote).join(', ')}`);
  for await (const t of tables) {
    const missing = t.columns.filter((c) => !known.get(t.name)?.includes(c));
    if (missing.length) throw new Error(`This database has no ${known.has(t.name) ? `column ${missing.join(', ')} in the table` : 'table'} ${t.name}`);
    const into = `INSERT INTO ${quote(t.name)} (${t.columns.map(quote).join(', ')}) VALUES `, marks = `(${t.columns.map(() => '?').join(', ')})`;
    let batch: SqlValue[][] = [];
    const store = async () => {
      if (batch.length) await run(db, into + batch.map(() => marks).join(', '), ...batch.flat()).catch((e: Error) => { throw new Error(`The table ${t.name}: ${e.message}`); });
      counts[t.name] = (counts[t.name] ?? 0) + batch.length; batch = [];
    };
    for await (const row of t.rows) { batch.push(row); if (batch.length === AT_ONCE) await store(); }
    await store();
  }
  for (const l of links) await db.exec(`ALTER TABLE ${l.t} ADD CONSTRAINT ${quote(l.name)} ${l.def}`);
  // Numbers the database gives out itself go on after the highest one.
  for (const c of await all<{ t: string; c: string }>(db, "SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = current_schema() AND is_identity = 'YES'"))
    await db.exec(`SELECT setval(pg_get_serial_sequence('${quote(c.t)}', '${c.c}'), COALESCE(MAX(${quote(c.c)}), 0) + 1, false) FROM ${quote(c.t)}`);
  return counts;
}

/** Whether somebody uses this database already. */
export const inUse = async (db: DB) => await one(db, "SELECT 1 AS x WHERE to_regclass('users') IS NOT NULL") !== null && await one(db, 'SELECT 1 AS x FROM users UNION ALL SELECT 1 FROM companies LIMIT 1') !== null;

/** Brings a dump back into a database without tables, then brings that up to date. */
export async function readDump(db: DB, source: Readable): Promise<Record<string, number>> {
  if ((await tablesOf(db)).size) throw new Error('This database is not empty. Make a new one for the backup, and point ATLAS_DATABASE_URL to it');
  const lines = createInterface({ input: source, crlfDelay: Infinity })[Symbol.asyncIterator]();
  const next = async (): Promise<Line | null> => { const l = await lines.next(); if (l.done) return null; try { return JSON.parse(l.value) as Line; } catch { throw new Error('This backup is damaged or cut off'); } };
  const first = await next();
  if (!first || !('atlas' in first)) throw new Error('This is not a backup of Atlas');
  const newer = first.migrations.filter((m) => !readdirSync(MIGRATIONS_DIR).includes(m));
  if (newer.length) throw new Error(`This backup was made by a newer Atlas (${newer.join(', ')}). Update Atlas first`);
  await migrate(db, new Set(first.migrations)); // the tables as they were then
  let line = await next(), end: Record<string, number> | null = null;
  async function* tables(): AsyncGenerator<Table> {
    while (line && 'table' in line) {
      const { table, columns } = line;
      async function* rows() { for (line = await next(); Array.isArray(line); line = await next()) yield line.map(unpack); }
      yield { name: table, columns, rows: rows() };
    }
    if (line && 'end' in line) end = line.end;
  }
  const counts = await tx(db, async () => {
    const got = await fill(db, tables());
    if (!end) throw new Error('This backup is cut off: its end is missing');
    const wrong = Object.keys(end).filter((t) => (got[t] ?? 0) !== end![t]);
    if (wrong.length) throw new Error(`This backup is damaged: rows are missing in ${wrong.join(', ')}`);
    return got;
  });
  await migrate(db);
  return counts;
}

/** The same for the same rows, in whatever order they come. */
export class Fingerprint {
  rows = 0;
  private sum = Buffer.alloc(32);
  add(row: unknown[]): void {
    const h = createHash('sha256').update(JSON.stringify(row.map((v) => (typeof v === 'bigint' ? Number(v) : typeof v === 'string' ? v.replaceAll('\0', '') : pack(v))))).digest();
    let carry = 0;
    for (let i = 31; i >= 0; i--) { carry += this.sum[i]! + h[i]!; this.sum[i] = carry & 255; carry >>= 8; }
    this.rows++;
  }
  get value(): string { return `${this.rows}:${this.sum.toString('hex')}`; }
}
export async function fingerprint(db: DB, table: string, columns: string[]): Promise<Fingerprint> {
  const f = new Fingerprint();
  await db.snapshot(async () => {
    await db.exec(`DECLARE rows NO SCROLL CURSOR FOR SELECT ${columns.map(quote).join(', ')} FROM ${quote(table)}`);
    for (let n = AT_ONCE; n === AT_ONCE;) { const rows = await all(db, `FETCH ${AT_ONCE} FROM rows`); n = rows.length; for (const r of rows) f.add(columns.map((c) => r[c])); }
  });
  return f;
}
