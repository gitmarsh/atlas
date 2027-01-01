/* npm run copy-from-sqlite -- /path/to/atlas.db [--replace]
   Copies the records of the old file into the database at $ATLAS_DATABASE_URL and compares both. Stop the old Atlas first, so that nothing
   is written after the copy. Uploaded files and ATLAS_SECRET stay the same: point ATLAS_FILES_DIR to the old `files` folder. */
import { openDb } from '../db.js';
import { copyFromSqlite } from '../from-sqlite/copy.js';

const args = process.argv.slice(2), file = args.find((a) => !a.startsWith('--'));
if (!file) { console.error('Say which file: npm run copy-from-sqlite -- /path/to/atlas.db [--replace]'); process.exit(2); }
const db = await openDb();
try {
  const tables = await copyFromSqlite(db, file, args.includes('--replace'));
  for (const t of tables) if (t.rows) console.log(`${String(t.rows).padStart(9)}  ${t.table}`);
  console.log(`Copied ${tables.reduce((n, t) => n + t.rows, 0)} rows in ${tables.length} tables. Every table is the same as in the old file.`);
} catch (e) { console.error((e as Error).message); process.exitCode = 1; } finally { await db.close(); }
