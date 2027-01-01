/* Slice C seed: processes with their descriptions, plus the runs the prototype starts them with. */
import type { SeedContext } from './seed-database.js';
import { list, num, text } from './c-util.js';

export default async function seedProcesses({ db, seed, adminUserId }: SeedContext): Promise<void> {
  const descs = (seed.SEED_MORE.procDesc ?? {}) as Record<string, string>;
  const ins = db.prepare('INSERT INTO processes (id, company_id, name, description, tasks, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const insRun = db.prepare('INSERT INTO process_runs (id, process_id, started_at, started_by, done) VALUES (?, ?, ?, ?, ?)');
  for (const p of list(seed.processes)) {
    const id = text(p.id);
    const tasks = list(p.tasks).map((t) => ({ name: text(t.name), desc: text(t.desc), subs: Array.isArray(t.subs) ? t.subs.map(text) : [] }));
    await ins.run(id, text(p.company), text(p.name), descs[text(p.name)] ?? '', JSON.stringify(tasks), text(p.created), text(p.created), adminUserId);
    for (let i = 0; i < num(p.runs); i++) await insRun.run(`run-${id}-${i + 1}`, id, '2026-05-30T02:22:00', 'Atlas', '{}');
  }
}
