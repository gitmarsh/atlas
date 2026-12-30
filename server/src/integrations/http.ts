/* Small JSON fetch helper: timeout, retries when a provider is busy, clear errors. Adapters never call fetch directly. */
import { send } from './proxy.js';
import { ConnectError } from './types.js';

export interface FetchOptions {
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined>;
  method?: 'GET' | 'POST' | 'PATCH';
  body?: unknown;
  form?: Record<string, string>;
  timeoutMs?: number;
  /** Gets the headers of a good answer, for lists whose next page is named there. */
  onHeaders?: (headers: Headers) => void;
}

const ATTEMPTS = 4;
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const MAX_WAIT_MS = 60_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** What the provider asks for (seconds or a date), else 1, 2, 4 seconds. */
export function retryDelay(header: string | null, attempt: number, most = MAX_WAIT_MS): number {
  const asked = header ? (/^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now()) : NaN;
  return Math.min(most, Math.max(0, Number.isNaN(asked) ? 1000 * 2 ** (attempt - 1) : asked));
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
  const method = opts.method ?? (body ? 'POST' : 'GET');
  let res: Response;
  for (let attempt = 1; ; attempt++) {
    const failed = await send(target, { method, headers, body, signal: AbortSignal.timeout(opts.timeoutMs ?? 15000) }).then((r) => { res = r; return null; }, (e: Error) => e);
    const busy = !failed && RETRY_STATUS.has(res!.status);
    if (!failed && !busy) break;
    // Reads may be repeated; a rate limit was not acted on, so that may be repeated for any method.
    if (attempt >= ATTEMPTS || (method !== 'GET' && res!?.status !== 429)) {
      if (failed) throw new ConnectError(`Could not reach ${target.host}: ${failed.message}`);
      break;
    }
    const asked = failed ? null : res!.headers.get('retry-after');
    if (retryDelay(asked, attempt, Infinity) > MAX_WAIT_MS) break; // a daily limit: nobody waits for tomorrow
    await wait(retryDelay(asked, attempt));
  }
  const text = await res!.text();
  let parsed: unknown = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  if (!res!.ok) throw new ConnectError(describe(res!.status, parsed), res!.status);
  opts.onHeaders?.(res!.headers);
  return parsed;
}

function describe(status: number, answer: unknown): string {
  const body = Array.isArray(answer) ? (answer[0] as unknown) : answer;
  // Meraki: { "errors": ["...", "..."] }
  const errors = (body as { errors?: unknown } | null)?.errors, list = Array.isArray(errors) ? errors.map((e) => (typeof e === 'string' ? e : (e as { message?: string } | null)?.message ?? '')).filter(Boolean).slice(0, 3).join(' ').slice(0, 300) : '';
  if (list) return `Provider answered ${status}: ${list}`;
  const detail = typeof body === 'object' && body
    ? ((body as { error?: { message?: string; code?: string } }).error?.message ?? (body as { message?: string }).message ?? (body as { error_description?: string }).error_description ?? (body as { error?: string }).error ?? (body as { resultCode?: string }).resultCode ?? (body as { Results?: string }).Results)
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
