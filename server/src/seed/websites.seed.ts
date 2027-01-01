/* Slice C seed: websites, with the monitoring fields the prototype fills in on first load. */
import type { SeedContext } from './seed-database.js';
import { list, text } from './c-util.js';

export default async function seedWebsites({ db, seed, adminUserId }: SeedContext): Promise<void> {
  const ins = db.prepare('INSERT INTO websites (id, company_id, name, notes, status, monitored_at, checked_at, domain_expires, ssl_expires, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const at = '2026-05-30T02:22:00';
  for (const w of list(seed.websites)) {
    const patched = w.id === 'web-1';
    const monitored = text(w.monitored) || null;
    await ins.run(
      text(w.id), text(w.company), text(w.name), text(w.notes),
      patched ? 'execution expired' : text(w.status),
      monitored,
      patched ? '2026-07-12T22:00:00' : null,
      patched ? '2026-08-12' : null,
      patched ? '2026-08-29' : null,
      at, at, adminUserId,
    );
  }
}
