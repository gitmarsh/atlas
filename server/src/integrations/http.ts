/* Small JSON fetch helper: timeout, Bearer/API-key headers, clear errors. Adapters never call fetch directly. */
import { ConnectError } from './types.js';

export interface FetchOptions {
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined>;
  method?: 'GET' | 'POST';
  body?: unknown;
  form?: Record<string, string>;
  timeoutMs?: number;
}

export async function fetchJson(url: string, opts: FetchOptions = {}): Promise<unknown> {
  const target = new URL(url);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) target.searchParams.set(k, String(v));
  const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers ?? {}) };
  let body: string | undefined;
  if (opts.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(opts.form).toString();
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(target, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, signal: AbortSignal.timeout(opts.timeoutMs ?? 15000) })
    .catch((e: Error) => { throw new ConnectError(`Could not reach ${target.host}: ${e.message}`); });
  const text = await res.text();
  let parsed: unknown = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  if (!res.ok) throw new ConnectError(describe(res.status, parsed));
  return parsed;
}

function describe(status: number, body: unknown): string {
  const detail = typeof body === 'object' && body
    ? ((body as { error?: { message?: string; code?: string } }).error?.message ?? (body as { message?: string }).message ?? (body as { error_description?: string }).error_description ?? (body as { error?: string }).error ?? (body as { resultCode?: string }).resultCode)
    : typeof body === 'string' ? body.slice(0, 120) : '';
  return `Provider answered ${status}${detail ? `: ${detail}` : ''}`;
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

export function rows(value: unknown, ...keys: string[]): Record<string, unknown>[] {
  let cur: unknown = value;
  for (const k of keys) cur = (cur as Record<string, unknown> | undefined | null)?.[k];
  return Array.isArray(cur) ? (cur as Record<string, unknown>[]) : [];
}
