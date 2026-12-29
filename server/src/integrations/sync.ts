/* Runs a connection's syncs, by hand or on schedule, and records every run. */
import { all, newId, nowIso, run, tx, type DB } from '../db.js';
import { ApiError } from '../http.js';
import { logActivity } from '../records.js';
import { checkSomePasswords } from '../slices/pwned.js';
import { adapterFor } from './adapters/index.js';
import { PROVIDERS } from './providers.js';
import { retryWaiting, wantsRun } from './password-sync.js';
import { contextFor, missingCredentials, nextRun, runJson, type IntegrationRow } from './runner.js';

const KEEP_RUNS = 50;
const running = new Set<string>();

/** `actorUserId` is null for a scheduled run, which is not written to the activity log (the run history has it). */
export async function runSyncs(db: DB, row: IntegrationRow, actorUserId: string | null, only?: string): Promise<Record<string, unknown>[]> {
  const provider = PROVIDERS.find((p) => p.code === row.provider);
  if (!provider) throw ApiError.badRequest(`Unknown provider "${row.provider}"`);
  const syncs = only ? provider.syncs.filter((s) => s.key === only) : provider.syncs;
  if (!syncs.length) throw ApiError.badRequest('Unknown sync', { sync: 'No such sync for this provider' });
  const missing = missingCredentials(row.provider, contextFor(row).credentials);
  if (missing.length) throw ApiError.badRequest(`“${row.name}” has no credentials yet. Enter them under Admin, Integrations, Edit`);
  if (row.status === 'paused') throw ApiError.badRequest('Integration is paused');
  if (running.has(row.id)) throw new ApiError(409, 'conflict', 'A sync of this connection is already running');

  running.add(row.id);
  try {
    const results: Record<string, unknown>[] = [];
    for (const s of syncs) results.push(await runOne(db, row, s.key));
    // One failed sync marks the connection, even when a later sync of the same run worked.
    const failure = results.find((r) => r.status === 'error');
    // Someone may have paused or edited the connection meanwhile, so only the outcome is written.
    run(db, "UPDATE integrations SET last_run_at = ?, last_error = ?, status = CASE status WHEN 'paused' THEN 'paused' ELSE ? END WHERE id = ?", nowIso(), failure ? String(failure.error) : null, failure ? 'error' : 'active', row.id);
    run(db, 'DELETE FROM integration_runs WHERE integration_id = ? AND id NOT IN (SELECT id FROM integration_runs WHERE integration_id = ? ORDER BY started_at DESC LIMIT ?)', row.id, row.id, KEEP_RUNS);
    if (actorUserId) logActivity(db, { actorUserId, action: 'ran integration', title: row.name });
    return results;
  } finally {
    running.delete(row.id);
  }
}

async function runOne(db: DB, row: IntegrationRow, key: string): Promise<Record<string, unknown>> {
  const id = newId('run'), started = nowIso();
  run(db, 'INSERT INTO integration_runs (id, integration_id, started_at, status, sync) VALUES (?, ?, ?, ?, ?)', id, row.id, started, 'running', key);
  const adapter = adapterFor(row.provider);
  let status = 'ok', error: string | null = null, note: string | null = null, fetched = 0, upserted = 0;
  try {
    const own = await adapter.sync?.(db, row, key);
    if (own) ({ fetched, upserted, note } = own);
    else {
      const objects = await adapter.pull({ ...contextFor(row), only: key }, key);
      fetched = objects.length;
      const seen = nowIso();
      tx(db, () => {
        for (const o of objects) {
          upserted += run(db,
            `INSERT INTO integration_objects (id, integration_id, kind, external_id, company_id, name, data, first_seen_at, last_seen_at)
             VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)
             ON CONFLICT (integration_id, kind, external_id) DO UPDATE SET name = excluded.name, data = excluded.data, last_seen_at = excluded.last_seen_at`,
            newId('obj'), row.id, o.kind, o.externalId, o.name, JSON.stringify(o.data), seen, seen);
        }
      });
    }
  } catch (e) {
    status = 'error';
    error = e instanceof Error ? e.message : String(e);
  }
  const finished = nowIso();
  run(db, 'UPDATE integration_runs SET finished_at = ?, status = ?, fetched = ?, upserted = ?, error = ?, note = ? WHERE id = ?', finished, status, fetched, upserted, error, note, id);
  return runJson({ id, sync: key, status, started_at: started, finished_at: finished, fetched, upserted, error, note });
}

/** Runs every connection whose next run has come. One at a time: they share one database and one process. */
export async function runDue(db: DB, now = Date.now()): Promise<number> {
  let n = 0;
  for (const row of all<IntegrationRow>(db, 'SELECT * FROM integrations ORDER BY last_run_at')) {
    const at = nextRun(row);
    // A connection that never ran is due at once; comparing two readings of the clock could say "not yet".
    if (!at || (row.last_run_at && Date.parse(at) > now && !wantsRun(row.id)) || running.has(row.id)) continue;
    n++;
    await runSyncs(db, row, null).catch((e: Error) => run(db, "UPDATE integrations SET last_run_at = ?, last_error = ?, status = 'error' WHERE id = ?", nowIso(), e.message, row.id));
  }
  return n;
}

export function startScheduler(db: DB, everyMs = 60_000): NodeJS.Timeout {
  // Runs that were cut off by a restart would otherwise say "running" forever.
  run(db, "UPDATE integration_runs SET status = 'error', finished_at = ?, error = 'Interrupted by a server restart' WHERE status = 'running'", nowIso());
  let busy = false;
  return setInterval(() => {
    if (busy) return;
    busy = true;
    void runDue(db).then(() => retryWaiting(db)).then(() => checkSomePasswords(db)).catch((e) => console.error('Scheduler:', e instanceof Error ? e.message : e)).finally(() => { busy = false; });
  }, everyMs).unref();
}
