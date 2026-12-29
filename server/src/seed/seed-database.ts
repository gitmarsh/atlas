/* Seed entry point. Creates the first admin and runs every src/seed/*.seed.ts in name order.
   Each seeder exports `default (ctx) => void` and owns one table group. Modules load first,
   then every seeder runs inside one transaction. No-op when a user already exists. */
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { nowIso, newId, tx, type DB } from '../db.js';
import { loadSeed, type SeedData } from './load-seed.js';

const SEED_DIR = join(dirname(fileURLToPath(import.meta.url)));

export interface SeedContext {
  db: DB;
  seed: SeedData;
  /** The seeded super admin (Marshall Hearn). Use as created_by / actor. */
  adminUserId: string;
}

export type Seeder = (ctx: SeedContext) => void;

export async function seedDatabase(db: DB): Promise<boolean> {
  const hasUsers = (db.prepare('SELECT 1 FROM users LIMIT 1').get() as { 1: number } | undefined) !== undefined;
  if (hasUsers) return false;
  const seeders: Seeder[] = [];
  for (const file of readdirSync(SEED_DIR).filter((f) => f.endsWith('.seed.ts')).sort()) {
    const mod = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { default?: Seeder };
    if (!mod.default) throw new Error(`${file} must export default (ctx) => {}`);
    seeders.push(mod.default);
  }
  const seed = loadSeed();
  tx(db, () => {
    const adminUserId = newId('usr');
    const now = nowIso();
    db.prepare('INSERT INTO users (id, email, name, role, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(adminUserId, 'admin@ariat.local', seed.user.name, 'admin', '!', now, now);
    seed.flagTypes.forEach((f, i) => {
      db.prepare('INSERT INTO flag_types (id, name, color, position) VALUES (?, ?, ?, ?)').run(f.id, f.name, f.color, i);
    });
    const ctx: SeedContext = { db, seed, adminUserId };
    for (const s of seeders) s(ctx);
  });
  return true;
}
