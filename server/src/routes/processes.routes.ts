/* Processes (slice C): checklist templates per company, plus tracked runs of them.
   Shape follows seed.processes / syncProcess in app-more.js: tasks[{name, desc, subs[]}], runs (count), complete (%). */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { mapSeq } from '../lib/seq.js';
import { mailOn, publicUrl, queueMail } from '../mail/mailer.js';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { newId, nowIso, tx, all, one } from '../db.js';
import { ApiError, parse, refuseStale } from '../http.js';
import { removeRecordMeta } from '../records.js';
import { companyName, creatorName, log, meta, requireCompany, params, query } from '../slices/shared.js';

interface Task { name: string; desc: string; subs: string[] }
interface ProcessRow { id: string; company_id: string; name: string; description: string; tasks: string; created_at: string; updated_at: string; created_by: string | null }
interface RunRow { id: string; process_id: string; started_at: string; started_by: string; done: string; assignee_id: string | null; due: string | null }

const taskSchema = z.object({
  name: z.string().trim().min(1, 'Task name is required').max(200, 'Keep it under 200 characters'),
  desc: z.string().trim().max(2000, 'Keep it under 2000 characters').default(''),
  subs: z.array(z.string().trim().min(1).max(500, 'Keep it under 500 characters')).default([]),
});
/** Where each subtask stood before the edit ("0.2"), or nothing for a new one, so that ticks in runs move with their subtask. */
const wasSchema = z.array(z.array(z.string().max(12)));
export const processSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200, 'Keep it under 200 characters'),
  desc: z.string().trim().max(5000, 'Keep it under 5000 characters').default(''),
  tasks: z.array(taskSchema).max(200, 'Too many tasks').default([]),
});

function parseTasks(json: string): Task[] {
  const parsed = JSON.parse(json) as unknown;
  return Array.isArray(parsed) ? (parsed as Task[]) : [];
}
function parseDone(json: string): Record<string, boolean> {
  try {
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function subCount(tasks: Task[]): number {
  return tasks.reduce((n, t) => n + t.subs.length, 0);
}
function validKeys(tasks: Task[]): Set<string> {
  const keys = new Set<string>();
  tasks.forEach((t, i) => t.subs.forEach((_s, j) => keys.add(`${i}.${j}`)));
  return keys;
}
/** Number of existing subtasks ticked in a run. */
function doneCount(tasks: Task[], done: Record<string, boolean>): number {
  const keys = validKeys(tasks);
  return Object.keys(done).filter((k) => done[k] && keys.has(k)).length;
}

async function present(db: RequestContext['db'], r: ProcessRow, withCompany: boolean) {
  const tasks = parseTasks(r.tasks);
  const runs = await db.prepare('SELECT done FROM process_runs WHERE process_id = ?').all(r.id) as { done: string }[];
  const total = subCount(tasks);
  const complete = runs.filter((run) => total > 0 && doneCount(tasks, parseDone(run.done)) >= total).length;
  return {
    id: r.id,
    company: r.company_id,
    name: r.name,
    desc: r.description,
    tasks,
    runs: runs.length,
    complete: runs.length ? Math.round((complete / runs.length) * 100) : 0,
    ...(withCompany ? { companyName: await companyName(db, r.company_id) } : {}),
    ...meta(r, await creatorName(db, r.created_by)),
  };
}

function presentRun(tasks: Task[], run: RunRow) {
  const total = subCount(tasks);
  const d = doneCount(tasks, parseDone(run.done));
  return {
    id: run.id,
    assignee: run.assignee_id,
    due: run.due,
    process: run.process_id,
    started: run.started_at,
    by: run.started_by,
    done: parseDone(run.done),
    completed: d,
    total,
    percent: total ? Math.round((d / total) * 100) : 0,
  };
}

async function load(db: RequestContext['db'], id: string): Promise<ProcessRow> {
  const row = await db.prepare('SELECT * FROM processes WHERE id = ?').get(id) as ProcessRow | undefined;
  if (!row) throw ApiError.notFound('Process');
  return row;
}
async function loadRun(db: RequestContext['db'], processId: string, runId: string): Promise<RunRow> {
  const row = await db.prepare('SELECT * FROM process_runs WHERE id = ? AND process_id = ?').get(runId, processId) as RunRow | undefined;
  if (!row) throw ApiError.notFound('Run');
  return row;
}

const tickSchema = z.object({
  taskKey: z.union([z.string().trim().min(1, 'taskKey is required'), z.number().int().nonnegative()]).transform(String),
  subKey: z.union([z.number().int().nonnegative(), z.string().trim().min(1)]).optional(),
  done: z.boolean(),
});

const processes: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx;

  app.get('/api/companies/:cid/processes', async (req) => {
    const company = await requireCompany(db, params(req).cid);
    const rows = await all<ProcessRow>(db, 'SELECT * FROM processes WHERE archived_at IS NULL AND company_id = ? ORDER BY name COLLATE NOCASE', company.id);
    return { items: await mapSeq(rows, (r) => present(db, r, false)) };
  });

  app.post('/api/companies/:cid/processes', async (req, reply) => {
    const company = await requireCompany(db, params(req).cid);
    const body = parse(processSchema, req.body);
    const id = newId('pr');
    const now = nowIso();
    const row: ProcessRow = {
      id,
      company_id: company.id,
      name: body.name,
      description: body.desc,
      tasks: JSON.stringify(body.tasks),
      created_at: now,
      updated_at: now,
      created_by: req.user!.id,
    };
    await tx(db, async () => {
      await db.prepare('INSERT INTO processes (id, company_id, name, description, tasks, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(row.id, row.company_id, row.name, row.description, row.tasks, row.created_at, row.updated_at, row.created_by);
      await log(db, req, { action: 'created', title: row.name, record: { type: 'process', id }, companyId: company.id });
    });
    return reply.code(201).send(await present(db, row, false));
  });

  app.get('/api/global/process-completion', async () => {
    const rows = await all<ProcessRow>(db, 'SELECT * FROM processes WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE');
    return { items: await mapSeq(rows, (r) => present(db, r, true)) };
  });

  app.get('/api/processes/:id', async (req) => present(db, await load(db, params(req).id), true));

  app.put('/api/processes/:id', async (req) => tx(db, async () => {
    const body = parse(processSchema.partial().extend({ was: wasSchema.optional(), seen: z.array(taskSchema).optional() }), req.body);
    const row = await load(db, params(req).id);
    if (body.tasks) refuseStale('tasks', body.seen && JSON.stringify(body.seen), JSON.stringify(z.array(taskSchema).parse(parseTasks(row.tasks))), JSON.stringify(body.tasks));
    const next: ProcessRow = {
      ...row,
      name: body.name ?? row.name,
      description: body.desc ?? row.description,
      tasks: body.tasks ? JSON.stringify(body.tasks) : row.tasks,
      updated_at: nowIso(),
    };
    await db.prepare('UPDATE processes SET name = ?, description = ?, tasks = ?, updated_at = ? WHERE id = ?')
      .run(next.name, next.description, next.tasks, next.updated_at, next.id);
    if (body.tasks && body.was) for (const run of await all<RunRow>(db, 'SELECT * FROM process_runs WHERE process_id = ?', next.id)) {
      const old = parseDone(run.done), done = Object.fromEntries(body.tasks.flatMap((t, i) => t.subs.map((_, j) => [`${i}.${j}`, old[body.was![i]?.[j] ?? '']] as const)).filter(([, ticked]) => ticked));
      await db.prepare('UPDATE process_runs SET done = ? WHERE id = ?').run(JSON.stringify(done), run.id);
    }
    await log(db, req, { action: 'updated', title: next.name, record: { type: 'process', id: next.id }, companyId: next.company_id });
    return await present(db, next, true);
  }));

  app.delete('/api/processes/:id', async (req) => tx(db, async () => {
    const row = await load(db, params(req).id);
    await db.prepare('DELETE FROM processes WHERE id = ?').run(row.id);
    await removeRecordMeta(db, 'process', row.id);
    await log(db, req, { action: 'deleted', title: row.name, record: { type: 'process', id: row.id }, companyId: row.company_id });
    return { ok: true };
  }));

  /* ---- runs ---- */

  app.get('/api/processes/:id/runs', async (req) => {
    const row = await load(db, params(req).id);
    const tasks = parseTasks(row.tasks);
    const runs = await all<RunRow>(db, 'SELECT * FROM process_runs WHERE process_id = ? ORDER BY started_at DESC', row.id);
    return { items: runs.map((run) => presentRun(tasks, run)) };
  });

  /** Who does it and until when. */
  const plan = async (req: FastifyRequest): Promise<Pick<RunRow, 'assignee_id' | 'due'>> => {
    const body = parse(z.object({ assigneeId: z.string().nullable().default(null), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-08-12').nullable().default(null) }), req.body ?? {});
    if (body.assigneeId && !await one(db, 'SELECT id FROM users WHERE id = ?', body.assigneeId)) throw ApiError.badRequest('Validation failed', { assigneeId: 'Unknown user' });
    return { assignee_id: body.assigneeId, due: body.due };
  };
  /** A mail to the person who got the work, unless they gave it to themselves. */
  const tell = async (req: FastifyRequest, row: ProcessRow, run: RunRow): Promise<void> => {
    const to = run.assignee_id && run.assignee_id !== req.user!.id && await mailOn(db) ? await one<{ email: string; name: string }>(db, 'SELECT email, name FROM users WHERE id = ?', run.assignee_id) : null;
    if (to) await queueMail(db, { to: [to.email], subject: `Assigned to you: ${row.name}`, text: `Hello ${to.name},\n\n${req.user!.name} assigned “${row.name}” for ${await companyName(db, row.company_id)} to you${run.due ? `, due ${run.due}` : ''}.`, ...(await publicUrl(db) ? { action: { label: 'Open in Atlas', url: `${await publicUrl(db)}/#/processes/${row.id}` } } : {}) });
  };

  app.post('/api/processes/:id/runs', async (req, reply) => {
    const row = await load(db, params(req).id);
    const tasks = parseTasks(row.tasks);
    const id = newId('run');
    const run: RunRow = { id, process_id: row.id, started_at: nowIso(), started_by: req.user!.name, done: '{}', ...await plan(req) };
    await tx(db, async () => {
      await db.prepare('INSERT INTO process_runs (id, process_id, started_at, started_by, done, assignee_id, due) VALUES (?, ?, ?, ?, ?, ?, ?)').run(run.id, run.process_id, run.started_at, run.started_by, run.done, run.assignee_id, run.due);
      await db.prepare('UPDATE processes SET updated_at = ? WHERE id = ?').run(run.started_at, row.id);
      await log(db, req, { action: 'started a run of', title: row.name, record: { type: 'process', id: row.id }, companyId: row.company_id });
    });
    await tell(req, row, run);
    return reply.code(201).send(presentRun(tasks, run));
  });

  app.put('/api/processes/:id/runs/:runId', async (req) => tx(db, async () => {
    const row = await load(db, params(req).id), before = await loadRun(db, row.id, params(req).runId), run: RunRow = { ...before, ...await plan(req) };
    await db.prepare('UPDATE process_runs SET assignee_id = ?, due = ? WHERE id = ?').run(run.assignee_id, run.due, run.id);
    await log(db, req, { action: 'planned a run of', title: row.name, record: { type: 'process', id: row.id }, companyId: row.company_id });
    if (run.assignee_id !== before.assignee_id) await tell(req, row, run);
    return presentRun(parseTasks(row.tasks), run);
  }));

  app.post('/api/processes/:id/runs/:runId/tasks', async (req) => tx(db, async () => {
    const row = await load(db, params(req).id);
    const tasks = parseTasks(row.tasks);
    const run = await loadRun(db, row.id, params(req).runId);
    const body = parse(tickSchema, req.body);
    const [taskStr, subFromKey] = body.taskKey.split('.');
    const taskIndex = Number(taskStr);
    const task = tasks[taskIndex];
    if (!task || !Number.isInteger(taskIndex)) throw ApiError.badRequest('Validation failed', { taskKey: 'No such task in this process' });
    const subRaw = body.subKey !== undefined ? String(body.subKey) : subFromKey;
    const subIndex = subRaw === undefined || subRaw === '' ? null : Number(subRaw);
    if (subIndex !== null && (!Number.isInteger(subIndex) || !task.subs[subIndex])) {
      throw ApiError.badRequest('Validation failed', { subKey: 'No such subtask in this task' });
    }
    const done = parseDone(run.done);
    if (subIndex === null) {
      task.subs.forEach((_s, j) => { const k = `${taskIndex}.${j}`; if (body.done) done[k] = true; else delete done[k]; });
    } else {
      const k = `${taskIndex}.${subIndex}`;
      if (body.done) done[k] = true; else delete done[k];
    }
    // Drop stale keys so the stored map only names subtasks that still exist.
    const keys = validKeys(tasks);
    const cleaned: Record<string, boolean> = {};
    for (const k of Object.keys(done)) if (keys.has(k) && done[k]) cleaned[k] = true;
    await db.prepare('UPDATE process_runs SET done = ? WHERE id = ?').run(JSON.stringify(cleaned), run.id);
    await log(db, req, { action: body.done ? 'completed a task in a run of' : 'reopened a task in a run of', title: row.name, record: { type: 'process', id: row.id }, companyId: row.company_id });
    run.done = JSON.stringify(cleaned);
    return presentRun(tasks, run);
  }));

  app.delete('/api/processes/:id/runs/:runId', async (req) => tx(db, async () => {
    const row = await load(db, params(req).id);
    const run = await loadRun(db, row.id, params(req).runId);
    await db.prepare('DELETE FROM process_runs WHERE id = ?').run(run.id);
    await db.prepare('UPDATE processes SET updated_at = ? WHERE id = ?').run(nowIso(), row.id);
    await log(db, req, { action: 'deleted a run of', title: row.name, record: { type: 'process', id: row.id }, companyId: row.company_id });
    return { ok: true };
  }));
};

export default processes;
