/* Admin > Export: backups to an S3 bucket. */
import { z } from 'zod';
import type { RoutePlugin } from '../app.js';
import { BACKUP_DEFAULTS, backupSettings, runBackup, testTarget, type BackupSettings } from '../backup/backup.js';
import { all, run, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { requireAdmin, saveSettings } from '../identity/shared.js';
import { logActivity } from '../records.js';
import { encryptSecret } from '../slices/crypto.js';

const schema = z.object({
  schedule: z.enum(['off', 'daily', 'weekly']), endpoint: z.string().trim().max(300).refine((v) => v === '' || /^https?:\/\/[^\s/?#]+\/?$/.test(v), 'The address starts with https:// and has no path'), region: z.string().trim().max(60),
  bucket: z.string().trim().max(100), prefix: z.string().trim().max(200).regex(/^[\w!.*'()/-]*$/, 'Use letters, digits, - and /'), accessKey: z.string().trim().max(200), secretKey: z.string().max(300), keep: z.number().int().min(1).max(365),
}).partial();

const routes: RoutePlugin = async (app, ctx) => {
  requireAdmin(app);
  const { db } = ctx;
  const out = async (s: BackupSettings) => ({ ...s, secretKey: undefined, hasSecret: s.secretKey !== '', runs: await all(db, 'SELECT started_at AS at, status, object, size, files, error FROM backups ORDER BY id DESC LIMIT 20') });
  const ready = (s: BackupSettings) => { const missing = ([['endpoint', 'Enter the address of the storage'], ['bucket', 'Enter the bucket'], ['accessKey', 'Enter the access key'], ['secretKey', 'Enter the secret key']] as const).filter(([k]) => !s[k]); if (missing.length) throw ApiError.badRequest('Validation failed', Object.fromEntries(missing)); };

  app.get('/api/admin/backup', async () => out(await backupSettings(db)));
  app.put('/api/admin/backup', async (req) => tx(db, async () => {
    const { secretKey, ...body } = parse(schema, req.body), before = await backupSettings(db), next: BackupSettings = { ...BACKUP_DEFAULTS, ...before, ...body, secretKey: secretKey ? encryptSecret(secretKey) : before.secretKey };
    if (next.endpoint !== before.endpoint && !secretKey) next.secretKey = ''; // a stored key goes only where it was entered for
    if (next.schedule !== 'off') ready(next);
    await saveSettings(db, 'backup', next, req.user!.id);
    await logActivity(db, { actorUserId: req.user!.id, action: 'updated settings', title: 'Admin › backup' });
    return await out(next);
  }));
  app.post('/api/admin/backup/test', async () => { const s = await backupSettings(db); ready(s); await testTarget(s).catch((e: Error) => { throw ApiError.badRequest(e.message); }); return { ok: true }; });
  app.post('/api/admin/backup/run', async (req) => {
    const s = await backupSettings(db); ready(s);
    await logActivity(db, { actorUserId: req.user!.id, action: 'started a backup to', title: s.bucket });
    const r = await runBackup(db);
    if (r.error) throw ApiError.badRequest(r.error);
    return await out(s);
  });
  await run(db, "UPDATE backups SET status = 'error', error = 'Interrupted by a server restart' WHERE status = 'running'");
};

export default routes;
