/* Admin > Alerts and Admin > Workflows. */
import { z } from 'zod';
import type { RoutePlugin } from '../app.js';
import { actionSchema, carryOut, triggerSchema, type Action, type RuleRow } from '../automation/rules.js';
import { all, newId, nowIso, one, run, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { requireAdmin } from '../identity/shared.js';
import { mapSeq } from '../lib/seq.js';
import { flushMail, mailOn } from '../mail/mailer.js';
import { logActivity } from '../records.js';

const ruleSchema = z.object({ kind: z.enum(['alert', 'workflow']), name: z.string().trim().min(1, 'Enter a name').max(120), active: z.boolean().default(true), trigger: triggerSchema, actions: z.array(actionSchema).min(1, 'Choose what should happen').max(10) });

const routes: RoutePlugin = (app, ctx) => {
  requireAdmin(app);
  const { db } = ctx;
  const out = async (r: RuleRow) => ({
    id: r.id, kind: r.kind, name: r.name, active: r.active === 1, trigger: JSON.parse(r.trigger), actions: JSON.parse(r.actions), created: r.created_at,
    runs: (await all<{ at: string; title: string; error: string }>(db, 'SELECT at, title, error FROM rule_runs WHERE rule_id = ? ORDER BY id DESC LIMIT 20', r.id)).map((x) => ({ at: x.at, title: x.title, error: x.error })),
  });
  const load = async (id: string): Promise<RuleRow> => { const r = await one<RuleRow>(db, 'SELECT * FROM rules WHERE id = ?', id); if (!r) throw ApiError.notFound('Rule'); return r; };
  const check = async (body: z.infer<typeof ruleSchema>) => {
    if (body.kind === 'alert' && body.actions.some((a) => a.do !== 'email' && a.do !== 'webhook')) throw ApiError.badRequest('An alert can only send emails and webhooks');
    if (['integration', 'account'].includes(body.trigger.event) && body.actions.some((a) => a.do !== 'email' && a.do !== 'webhook')) throw ApiError.badRequest('This event belongs to no record, so it can only send emails and webhooks');
    for (const a of body.actions as Action[]) {
      if (a.do === 'email' && !await mailOn(db)) throw ApiError.badRequest('Validation failed', { actions: 'Set up email first (Admin › Email)' });
      if (a.do === 'flag' && !await one(db, 'SELECT id FROM flag_types WHERE id = ?', a.flagTypeId)) throw ApiError.badRequest('Validation failed', { actions: 'Choose a flag' });
      if (a.do === 'label' && !await one(db, 'SELECT id FROM labels WHERE id = ?', a.labelId)) throw ApiError.badRequest('Validation failed', { actions: 'Choose a label' });
      if (a.do === 'process' && !await one(db, 'SELECT id FROM process_templates WHERE id = ?', a.templateId)) throw ApiError.badRequest('Validation failed', { actions: 'Choose a process template' });
    }
  };
  const log = async (userId: string, action: string, title: string) => logActivity(db, { actorUserId: userId, actorName: (await one<{ name: string }>(db, 'SELECT name FROM users WHERE id = ?', userId))?.name, action, title });

  app.get('/api/admin/rules', async () => ({ items: await mapSeq((await all<RuleRow>(db, 'SELECT * FROM rules ORDER BY name COLLATE NOCASE')), out) }));
  app.post('/api/admin/rules', async (req, rep) => {
    const b = parse(ruleSchema, req.body), id = newId('rule');
    await check(b);
    await run(db, 'INSERT INTO rules (id, kind, name, active, trigger, actions, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, b.kind, b.name, b.active ? 1 : 0, JSON.stringify(b.trigger), JSON.stringify(b.actions), nowIso(), req.user!.id);
    await log(req.user!.id, `created ${b.kind}`, b.name);
    return rep.code(201).send(await out(await load(id)));
  });
  app.put('/api/admin/rules/:id', async (req) => tx(db, async () => {
    const r = await load((req.params as { id: string }).id), b = parse(ruleSchema, { ...await out(r), ...(req.body as object) });
    await check(b);
    await run(db, 'UPDATE rules SET name = ?, active = ?, trigger = ?, actions = ? WHERE id = ?', b.name, b.active ? 1 : 0, JSON.stringify(b.trigger), JSON.stringify(b.actions), r.id);
    await log(req.user!.id, `updated ${r.kind}`, b.name);
    return await out(await load(r.id));
  }));
  app.delete('/api/admin/rules/:id', async (req) => tx(db, async () => {
    const r = await load((req.params as { id: string }).id);
    await run(db, 'DELETE FROM rules WHERE id = ?', r.id);
    await log(req.user!.id, `deleted ${r.kind}`, r.name);
    return { ok: true };
  }));
  /** Sends the mails and webhooks of a rule with a made-up event. */
  app.post('/api/admin/rules/:id/test', async (req) => {
    const r = await load((req.params as { id: string }).id), actions = (JSON.parse(r.actions) as Action[]).filter((a) => a.do === 'email' || a.do === 'webhook');
    if (!actions.length) throw ApiError.badRequest('This workflow sends no email or webhook, so there is nothing to test');
    await carryOut(db, { ...r, actions: JSON.stringify(actions) }, [{ event: 'record', title: 'Test', text: 'This is a test, nothing happened', type: null, id: null, companyId: null }]);
    void flushMail(db).catch((e: Error) => console.error('Mail:', e.message));
    const last = (await out(await load(r.id))).runs[0]!;
    if (last.error) throw ApiError.badRequest(last.error);
    return { ok: true };
  });
};

export default routes;
