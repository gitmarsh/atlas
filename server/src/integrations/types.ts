/* Connector contract. Every adapter gets a ready context and returns plain objects;
   the runner upserts them into integration_objects. Only an adapter with `sync` writes records itself. */
import type { DB } from '../db.js';
import { ApiError } from '../http.js';
import type { IntegrationRow } from './runner.js';

export interface ConnectContext {
  /** The connection's id. */
  id: string;
  provider: string;
  baseUrl: string;
  config: Record<string, unknown>;
  credentials: Record<string, string>;
}

/** Where links lead: the address people sign in at, when it is not the one the API answers at. */
export const linkOrigin = (ctx: ConnectContext) => new URL(String(ctx.config.webUrl || ctx.baseUrl)).origin;

export interface PulledObject {
  kind: string;
  externalId: string;
  name: string;
  data: Record<string, unknown>;
}

export interface SyncContext extends ConnectContext {
  /** When set, only this sync key runs. */
  only?: string;
}

export interface Adapter {
  /** Throws an Error with a readable message when the credentials do not work. May say more than "Connected". */
  test(ctx: ConnectContext): Promise<void | string>;
  /** Lists the objects of one provider sync. */
  pull(ctx: SyncContext, syncKey: string): Promise<PulledObject[]>;
  /** Writes records itself instead of storing raw objects; null hands this sync key back to `pull`. */
  sync?(db: DB, row: IntegrationRow, syncKey: string): Promise<{ fetched: number; upserted: number; note: string | null } | null>;
}

export class ConnectError extends Error {
  /** `status` is the provider's HTTP status, when it answered at all. */
  constructor(message: string, public status?: number) { super(message); }
}
/** A provider's trouble, as an answer to the person who asked. */
export function asProblem(e: unknown): never {
  if (e instanceof ConnectError) throw new ApiError(502, 'provider', e.message);
  throw e;
}
