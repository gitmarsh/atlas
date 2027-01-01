/* Shared OAuth2 client-credentials tokens for Microsoft, NinjaOne, Bitwarden and Pax8. */
import { createHash } from 'node:crypto';
import { fetchJson } from '../http.js';
import { ConnectError } from '../types.js';
import type { ConnectContext } from '../types.js';

const cache = new Map<string, { token: string; expiresAt: number }>();

const payloadOf = (ctx: ConnectContext, params: Record<string, string>) => ({ grant_type: 'client_credentials', client_id: ctx.credentials.clientId ?? '', client_secret: ctx.credentials.clientSecret ?? '', ...params });
const keyOf = (tokenUrl: string, payload: object) => createHash('sha256').update(JSON.stringify([tokenUrl, payload])).digest('hex');

/** Drops a token the provider no longer accepts. */
export function forgetToken(ctx: ConnectContext, tokenUrl: string, params: Record<string, string>): void {
  cache.delete(keyOf(tokenUrl, payloadOf(ctx, params)));
}

/** Returns a cached or freshly fetched access token. The cache key covers the token URL (which names the
    tenant) and the secret: one app registration used for several client tenants must never share a token. */
export async function clientCredentialsToken(ctx: ConnectContext, tokenUrl: string, params: Record<string, string>, encoding: 'form' | 'json' = 'form'): Promise<string> {
  const payload = payloadOf(ctx, params), cacheKey = keyOf(tokenUrl, payload);
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.token;
  const body = (await fetchJson(tokenUrl, { method: 'POST', ...(encoding === 'json' ? { body: payload } : { form: payload }) })) as { access_token?: string; expires_in?: number } | null;
  if (!body?.access_token) throw new ConnectError('No access token in the provider response');
  cache.set(cacheKey, { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 });
  return body.access_token;
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

/** Microsoft runs separate clouds: each has its own sign-in, and a token is only good for the address it was made for. */
const SIGN_IN: [RegExp, string][] = [[/\.us$|\.usgovcloudapi\.net$/, 'login.microsoftonline.us'], [/\.chinacloudapi\.cn$/, 'login.chinacloudapi.cn']];
export async function microsoftToken(ctx: ConnectContext): Promise<string> {
  const { origin, hostname } = new URL(ctx.baseUrl), host = SIGN_IN.find(([re]) => re.test(hostname))?.[1] ?? 'login.microsoftonline.com';
  return await clientCredentialsToken(ctx, `https://${host}/${encodeURIComponent(ctx.credentials.tenantId ?? '')}/oauth2/v2.0/token`, { scope: `${origin}/.default` });
}
