/* npm run restore -- atlas-2026-01-01T00-00-00.jsonl.gz
   Brings a backup into the new, empty database at $ATLAS_DATABASE_URL. Start Atlas with the same ATLAS_SECRET afterwards, or the
   passwords cannot be read. Uploaded files lie in the bucket under files/ and go into ATLAS_FILES_DIR. */
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { readDump } from '../backup/dump.js';
import { Database } from '../database.js';
import { databaseUrl } from '../db.js';

const file = process.argv[2];
if (!file) { console.error('Say which backup: npm run restore -- atlas-….jsonl.gz'); process.exit(2); }
const db = new Database(databaseUrl());
try {
  const source = createReadStream(file), plain = createGunzip();
  source.on('error', (e) => plain.destroy(e));
  const counts = await readDump(db, source.pipe(plain));
  console.log(`Restored ${Object.values(counts).reduce((a, b) => a + b, 0)} rows in ${Object.keys(counts).length} tables.`);
} catch (e) { console.error((e as Error).message); process.exitCode = 1; } finally { await db.close(); }
