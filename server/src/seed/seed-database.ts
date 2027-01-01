/* Seed entry point. Creates the first admin and runs every src/seed/*.seed.ts in name order.
   Each seeder exports `default async (ctx) => {}` and owns one table group. Modules load first,
   then every seeder runs inside one transaction. No-op when the database was set up before.
   Without `demo` only what every installation needs is created: layouts, flags, lists, a group and the settings. */
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { nowIso, newId, tx, type DB } from '../db.js';
import { eachSeq } from '../lib/seq.js';
import { loadSeed, type SeedData } from './load-seed.js';

const SEED_DIR = join(dirname(fileURLToPath(import.meta.url)));

export interface SeedContext {
  db: DB;
  seed: SeedData;
  /** The sample administrator. Use as created_by / actor. Empty without `demo`. */
  adminUserId: string;
  /** Whether sample records are wanted. */
  demo: boolean;
}

export type Seeder = (ctx: SeedContext) => Promise<void>;

const BASE = new Set(['companies.seed.ts', 'identity.seed.ts']);

export async function seedDatabase(db: DB, demo = true): Promise<boolean> {
  if (await db.prepare("SELECT 1 FROM users UNION SELECT 1 FROM settings WHERE section = 'general' LIMIT 1").get()) return false;
  const seeders: Seeder[] = [];
  for (const file of readdirSync(SEED_DIR).filter((f) => f.endsWith('.seed.ts') && (demo || BASE.has(f))).sort()) {
    const mod = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { default?: Seeder };
    if (!mod.default) throw new Error(`${file} must export default (ctx) => {}`);
    seeders.push(mod.default);
  }
  const seed = loadSeed();
  await tx(db, async () => {
    const adminUserId = demo ? newId('usr') : '';
    const now = nowIso();
    if (demo) await db.prepare('INSERT INTO users (id, email, name, role, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(adminUserId, 'admin@ariat.local', seed.user.name, 'admin', '!', now, now);
    await eachSeq(seed.flagTypes, async (f, i) => {
      await db.prepare('INSERT INTO flag_types (id, name, color, position) VALUES (?, ?, ?, ?)').run(f.id, f.name, f.color, i);
    });
    const ctx: SeedContext = { db, seed, adminUserId, demo };
    for (const s of seeders) await s(ctx);
  });
  return true;
}
