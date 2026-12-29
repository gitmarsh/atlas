/* Connects a stored integration to its adapter and stores what it pulls. */
import { decryptSecret, encryptSecret } from '../slices/crypto.js';
import { ADAPTERS } from './adapters/index.js';
import { PROVIDERS, providerByCode } from './providers.js';
import { ConnectError, type ConnectContext, type Adapter } from './types.js';
import type { DB } from '../db.js';

export interface IntegrationRow {
  id: string;
  name: string;
  provider: string;
  company_id: string | null;
  status: string;
  config: string;
  credentials: string;
  schedule: string;
  last_run_at: string | null;
  last_error: string | null;
  next_run: string | null;
  created_at: string;
}

export const SCHEDULES = ['hourly', 'daily', 'manual'] as const;

export function adapterFor(code: string): Adapter {
  const a = ADAPTERS[code];
  if (!a) throw new ConnectError(`No adapter for provider "${code}"`);
  return a;
}

export function configOf(row: IntegrationRow): Record<string, unknown> {
  try { return JSON.parse(row.config || '{}') as Record<string, unknown>; } catch { return {}; }
}

export function credentialsOf(row: IntegrationRow): Record<string, string> {
  try { return JSON.parse(decryptSecret(row.credentials) || '{}') as Record<string, string>; } catch { return {}; }
}

export function encryptCredentials(credentials: Record<string, string>): string {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(credentials)) if (typeof v === 'string' && v !== '') clean[k] = v;
  return Object.keys(clean).length ? encryptSecret(JSON.stringify(clean)) : '';
}

export function contextFor(row: IntegrationRow): ConnectContext {
  const provider = providerByCode(row.provider);
  const config = configOf(row);
  return {
    id: row.id,
    provider: row.provider,
    baseUrl: String(config.baseUrl || provider?.baseUrl || ''),
    config,
    credentials: credentialsOf(row),
  };
}

/** Validates and fills a credentials object against the provider's auth fields. Throws ApiError-shaped ConnectError. */
export function validateCredentials(code: string, input: Record<string, unknown>): Record<string, string> {
  const provider = providerByCode(code);
  if (!provider) throw new ConnectError(`Unknown provider "${code}"`);
  const out: Record<string, string> = {};
  for (const f of provider.auth.fields) {
    const v = input[f.key];
    if (typeof v === 'string' && v.trim()) out[f.key] = v.trim();
  }
  return out;
}

export function missingCredentials(code: string, have: Record<string, string>): string[] {
  return (providerByCode(code)?.auth.fields ?? []).map((f) => f.key).filter((k) => !have[k]);
}

export function nextRun(row: IntegrationRow): string | null {
  if (row.status === 'paused' || row.schedule === 'manual' || missingCredentials(row.provider, credentialsOf(row)).length) return null;
  if (!row.last_run_at) return new Date().toISOString();
  return new Date(Date.parse(row.last_run_at) + (row.schedule === 'hourly' ? 3600e3 : 86400e3)).toISOString();
}

export function integrationJson(db: DB, row: IntegrationRow): Record<string, unknown> {
  const provider = providerByCode(row.provider);
  const objects = (db.prepare('SELECT kind, COUNT(*) n FROM integration_objects WHERE integration_id = ? GROUP BY kind').all(row.id) as { kind: string; n: number }[])
    .reduce<Record<string, number>>((acc, r) => { acc[r.kind] = r.n; return acc; }, {});
  const passwords = (db.prepare('SELECT COUNT(*) n FROM password_links WHERE integration_id = ?').get(row.id) as { n: number }).n;
  if (passwords) objects.password = passwords;
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    providerName: provider?.name ?? row.provider,
    companyId: row.company_id,
    status: row.status,
    config: configOf(row),
    hasCredentials: !!row.credentials,
    missingCredentials: missingCredentials(row.provider, credentialsOf(row)),
    schedule: row.schedule,
    lastRunAt: row.last_run_at,
    lastError: row.last_error,
    next: nextRun(row),
    objects,
    createdAt: row.created_at,
  };
}

export function runJson(r: Record<string, unknown>): Record<string, unknown> {
  return { id: r.id, sync: r.sync, status: r.status, startedAt: r.started_at, finishedAt: r.finished_at, fetched: r.fetched, upserted: r.upserted, error: r.error, note: r.note ?? null };
}

export { PROVIDERS };
