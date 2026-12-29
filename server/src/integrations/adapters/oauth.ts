/* Shared OAuth2 client-credentials flow for Microsoft, NinjaOne and Pax8 style providers. */
import { fetchJson } from '../http.js';
import { ConnectError } from '../types.js';
import type { ConnectContext } from '../types.js';

let cache = new Map<string, { token: string; expiresAt: number }>();

/** Returns a cached or freshly fetched access token. */
export async function clientCredentialsToken(ctx: ConnectContext, tokenUrl: string, scope: string, extra: Record<string, string> = {}): Promise<string> {
  const cacheKey = `${ctx.provider}:${ctx.credentials.clientId}:${scope}`;
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.token;
  const body = (await fetchJson(tokenUrl, {
    form: { grant_type: 'client_credentials', client_id: ctx.credentials.clientId ?? '', client_secret: ctx.credentials.clientSecret ?? '', scope, ...extra },
    method: 'POST',
  })) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new ConnectError('No access token in the provider response');
  cache.set(cacheKey, { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 });
  return body.access_token;
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

/** Runs a paged Graph / ARM style request once (phase 1 pulls the first page; paging is a follow-up). */
export async function getJson(url: string, token: string, query?: Record<string, string>): Promise<unknown> {
  return fetchJson(url, { headers: bearer(token), query });
}

export function testCache(): void { cache = new Map(); }
