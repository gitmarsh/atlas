/* Brings the records of an Atlas that still kept them in one SQLite file into Postgres. The old file is only read: a copy of it is brought
   up to date with the old migrations, and every table is compared row by row at the end. Can be run again as often as needed. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { fill, fingerprint, Fingerprint, inUse, type Table } from '../backup/dump.js';
import { tx, type DB, type SqlValue } from '../db.js';

const OLD = join(dirname(fileURLToPath(import.meta.url)), 'migrations');
/** Where the old order of arrival counts: SQLite numbers rows by itself, here it is the column `seq`. */
const NUMBERED = new Set(['activity_log', 'article_versions', 'ai_versions', 'script_versions', 'password_history']);

/** The old migrations on the copy, as the old server ran them. */
function bringUpToDate(old: DatabaseSync): void {
  if (!old.prepare("SELECT 1 FROM sqlite_master WHERE name = '_migrations'").get()) throw new Error('This file is not a database of Atlas');
  const done = new Set((old.prepare('SELECT name FROM _migrations').all() as { name: string }[]).map((r) => r.name)), files = readdirSync(OLD).filter((f) => f.endsWith('.sql')).sort();
  const renamed = (n: string) => files.find((f) => f.slice(0, 4) === n.slice(0, 4) && !done.has(f));
  for (const n of [...done].filter((x) => !files.includes(x))) {
    const now = renamed(n);
    if (!now) throw new Error(`This file was written by a version of Atlas this one does not know (${n})`);
    done.add(now);
  }
  for (const f of files) if (!done.has(f)) { old.exec('BEGIN'); old.exec(readFileSync(join(OLD, f), 'utf8')); old.exec('COMMIT'); }
}

export interface Copied { table: string; rows: number }

export async function copyFromSqlite(db: DB, file: string, replace = false): Promise<Copied[]> {
  if (!replace && await inUse(db)) throw new Error('There are records in the Postgres database already. Add --replace to put those of the old file in their place');
  const dir = mkdtempSync(join(tmpdir(), 'atlas-copy-'));
  try {
    const source = new DatabaseSync(file, { readOnly: true });
    try { source.prepare('VACUUM INTO ?').run(join(dir, 'copy.db')); } finally { source.close(); }
    const old = new DatabaseSync(join(dir, 'copy.db'));
    try {
      bringUpToDate(old);
      const names = (old.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_migrations' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
      const tables = names.map((name) => ({ name, columns: (old.prepare(`PRAGMA table_info("${name}")`).all() as { name: string }[]).map((c) => c.name) }));
      const read = (name: string, columns: string[]) => old.prepare(`SELECT ${NUMBERED.has(name) ? 'rowid AS seq, ' : ''}${columns.map((c) => `"${c}"`).join(', ')} FROM "${name}"`).iterate() as Iterable<Record<string, SqlValue>>;
      const all = (t: { name: string; columns: string[] }) => (NUMBERED.has(t.name) ? ['seq', ...t.columns] : t.columns);
      async function* source_(): AsyncGenerator<Table> {
        for (const t of tables) yield { name: t.name, columns: all(t), rows: (function* () { for (const r of read(t.name, t.columns)) yield all(t).map((c) => r[c]!); })() };
      }
      await tx(db, () => fill(db, source_()));

      const out: Copied[] = [], different: string[] = [];
      for (const t of tables) {
        const was = new Fingerprint(), is = await fingerprint(db, t.name, all(t));
        for (const r of read(t.name, t.columns)) was.add(all(t).map((c) => r[c]));
        if (was.value !== is.value) different.push(`${t.name} (${was.rows} rows before, ${is.rows} now)`);
        out.push({ table: t.name, rows: is.rows });
      }
      if (different.length) throw new Error(`These tables are not the same as in the old file: ${different.join(', ')}. Do not use this copy`);
      return out;
    } finally { old.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
