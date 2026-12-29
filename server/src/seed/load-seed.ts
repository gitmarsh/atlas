/* Reads window.SEED / window.SEED_MORE from the prototype's assets/data*.js. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export interface SeedData {
  user: { name: string; short: string; first: string; role: string };
  instance: string;
  flagTypes: { id: string; name: string; color: string }[];
  companies: Record<string, unknown>[];
  layouts: { id: string; name: string; icon: string; desc: string; cols: string[] }[];
  assets: Record<string, unknown>[];
  passwords: Record<string, unknown>[];
  articles: Record<string, unknown>[];
  processes: Record<string, unknown>[];
  websites: Record<string, unknown>[];
  networks: Record<string, unknown>[];
  racks: Record<string, unknown>[];
  photos: Record<string, unknown>[];
  expirations: Record<string, unknown>[];
  flags: Record<string, unknown>[];
  recents: Record<string, unknown>[];
  activity: Record<string, unknown>[];
  integrations: Record<string, unknown>[];
  users: Record<string, unknown>[];
  SEED_MORE: Record<string, unknown>;
  [key: string]: unknown;
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function loadSeed(): SeedData {
  const sandbox: { window: Record<string, unknown> } = { window: {} };
  vm.createContext(sandbox);
  for (const f of ['data.js', 'data-more.js']) {
    vm.runInContext(readFileSync(resolve(ROOT, 'assets', f), 'utf8'), sandbox, { filename: f });
  }
  const w = sandbox.window as Record<string, unknown>;
  return { ...(w.SEED as Record<string, unknown>), SEED_MORE: w.SEED_MORE } as SeedData;
}
