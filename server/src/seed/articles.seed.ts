/* Slice C seed: knowledge-base articles (company-scoped; the Central KB starts empty as in the prototype). */
import type { SeedContext } from './seed-database.js';
import { list, text } from './c-util.js';

export default async function seedArticles({ db, seed, adminUserId }: SeedContext): Promise<void> {
  const ins = db.prepare('INSERT INTO articles (id, company_id, name, folder, html, "public", archived, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const at = '2026-05-30T02:22:00';
  for (const a of list(seed.articles)) {
    const company = text(a.company);
    await ins.run(text(a.id), company || null, text(a.name), text(a.folder), text(a.html), a.public ? 1 : 0, a.archived ? 1 : 0, text(a.created) || at, text(a.updated) || at, adminUserId);
  }
}
