/* Runs a connection's syncs, by hand or on schedule, and records every run. */
import { all, newId, nowIso, run, type DB } from '../db.js';
import { ApiError } from '../http.js';
import { logActivity } from '../records.js';
import { checkSomePasswords } from '../slices/pwned.js';
import { adapterFor } from './adapters/index.js';
import { sendEdited } from './doc-sync.js';
import { docsProvider } from './doc-providers.js';
import { sendPasswordFields } from './password-fields.js';
import { PROVIDERS } from './providers.js';
import { retryWaiting, wantsRun } from './password-sync.js';
import { configOf, contextFor, missingCredentials, nextRun, runJson, storeObjects, type IntegrationRow } from './runner.js';

const KEEP_RUNS = 50;
const running = new Set<string>();
/** The last sync somebody started without waiting for it, per connection. Gone after a restart. */
interface Batch { running: boolean; at: string | null; runs: Record<string, unknown>[]; error: string | null }
const batches = new Map<string, Batch>();

/** The syncs that will run. Throws when none can begin. */
function planned(row: IntegrationRow, only?: string) {
  const provider = PROVIDERS.find((p) => p.code === row.provider);
  if (!provider) throw ApiError.badRequest(`Unknown provider "${row.provider}"`);
  const config = configOf(row), syncs = provider.syncs.filter((s) => (!only || s.key === only) && (!s.needs || config[s.needs]));
  if (!syncs.length) throw ApiError.badRequest('Unknown sync', { sync: 'No such sync for this provider' });
  const missing = missingCredentials(row.provider, contextFor(row).credentials);
  if (missing.length) throw ApiError.badRequest(`“${row.name}” has no credentials yet. Enter them under Admin, Integrations, Edit`);
  if (row.status === 'paused') throw ApiError.badRequest('Integration is paused');
  if (running.has(row.id)) throw new ApiError(409, 'conflict', 'A sync of this connection is already running');
  return syncs;
}

/** Starts a sync and comes back at once: a proxy in front of Atlas may not keep a request open that long. */
export function startSyncs(db: DB, row: IntegrationRow, actorUserId: string, only?: string): Batch {
  const b: Batch = { running: true, at: planned(row, only)[0]!.key, runs: [], error: null }; batches.set(row.id, b);
  void runSyncs(db, row, actorUserId, only, b).catch((e: Error) => { b.error = e.message; }).finally(() => { b.running = false; b.at = null; });
  return b;
}
export const startedSync = (id: string): Batch => batches.get(id) ?? { running: false, at: null, runs: [], error: 'Atlas was restarted during this sync. Start it again' };

/** `actorUserId` is null for a scheduled run, which is not written to the activity log (the run history has it). */
export async function runSyncs(db: DB, row: IntegrationRow, actorUserId: string | null, only?: string, tell?: Batch): Promise<Record<string, unknown>[]> {
  const syncs = planned(row, only);
  running.add(row.id);
  try {
    const results: Record<string, unknown>[] = [];
    for (const s of syncs) { if (tell) tell.at = s.key; const r = await runOne(db, row, s.key); results.push(r); tell?.runs.push(r); }
    // One failed sync marks the connection, even when a later sync of the same run worked.
    const failure = results.find((r) => r.status === 'error');
    // Someone may have paused or edited the connection meanwhile, so only the outcome is written.
    await run(db, "UPDATE integrations SET last_run_at = ?, last_error = ?, status = CASE status WHEN 'paused' THEN 'paused' ELSE ? END WHERE id = ?", nowIso(), failure ? String(failure.error) : null, failure ? 'error' : 'active', row.id);
    await run(db, 'DELETE FROM integration_runs WHERE integration_id = ? AND id NOT IN (SELECT id FROM integration_runs WHERE integration_id = ? ORDER BY started_at DESC LIMIT ?)', row.id, row.id, KEEP_RUNS);
    if (actorUserId) await logActivity(db, { actorUserId, action: 'ran integration', title: row.name });
    return results;
  } finally {
    running.delete(row.id);
  }
}

async function runOne(db: DB, row: IntegrationRow, key: string): Promise<Record<string, unknown>> {
  const id = newId('run'), started = nowIso();
  await run(db, 'INSERT INTO integration_runs (id, integration_id, started_at, status, sync) VALUES (?, ?, ?, ?, ?)', id, row.id, started, 'running', key);
  const adapter = adapterFor(row.provider);
  let status = 'ok', error: string | null = null, note: string | null = null, fetched = 0, upserted = 0;
  try {
    const own = await adapter.sync?.(db, row, key);
    if (own) ({ fetched, upserted, note } = own);
    else {
      const objects = await adapter.pull({ ...contextFor(row), only: key }, key);
      fetched = objects.length;
      upserted = await storeObjects(db, row.id, key, objects);
    }
  } catch (e) {
    status = 'error';
    error = e instanceof Error ? e.message : String(e);
  }
  const finished = nowIso();
  await run(db, 'UPDATE integration_runs SET finished_at = ?, status = ?, fetched = ?, upserted = ?, error = ?, note = ? WHERE id = ?', finished, status, fetched, upserted, error, note, id);
  return runJson({ id, sync: key, status, started_at: started, finished_at: finished, fetched, upserted, error, note });
}

/** Runs every connection whose next run has come. One at a time: they share one database and one process. */
export async function runDue(db: DB, now = Date.now()): Promise<number> {
  let n = 0;
  for (const row of await all<IntegrationRow>(db, 'SELECT * FROM integrations ORDER BY last_run_at NULLS FIRST')) {
    const at = nextRun(row);
    // A connection that never ran is due at once; comparing two readings of the clock could say "not yet".
    if (!at || (row.last_run_at && Date.parse(at) > now && !wantsRun(row.id)) || running.has(row.id)) continue;
    n++;
    await runSyncs(db, row, null).catch((e: Error) => run(db, "UPDATE integrations SET last_run_at = ?, last_error = ?, status = 'error' WHERE id = ?", nowIso(), e.message, row.id));
  }
  return n;
}

export async function startScheduler(db: DB, everyMs = 60_000): Promise<NodeJS.Timeout> {
  // Runs that were cut off by a restart would otherwise say "running" forever.
  await run(db, "UPDATE integration_runs SET status = 'error', finished_at = ?, error = 'Interrupted by a server restart' WHERE status = 'running'", nowIso());
  let busy = false;
  return setInterval(() => {
    if (busy) return;
    busy = true;
    void runDue(db).then(async () => await retryWaiting(db)).then(async () => await sendPasswordFields(db, running)).then(async () => await sendEdited(db, docsProvider, running)).then(async () => await checkSomePasswords(db)).catch((e) => console.error('Scheduler:', e instanceof Error ? e.message : e)).finally(() => { busy = false; });
  }, everyMs).unref();
}
