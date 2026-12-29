/* A backup is a consistent copy of the database, compressed, plus the uploaded files that are not in the bucket yet.
   What the database holds encrypted stays encrypted, so ATLAS_SECRET is needed to use it. */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { all, nowIso, one, run, type DB } from '../db.js';
import { getSettings } from '../identity/shared.js';
import { filesDir } from '../lib/files.js';
import { decryptSecret } from '../slices/crypto.js';
import { list, putFile, putText, remove, type S3Target } from './s3.js';

export interface BackupSettings { schedule: 'off' | 'daily' | 'weekly'; endpoint: string; region: string; bucket: string; prefix: string; accessKey: string; secretKey: string; keep: number }
export const BACKUP_DEFAULTS: BackupSettings = { schedule: 'off', endpoint: '', region: 'us-east-1', bucket: '', prefix: 'atlas', accessKey: '', secretKey: '', keep: 30 };
export const backupSettings = (db: DB): BackupSettings => ({ ...BACKUP_DEFAULTS, ...getSettings<Partial<BackupSettings>>(db, 'backup') });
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
  const s = backupSettings(db), t = targetOf(s), started = nowIso(), id = Number(db.prepare("INSERT INTO backups (started_at, status) VALUES (?, 'running')").run(started).lastInsertRowid);
  const dir = await mkdtemp(join(tmpdir(), 'atlas-backup-'));
  let error = '', object = '', size = 0, files = 0;
  try {
    const plain = join(dir, 'atlas.db'), packed = `${plain}.gz`;
    db.prepare('VACUUM INTO ?').run(plain);
    await pipeline(createReadStream(plain), createGzip({ level: 6 }), createWriteStream(packed));
    // Files first: a database that names files the bucket lacks would be the worse half.
    const target = createHash('sha256').update(`${t.endpoint}|${t.bucket}|${s.prefix}`).digest('hex').slice(0, 24);
    for (const f of all<{ id: string }>(db, 'SELECT id FROM files WHERE id NOT IN (SELECT file_id FROM backup_files WHERE target = ?)', target)) {
      const path = join(filesDir(db), f.id);
      if (!existsSync(path)) continue;
      await putFile(t, under(s, `files/${f.id}`), path);
      run(db, 'INSERT OR IGNORE INTO backup_files (target, file_id) VALUES (?, ?)', target, f.id);
      files++;
    }
    object = under(s, `atlas-${started.slice(0, 19).replace(/:/g, '-')}.db.gz`);
    size = await putFile(t, object, packed);
    const old = (await list(t, under(s, 'atlas-'))).filter((k) => /atlas-\d{4}-\d\d-\d\dT[\d-]+\.db\.gz$/.test(k)).sort();
    for (const key of old.slice(0, Math.max(0, old.length - s.keep))) await remove(t, key);
  } catch (e) { error = (e as Error).message.slice(0, 500); }
  finally {
    await rm(dir, { recursive: true, force: true });
    run(db, 'UPDATE backups SET finished_at = ?, status = ?, object = ?, size = ?, files = ?, error = ? WHERE id = ?', nowIso(), error ? 'error' : 'ok', object, size, files, error, id);
    run(db, 'DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY id DESC LIMIT 60)');
    busy = false;
  }
  return { status: error ? 'error' : 'ok', error };
}

/** Starts one when its time has come: a day or a week after the last good one, an hour after a failure. */
export async function backupIfDue(db: DB, now = Date.now()): Promise<boolean> {
  const s = backupSettings(db);
  if (s.schedule === 'off') return false;
  const last = one<{ started_at: string; status: string }>(db, 'SELECT started_at, status FROM backups ORDER BY id DESC LIMIT 1'), good = one<{ started_at: string }>(db, "SELECT started_at FROM backups WHERE status = 'ok' ORDER BY id DESC LIMIT 1");
  const gap = (s.schedule === 'daily' ? 24 : 168) * 3600e3 - 60_000;
  if (good && now - Date.parse(good.started_at) < gap) return false;
  if (last && last.status !== 'ok' && now - Date.parse(last.started_at) < 3600e3) return false;
  await runBackup(db);
  return true;
}
