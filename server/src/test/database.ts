/* Databases for tests. Each test gets one of its own, copied from a template that is made once: with the sample data, with what every
   installation starts with, or with empty tables. Needs a Postgres to make them in: $ATLAS_TEST_DATABASE_URL, a superuser. */
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { MIGRATIONS_DIR, openDb } from '../db.js';
import { seedDatabase } from '../seed/seed-database.js';

export type Start = 'sample' | 'base' | 'tables' | 'nothing';
const SERVER = process.env.ATLAS_TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/postgres';
/** Sorted by code point, as the texts Atlas compares are. */
const FRESH = "ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8' TEMPLATE template0";

if (!process.env.ATLAS_DATA_DIR) { const dir = (process.env.ATLAS_DATA_DIR = mkdtempSync(join(tmpdir(), 'atlas-data-'))); process.on('exit', () => rmSync(dir, { recursive: true, force: true })); }

const urlOf = (name: string) => { const u = new URL(SERVER); u.pathname = `/${name}`; return u.href; };
async function asServer<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: SERVER });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

let version = '';
/** Changes with the tables and the sample data, so that an old template is never used. */
function current(): string {
  if (version) return version;
  const sum = createHash('sha256'), seed = join(dirname(fileURLToPath(import.meta.url)), '..', 'seed');
  for (const dir of [MIGRATIONS_DIR, seed]) for (const f of readdirSync(dir).sort()) sum.update(f).update(readFileSync(join(dir, f)));
  return (version = sum.digest('hex').slice(0, 12));
}

const ready = new Map<Start, Promise<string>>();
const template = (start: Start) => ready.get(start) ?? ready.set(start, asServer(async (c) => {
  const name = `atlas_${start}_${current()}`;
  await c.query('SELECT pg_advisory_lock(77)'); // test files run side by side
  if ((await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount) return name;
  const draft = `${name}_draft`;
  await c.query(`DROP DATABASE IF EXISTS ${draft}`);
  await c.query(`CREATE DATABASE ${draft} ${FRESH}`);
  const db = await openDb(urlOf(draft), 2);
  try { if (start !== 'tables') await seedDatabase(db, start === 'sample'); } finally { await db.close(); }
  await c.query(`ALTER DATABASE ${draft} RENAME TO ${name}`);
  return name;
})).get(start)!;

export interface TestDb { url: string; drop: () => Promise<void> }
export async function testDb(start: Start = 'sample'): Promise<TestDb> {
  const name = `t_${randomBytes(8).toString('hex')}`, from = start === 'nothing' ? null : await template(start);
  await asServer((c) => c.query(from ? `CREATE DATABASE ${name} TEMPLATE ${from} STRATEGY FILE_COPY` : `CREATE DATABASE ${name} ${FRESH}`));
  return { url: urlOf(name), drop: () => asServer(async (c) => { await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); }) };
}
