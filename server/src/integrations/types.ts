/* Connector contract. Every adapter gets a ready context and returns plain objects;
   the runner upserts them into integration_objects. Nothing here writes to company records directly. */
export interface ConnectContext {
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
}

export class ConnectError extends Error {}
