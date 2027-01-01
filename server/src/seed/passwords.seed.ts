/* Slice C seed: company password records (no secret values, matching the prototype). */
import { encryptSecret } from '../slices/crypto.js';
import type { SeedContext } from './seed-database.js';
import { list, text } from './c-util.js';

export default async function seedPasswords({ db, seed, adminUserId }: SeedContext): Promise<void> {
  const ins = db.prepare('INSERT INTO passwords (id, company_id, name, username, secret, url, notes, asset_id, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const at = '2026-05-30T02:22:00';
  for (const p of list(seed.passwords)) {
    const asset = text(p.asset);
    await ins.run(text(p.id), text(p.company), text(p.name), text(p.username), encryptSecret(''), text(p.url), text(p.notes), asset || null, at, at, adminUserId);
  }
}
