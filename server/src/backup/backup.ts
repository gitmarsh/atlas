/* A backup is a consistent copy of the database, compressed, plus the uploaded files that are not in the bucket yet.
   What the database holds encrypted stays encrypted, so ATLAS_SECRET is needed to use it. */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { all, nowIso, one, run, type DB } from '../db.js';
import { getSettings } from '../identity/shared.js';
import { filesDir } from '../lib/files.js';
import { decryptSecret } from '../slices/crypto.js';
import { list, putFile, putText, remove, type S3Target } from './s3.js';

export interface BackupSettings { schedule: 'off' | 'daily' | 'weekly'; endpoint: string; region: string; bucket: string; prefix: string; accessKey: string; secretKey: string; keep: number }
export const BACKUP_DEFAULTS: BackupSettings = { schedule: 'off', endpoint: '', region: 'us-east-1', bucket: '', prefix: 'atlas', accessKey: '', secretKey: '', keep: 30 };
export const backupSettings = async (db: DB): Promise<BackupSettings> => ({ ...BACKUP_DEFAULTS, ...await getSettings<Partial<BackupSettings>>(db, 'backup') });
export const targetOf = (s: BackupSettings): S3Target => ({ endpoint: s.endpoint, region: s.region, bucket: s.bucket, accessKey: s.accessKey, secretKey: decryptSecret(s.secretKey) });
const under = (s: BackupSettings, name: string) => [s.prefix.replace(/^\/+|\/+$/g, ''), name].filter(Boolean).join('/');

/** Writes, lists and deletes a small object, which is everything a backup will do. */
export async function testTarget(s: BackupSettings): Promise<void> {
  const t = targetOf(s), key = under(s, 'atlas-test.txt');
  await putText(t, key, 'Atlas can write here.');
  if (!(await list(t, key)).includes(key)) throw new Error('The test file was written but does not appear in the bucket');
  await remove(t, key);
}

let busy = false;
export async function runBackup(db: DB): Promise<{ status: string; error: string }> {
  if (busy) return { status: 'error', error: 'A backup is already running' };
  busy = true;
  const s = await backupSettings(db), t = targetOf(s), started = nowIso(), id = (await one<{ id: number }>(db, "INSERT INTO backups (started_at, status) VALUES (?, 'running') RETURNING id", started))!.id;
  const dir = await mkdtemp(join(tmpdir(), 'atlas-backup-'));
  let error = '', object = '', size = 0, files = 0;
  try {
    const plain = join(dir, 'atlas.db'), packed = `${plain}.gz`;
    await db.prepare('VACUUM INTO ?').run(plain);
    await pipeline(createReadStream(plain), createGzip({ level: 6 }), createWriteStream(packed));
    // What the saved database names, compared with what really lies in the bucket: a list kept here could be wrong.
    const copy = new DatabaseSync(plain, { readOnly: true }), named = copy.prepare('SELECT id, name FROM files ORDER BY id').all() as { id: string; name: string }[];
    copy.close();
    // Files first: a database that names files the bucket lacks would be the worse half.
    const there = new Set(await list(t, under(s, 'files/'))), missing: string[] = [];
    for (const f of named) {
      const key = under(s, `files/${f.id}`), path = join(await filesDir(db), f.id);
      if (there.has(key)) continue;
      if (existsSync(path)) { await putFile(t, key, path); files++; }
      else if (await one(db, 'SELECT 1 AS x FROM files WHERE id = ?', f.id)) missing.push(f.name); // not one somebody deleted a moment ago
    }
    const name = under(s, `atlas-${started.slice(0, 19).replace(/:/g, '-')}.db.gz`);
    size = await putFile(t, name, packed);
    object = name;
    if (missing.length) throw new Error(`The database was saved, but ${missing.length} ${missing.length === 1 ? 'file is' : 'files are'} missing on this server and in the bucket: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ' …' : ''}. Older backups are kept`);
    const old = (await list(t, under(s, 'atlas-'))).filter((k) => /atlas-\d{4}-\d\d-\d\dT[\d-]+\.db\.gz$/.test(k)).sort();
    for (const key of old.slice(0, Math.max(0, old.length - s.keep))) await remove(t, key);
  } catch (e) { error = (e as Error).message.slice(0, 500); }
  finally {
    await rm(dir, { recursive: true, force: true });
    await run(db, 'UPDATE backups SET finished_at = ?, status = ?, object = ?, size = ?, files = ?, error = ? WHERE id = ?', nowIso(), error ? 'error' : 'ok', object, size, files, error, id);
    await run(db, 'DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY id DESC LIMIT 60)');
    busy = false;
  }
  return { status: error ? 'error' : 'ok', error };
}

/** Starts one when its time has come: a day or a week after the last one that was stored, an hour after a failure. */
export async function backupIfDue(db: DB, now = Date.now()): Promise<boolean> {
  const s = await backupSettings(db);
  if (s.schedule === 'off') return false;
  const last = await one<{ started_at: string; status: string }>(db, 'SELECT started_at, status FROM backups ORDER BY id DESC LIMIT 1'), good = await one<{ started_at: string }>(db, "SELECT started_at FROM backups WHERE object <> '' ORDER BY id DESC LIMIT 1");
  const gap = (s.schedule === 'daily' ? 24 : 168) * 3600e3 - 60_000;
  if (good && now - Date.parse(good.started_at) < gap) return false;
  if (last && last.status !== 'ok' && now - Date.parse(last.started_at) < 3600e3) return false;
  await runBackup(db);
  return true;
}
