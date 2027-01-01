/* NinjaOne shows passwords to people, not to programs: an API app of its own gets dots, and may not write them. So an
   administrator signs in once, through a second API app of the platform "Web". What is kept is the refresh token,
   encrypted with the other credentials. Only passwords are read and written this way; everything else stays with the
   API app, which sees every organization. */
import { randomBytes } from 'node:crypto';
import { one, run, type DB } from '../../db.js';
import { fetchJson, joinUrl } from '../http.js';
import { contextFor, encryptCredentials, type IntegrationRow } from '../runner.js';
import { ConnectError } from '../types.js';
import { requireOwnSecret } from '../password-sync.js';

const PATH = '/api/admin/integrations/signin';
const SCOPE = 'monitoring management offline_access';
const LIFE_MS = 10 * 60_000;
/** Why it did not work, as a word for the page. */
export class SignInError extends Error { constructor(public reason: 'expired' | 'stopped' | 'lasting' | 'refused') { super(reason); } }
interface Begun { integrationId: string; userId: string; redirect: string; clientId: string; clientSecret: string; until: number }
interface Tokens { access_token?: string; refresh_token?: string; expires_in?: number }

const begun = new Map<string, Begun>();
const access = new Map<string, { token: string; until: number }>();
const asking = new Map<string, Promise<string>>();
const rowOf = (db: DB, id: string) => one<IntegrationRow>(db, 'SELECT * FROM integrations WHERE id = ?', id);
const keep = (db: DB, row: IntegrationRow, more: Record<string, string>) => run(db, 'UPDATE integrations SET credentials = ? WHERE id = ?', encryptCredentials({ ...contextFor(row).credentials, ...more }), row.id);
const ask = async (row: IntegrationRow, form: Record<string, string>) => await fetchJson(joinUrl(contextFor(row).baseUrl, '/ws/oauth/token'), { method: 'POST', form }) as Promise<Tokens | null>;

/** Where NinjaOne sends people back to. It has to be entered there exactly like this. */
export const redirectUrl = (address: string) => `${address.replace(/\/+$/, '')}${PATH}`;
export const signedIn = (row: IntegrationRow) => !!contextFor(row).credentials.refreshToken;

/** The address at NinjaOne where the person signs in. The app may be left out when it was entered before. */
export function beginSignIn(row: IntegrationRow, userId: string, address: string, app: { clientId?: string; clientSecret?: string }): string {
  requireOwnSecret();
  const c = contextFor(row), clientId = app.clientId || c.credentials.webClientId || '', clientSecret = app.clientSecret || (app.clientId && app.clientId !== c.credentials.webClientId ? '' : c.credentials.webClientSecret) || '';
  if (!clientId || !clientSecret) throw new ConnectError('Enter the client ID and the secret of the Web API app');
  for (const [k, b] of begun) if (b.until < Date.now()) begun.delete(k);
  const state = randomBytes(24).toString('base64url'), redirect = redirectUrl(address);
  begun.set(state, { integrationId: row.id, userId, redirect, clientId, clientSecret, until: Date.now() + LIFE_MS });
  const url = new URL(joinUrl(c.baseUrl, '/ws/oauth/authorize'));
  url.search = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirect, scope: SCOPE, state }).toString();
  return url.toString();
}

/** The person is back. The same person who left, with the answer to this very question. */
export async function finishSignIn(db: DB, userId: string, q: { code?: string; state?: string; error?: string }): Promise<string> {
  const b = begun.get(q.state ?? ''); begun.delete(q.state ?? '');
  const row = b && b.userId === userId && b.until > Date.now() ? await rowOf(db, b.integrationId) : undefined;
  if (!b || !row) throw new SignInError('expired');
  if (q.error || !q.code) throw new SignInError('stopped');
  const got = await ask(row, { grant_type: 'authorization_code', code: q.code, redirect_uri: b.redirect, client_id: b.clientId, client_secret: b.clientSecret }).catch(() => { throw new SignInError('refused'); });
  if (!got?.refresh_token || !got.access_token) throw new SignInError('lasting');
  await keep(db, (await rowOf(db, row.id))!, { webClientId: b.clientId, webClientSecret: b.clientSecret, refreshToken: got.refresh_token });
  access.set(row.id, { token: got.access_token, until: Date.now() + (got.expires_in ?? 3600) * 1000 });
  return row.id;
}
export async function signOut(db: DB, row: IntegrationRow): Promise<void> {
  const { refreshToken: _, ...rest } = contextFor(row).credentials;
  access.delete(row.id);
  await run(db, 'UPDATE integrations SET credentials = ? WHERE id = ?', encryptCredentials(rest), row.id);
}

/** A token of the person who signed in. NinjaOne may replace the refresh token whenever it is used. */
export async function userToken(db: DB, id: string, fresh = false): Promise<string> {
  const hit = access.get(id);
  if (!fresh && hit && hit.until > Date.now() + 60_000) return hit.token;
  const under = asking.get(id); if (under) return under;
  const job = (async () => {
    const row = await rowOf(db, id), c = row && contextFor(row).credentials;
    if (!row || !c?.refreshToken) throw new ConnectError('Nobody is signed in to NinjaOne for the passwords', 403);
    const got = await ask(row, { grant_type: 'refresh_token', refresh_token: c.refreshToken, client_id: c.webClientId ?? '', client_secret: c.webClientSecret ?? '' }).catch((e: ConnectError) => {
      if (e.status === 400 || e.status === 401) throw new ConnectError('The sign-in to NinjaOne for the passwords has ended. Sign in again', 403);
      throw e;
    });
    if (!got?.access_token) throw new ConnectError('The sign-in to NinjaOne for the passwords has ended. Sign in again', 403);
    if (got.refresh_token && got.refresh_token !== c.refreshToken) await keep(db, (await rowOf(db, id))!, { refreshToken: got.refresh_token });
    access.set(id, { token: got.access_token, until: Date.now() + (got.expires_in ?? 3600) * 1000 });
    return got.access_token;
  })().finally(() => asking.delete(id));
  asking.set(id, job);
  return job;
}
