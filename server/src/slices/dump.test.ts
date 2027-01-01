/* Out of the database and back in: backups that are whole or refused, and the move from the old SQLite file. */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough, Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fingerprint, readDump, tablesOf, writeDump } from '../backup/dump.js';
import { Database, placeholders } from '../database.js';
import { all, one, openDb, run, type SqlValue } from '../db.js';
import { copyFromSqlite } from '../from-sqlite/copy.js';
import { testDb, type TestDb } from '../test/database.js';
import { makeTestApp, type TestApp } from './test-helpers.js';

let t: TestApp, own: TestDb, other: Database, dir = '';
beforeEach(async () => { t = await makeTestApp(); own = await testDb('nothing'); other = new Database(own.url, 3); dir = mkdtempSync(join(tmpdir(), 'atlas-dump-')); });
afterEach(async () => { await t.close(); await other.close(); await own.drop(); rmSync(dir, { recursive: true, force: true }); });

/** Every table, whatever the order of its rows. */
async function everything(db: Database): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, columns] of await tablesOf(db)) if (name !== '_migrations') out[name] = (await fingerprint(db, name, columns)).value;
  return out;
}
async function dumped(): Promise<string> {
  const out = new PassThrough(), read = text(out);
  await writeDump(t.db, out, async () => null);
  out.end();
  return await read;
}
/** Things that are easily lost on the way. */
async function awkward(): Promise<void> {
  await run(t.db, "UPDATE companies SET notes = ?", 'Zoë “quoted” \\ back\nnew line\ttab 🚀 {"a":[1]} \'; DROP TABLE users; --');
  await run(t.db, "INSERT INTO branding (key, type, data, updated_at) VALUES ('signin', 'image/png', ?, 'x')", Buffer.from([0, 1, 255, 10, 13]));
  await run(t.db, 'UPDATE users SET totp_last = ?', 59_000_000_000);
  // More than fit in one go.
  await run(t.db, "INSERT INTO rules (id, kind, name, trigger, actions, created_at) VALUES ('r', 'alert', 'r', '{}', '[]', 'x')");
  await t.db.exec("INSERT INTO rule_seen (rule_id, key) SELECT 'r', 'k' || n FROM generate_series(1, 1200) n");
}

describe('a backup', { timeout: 30_000 }, () => {
  it('brings back every row of every table, and the numbers go on', async () => {
    await awkward();
    const before = await everything(t.db), dump = await dumped();
    const counts = await readDump(other, Readable.from([dump]));
    expect(counts.companies).toBe(1);
    expect(await everything(other)).toEqual(before);
    const last = (await one<{ n: number }>(other, 'SELECT MAX(seq) AS n FROM activity_log'))!.n;
    await run(other, "INSERT INTO activity_log (id, actor_name, action, title, created_at) VALUES ('new', 'x', 'x', 'x', 'x')");
    expect((await one<{ n: number }>(other, "SELECT seq AS n FROM activity_log WHERE id = 'new'"))!.n).toBeGreaterThan(last);
    // The links between the tables hold again.
    await expect(run(other, "INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at) VALUES ('z', 'nobody', 'nothing', 'z', 'x', 'x')")).rejects.toThrow(/foreign key/);
    expect(await all(other, "SELECT conname FROM pg_constraint WHERE contype = 'f' ORDER BY 1")).toEqual(await all(t.db, "SELECT conname FROM pg_constraint WHERE contype = 'f' ORDER BY 1"));
  });

  it('is refused as a whole when something of it is missing, or when there is something already', async () => {
    const lines = (await dumped()).trimEnd().split('\n'), read = (l: string[]) => readDump(other, Readable.from([l.join('\n')])), at = lines.findIndex((l) => l.startsWith('{"table":"asset_fields"'));
    await expect(readDump(t.db, Readable.from([lines.join('\n')]))).rejects.toThrow('not empty');
    await expect(read(['hello'])).rejects.toThrow('damaged');
    await expect(read(['{"x":1}'])).rejects.toThrow('not a backup');
    await expect(read([JSON.stringify({ atlas: 1, migrations: ['999_future.sql'] })])).rejects.toThrow('newer Atlas');
    const refused = async (l: string[], why: string) => { const db = await testDb('nothing'), into = new Database(db.url, 2); try { await expect(readDump(into, Readable.from([l.join('\n')]))).rejects.toThrow(why); expect(await one(into, 'SELECT 1 AS x FROM users LIMIT 1')).toBeNull(); } finally { await into.close(); await db.drop(); } };
    await refused(lines.slice(0, -1), 'cut off');
    await refused(lines.filter((_, i) => i !== at + 1), 'rows are missing in asset_fields');
  });

  it('is of one moment, and keeps nobody waiting', async () => {
    const out = new PassThrough(), read = text(out), elsewhere = new Database(t.db.url, 1);
    const done = writeDump(t.db, out, async () => {
      const name = async () => (await one<{ name: string }>(t.db, 'SELECT name FROM companies'))!.name;
      await name(); await elsewhere.prepare("UPDATE companies SET name = 'Changed meanwhile'").run();
      return await name();
    });
    expect((await done).also).toBe('ExampleCo'); out.end(); await elsewhere.close();
    expect(await read).not.toContain('Changed meanwhile');
    expect((await one<{ name: string }>(t.db, 'SELECT name FROM companies'))!.name).toBe('Changed meanwhile');
  });
});

describe('the old file', { timeout: 30_000 }, () => {
  const OLD = new URL('../from-sqlite/migrations/', import.meta.url), files = readdirSync(OLD).sort();
  /** An old file with the sample data, as a server wrote it that did not know the last migrations yet. */
  async function oldFile(without = 2): Promise<string> {
    const path = join(dir, 'atlas.db'), old = new DatabaseSync(path);
    old.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF; PRAGMA foreign_keys = OFF; CREATE TABLE _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    for (const f of files.slice(0, files.length - without)) { old.exec(readFileSync(new URL(f, OLD), 'utf8')); old.prepare('INSERT INTO _migrations VALUES (?, ?)').run(f, 'x'); }
    for (const [table] of await tablesOf(t.db)) {
      const columns = (old.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((c) => c.name);
      if (table === '_migrations' || !columns.length) continue;
      old.exec(`DELETE FROM "${table}"`);
      const put = old.prepare(`INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
      for (const r of await all<Record<string, SqlValue>>(t.db, `SELECT * FROM "${table}"`)) put.run(...columns.map((c) => r[c] ?? null));
    }
    old.close();
    return path;
  }

  it('comes over row by row, is brought up to date on the way, and stays as it is', async () => {
    await awkward();
    const path = await oldFile(), was = [readFileSync(path).toString('base64'), statSync(path).mtimeMs], db = await openDb(own.url, 3);
    try {
      const copied = await copyFromSqlite(db, path);
      expect(copied.find((c) => c.table === 'rule_seen')?.rows).toBe((await one<{ n: number }>(t.db, 'SELECT COUNT(*) AS n FROM rule_seen'))!.n);
      const now = await everything(db), before = await everything(t.db);
      for (const table of ['companies', 'users', 'assets', 'asset_fields', 'passwords', 'articles', 'branding', 'flags', 'settings']) expect([table, now[table]]).toEqual([table, before[table]]);
      expect([readFileSync(path).toString('base64'), statSync(path).mtimeMs]).toEqual(was);
      expect((await one<{ notes: string }>(db, 'SELECT notes FROM companies'))!.notes).toContain('🚀');
      // Once more: not by accident, and with the same result.
      await expect(copyFromSqlite(db, path)).rejects.toThrow('--replace');
      await copyFromSqlite(db, path, true);
      expect(await everything(db)).toEqual(now);
    } finally { await db.close(); }
  });

  it('keeps what is there when the copy fails', async () => {
    const path = await oldFile(0), old = new DatabaseSync(path), db = await openDb(own.url, 3);
    try {
      old.exec("PRAGMA foreign_keys = OFF; INSERT INTO assets (id, company_id, layout_id, name, created_at, updated_at) VALUES ('lost', 'exampleco', 'no-such-layout', 'x', 'x', 'x')"); old.close();
      await run(db, "INSERT INTO labels (id, name, color, created_at) VALUES ('l', 'Mine', '#000000', 'x')");
      await expect(copyFromSqlite(db, path)).rejects.toThrow(/foreign key/);
      expect(await all(db, 'SELECT name FROM labels')).toEqual([{ name: 'Mine' }]);
      await expect(copyFromSqlite(db, join(dir, 'nothing.db'))).rejects.toThrow();
    } finally { await db.close(); }
  });
});

it('numbers the values, but not a question mark in a text', () => {
  expect(placeholders("SELECT '?', \"a?\", 'it''s ?' FROM x -- why?\nWHERE a = ? AND b = ?")).toBe("SELECT '?', \"a?\", 'it''s ?' FROM x -- why?\nWHERE a = $1 AND b = $2");
});
