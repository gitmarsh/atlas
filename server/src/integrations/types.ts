/* Connector contract. Every adapter gets a ready context and returns plain objects;
   the runner upserts them into integration_objects. Only an adapter with `sync` writes records itself. */
import type { DB } from '../db.js';
import type { IntegrationRow } from './runner.js';

export interface ConnectContext {
  /** The connection's id. */
  id: string;
  provider: string;
  baseUrl: string;
  config: Record<string, unknown>;
  credentials: Record<string, string>;
}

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
  /** Throws an Error with a readable message when the credentials do not work. */
  test(ctx: ConnectContext): Promise<void>;
  /** Lists the objects of one provider sync. */
  pull(ctx: SyncContext, syncKey: string): Promise<PulledObject[]>;
  /** Replaces `pull` for providers whose objects must not be stored in clear. */
  sync?(db: DB, row: IntegrationRow, syncKey: string): Promise<{ fetched: number; upserted: number; note: string | null }>;
}

export class ConnectError extends Error {}
