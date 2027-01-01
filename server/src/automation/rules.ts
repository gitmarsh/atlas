/* Alerts and workflows. What happens in Atlas is read from the activity log, so every change counts, whoever or
   whatever made it. Dates, failed connections and leaked passwords are looked up on each round. */
import { z } from 'zod';
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { filterSeq, mapSeq } from '../lib/seq.js';
import { publicUrl, queueMail } from '../mail/mailer.js';
import { logActivity, RECORD_TABLES, type RecordType } from '../records.js';

export const EVENTS = ['record', 'account', 'expiration', 'website', 'integration', 'leaked'] as const;
const address = z.string().trim().toLowerCase().email('Enter valid email addresses').max(254);

export const triggerSchema = z.object({
  event: z.enum(EVENTS),
  /** For `record`: which kinds of records and what happened to them. Empty means any. */
  types: z.array(z.string().max(40)).max(20).default([]),
  actions: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  layoutIds: z.array(z.string()).max(200).default([]),
  /** Empty: all clients. */
  clientIds: z.array(z.string()).max(5000).default([]),
  /** Words the name has to contain. */
  words: z.string().trim().max(200).default(''),
  /** For `expiration`: how many days ahead. */
  days: z.array(z.number().int().min(0).max(730)).max(10).default([30, 7, 1]),
  /** For `website`. */
  states: z.array(z.enum(['down', 'up'])).default(['down', 'up']),
});
export const actionSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('email'), to: z.array(address).min(1, 'Enter at least one address').max(50) }),
  z.object({ do: z.literal('webhook'), url: z.string().trim().url('Enter the address of the webhook').max(2000).refine((u) => /^https?:\/\//.test(u), 'Enter the address of the webhook') }),
  z.object({ do: z.literal('flag'), flagTypeId: z.string().min(1, 'Choose a flag'), text: z.string().trim().max(500).default('') }),
  z.object({ do: z.literal('label'), labelId: z.string().min(1, 'Choose a label') }),
  z.object({ do: z.literal('process'), templateId: z.string().min(1, 'Choose a process template') }),
]);
export type Trigger = z.infer<typeof triggerSchema>;
export type Action = z.infer<typeof actionSchema>;
export interface RuleRow { id: string; kind: 'alert' | 'workflow'; name: string; active: number; trigger: string; actions: string; created_at: string; created_by: string | null }

export interface AtlasEvent {
  event: Trigger['event'];
  /** The same thing twice has the same key; undefined when every occurrence counts. */
  key?: string;
  title: string;
  /** A sentence without the title: "Dana updated" … */
  text: string;
  type: string | null;
  id: string | null;
  companyId: string | null;
  action?: string;
  days?: number;
  /** When it happened, for things from the log: a rule looks only at what comes after it was made. */
  at?: string;
}

const HREF: Record<string, string> = { company: '#/c/', asset: '#/a/', password: '#/passwords/', article: '#/kba/', process: '#/processes/', website: '#/websites/', network: '#/networks/', rack: '#/racks/', script: '#/scripts/', ai: '#/ai/' };
export const linkTo = async (db: DB, e: AtlasEvent) => (e.type && e.id && HREF[e.type] && await publicUrl(db) ? `${await publicUrl(db)}/${HREF[e.type]}${e.id}` : '');
const clientName = async (db: DB, id: string | null) => (id ? (await one<{ name: string }>(db, 'SELECT name FROM companies WHERE id = ?', id))?.name ?? '' : '');

export async function matches(db: DB, t: Trigger, e: AtlasEvent): Promise<boolean> {
  if (t.event !== e.event) return false;
  if (t.clientIds.length && !(e.companyId && t.clientIds.includes(e.companyId))) return false;
  if (t.words && !e.title.toLowerCase().includes(t.words.toLowerCase())) return false;
  if (e.event === 'record' || e.event === 'account') {
    if (t.types.length && !(e.type && t.types.includes(e.type))) return false;
    if (t.actions.length && !t.actions.some((a) => e.action === a || (a.endsWith('*') && e.action?.startsWith(a.slice(0, -1))))) return false;
  }
  if (e.event === 'website' && !t.states.includes(e.action === 'went down' ? 'down' : 'up')) return false;
  if (t.layoutIds.length) {
    const layout = e.type === 'asset' ? (await one<{ layout_id: string }>(db, 'SELECT layout_id FROM assets WHERE id = ?', e.id))?.layout_id : undefined;
    if (!layout || !t.layoutIds.includes(layout)) return false;
  }
  return true;
}

/* ---------- where events come from ---------- */

/** Made by a workflow: it must not set off another one, or two of them could chase each other for ever. */
const BY_WORKFLOW = 'Workflow: ';
export const MONITOR = 'Monitoring';

interface LogRow { n: number; created_at: string; actor_name: string; action: string; title: string; record_type: string | null; record_id: string | null; company_id: string | null }
async function fromLog(db: DB): Promise<AtlasEvent[]> {
  const last = await one<{ value: string }>(db, "SELECT value FROM settings WHERE section = 'automation'");
  const newest = (await one<{ n: number | null }>(db, 'SELECT MAX(seq) n FROM activity_log'))!.n ?? 0;
  const cursor = last ? (JSON.parse(last.value) as { cursor: number }).cursor : newest; // migration 124 set the start
  const rows = await all<LogRow>(db, 'SELECT seq n, actor_name, action, title, record_type, record_id, company_id, created_at FROM activity_log WHERE seq > ? ORDER BY seq LIMIT 1000', cursor);
  const next = rows.length ? rows[rows.length - 1]!.n : cursor;
  if (!last || next !== cursor) await run(db, "INSERT INTO settings (section, value, updated_at) VALUES ('automation', ?, ?) ON CONFLICT(section) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", JSON.stringify({ cursor: next }), nowIso());
  return rows.filter((r) => !r.actor_name.startsWith(BY_WORKFLOW)).map((r) => ({
    event: r.actor_name === MONITOR ? 'website' : r.record_type ? 'record' : 'account', title: r.title, text: r.actor_name === MONITOR ? r.action : `${r.actor_name} ${r.action}`,
    type: r.record_type, id: r.record_id, companyId: r.record_type === 'company' ? r.record_id : r.company_id, action: r.action, at: r.created_at,
  }));
}

const DAY = 86400e3;
export async function expirations(db: DB): Promise<{ type: 'asset' | 'website'; id: string; name: string; companyId: string | null; label: string; date: string }[]> {
  return [
    ...(await all<{ id: string; name: string; companyId: string | null; label: string; date: string }>(db, 'SELECT a.id, a.name, a.company_id AS "companyId", f.label, f.expiry_date AS date FROM asset_fields f JOIN assets a ON a.id = f.asset_id WHERE f.expiry_date IS NOT NULL AND a.archived_at IS NULL')).map((x) => ({ type: 'asset' as const, ...x })),
    ...(await all<{ id: string; name: string; companyId: string; domain: string | null; ssl: string | null }>(db, 'SELECT id, name, company_id AS "companyId", domain_expires AS domain, ssl_expires AS ssl FROM websites WHERE archived_at IS NULL')).flatMap((w) =>
      ([['Domain', w.domain], ['SSL certificate', w.ssl]] as const).filter(([, d]) => d).map(([label, date]) => ({ type: 'website' as const, id: w.id, name: w.name, companyId: w.companyId, label, date: date! }))),
  ];
}
async function fromDates(db: DB, now: number): Promise<AtlasEvent[]> {
  const today = Date.parse(new Date(now).toISOString().slice(0, 10));
  return (await expirations(db)).map((x) => ({ x, days: Math.round((Date.parse(x.date) - today) / DAY) })).filter((e) => e.days >= 0 && e.days <= 730).map(({ x, days }) => ({
    event: 'expiration', key: `${x.type}:${x.id}:${x.label}:${x.date}`, title: x.name, text: `${x.label} ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`} (${x.date})`, type: x.type, id: x.id, companyId: x.companyId, days,
  }));
}
async function fromConnections(db: DB): Promise<AtlasEvent[]> {
  // The first failure after a success; the ones that follow are the same trouble.
  return (await all<{ id: string; name: string; error: string | null; before: string | null }>(db, `SELECT r.id, i.name, r.error, (SELECT status FROM integration_runs p WHERE p.integration_id = r.integration_id AND p.started_at < r.started_at ORDER BY p.started_at DESC LIMIT 1) AS before
    FROM integration_runs r JOIN integrations i ON i.id = r.integration_id WHERE r.status = 'error' AND r.started_at > ?`, new Date(Date.now() - 2 * DAY).toISOString()))
    .filter((r) => r.before !== 'error').map((r) => ({ event: 'integration', key: r.id, title: r.name, text: `The connection failed: ${r.error ?? 'unknown error'}`, type: null, id: null, companyId: null }));
}
async function fromLeaks(db: DB): Promise<AtlasEvent[]> {
  return (await all<{ id: string; name: string; company_id: string; pwned_count: number; password_changed_at: string | null }>(db, 'SELECT id, name, company_id, pwned_count, password_changed_at FROM passwords WHERE pwned_count > 0 AND archived_at IS NULL'))
    .map((p) => ({ event: 'leaked', key: `${p.id}:${p.password_changed_at ?? ''}`, title: p.name, text: `This password was seen ${p.pwned_count} times in known leaks`, type: 'password', id: p.id, companyId: p.company_id }));
}

/* ---------- what follows ---------- */

const lineOf = async (db: DB, e: AtlasEvent) => { const c = await clientName(db, e.companyId); return `${e.title}${c && c !== e.title ? ` (${c})` : ''}: ${e.text}`; };

async function webhook(db: DB, url: string, rule: RuleRow, events: AtlasEvent[]): Promise<void> {
  const text = `${rule.name}\n${(await mapSeq(events, async (e) => `• ${await lineOf(db, e)}${await linkTo(db, e) ? ` ${await linkTo(db, e)}` : ''}`)).join('\n')}`;
  // Teams workflows take adaptive cards; Slack, Mattermost, Google Chat and most others take {text}.
  const teams = /logic\.azure\.com|powerplatform\.com|powerautomate\.com/i.test(new URL(url).hostname);
  const body = teams
    ? { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4', body: [{ type: 'TextBlock', weight: 'bolder', text: rule.name, wrap: true }, ...await mapSeq(events, async (e) => ({ type: 'TextBlock', text: await lineOf(db, e), wrap: true }))] } }] }
    : { text, rule: rule.name, events: await mapSeq(events, async (e) => ({ event: e.event, title: e.title, text: e.text, client: await clientName(db, e.companyId), type: e.type, id: e.id, url: await linkTo(db, e) })) };
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`The webhook answered ${res.status}`);
}

async function onRecord(db: DB, rule: RuleRow, a: Extract<Action, { do: 'flag' | 'label' | 'process' }>, e: AtlasEvent): Promise<void> {
  const actor = { actorName: `${BY_WORKFLOW}${rule.name}` }, now = nowIso();
  if (a.do === 'process') {
    const tpl = await one<{ name: string; description: string; tasks: string }>(db, 'SELECT * FROM process_templates WHERE id = ?', a.templateId);
    if (!tpl) throw new Error('The process template was deleted');
    if (!e.companyId || !await clientName(db, e.companyId)) throw new Error('This event belongs to no client, so no process can start');
    const id = newId('proc'), name = `${tpl.name}: ${e.title}`.slice(0, 200);
    await run(db, 'INSERT INTO processes (id, company_id, name, description, tasks, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)', id, e.companyId, name, tpl.description, tpl.tasks, now, now);
    await run(db, 'INSERT INTO process_runs (id, process_id, started_at, started_by, done) VALUES (?, ?, ?, ?, ?)', newId('run'), id, now, rule.name, '{}');
    await logActivity(db, { ...actor, action: 'started a run of', title: name, record: { type: 'process', id }, companyId: e.companyId });
    return;
  }
  const table = e.type ? RECORD_TABLES[e.type as RecordType] : undefined;
  if (!table || !await one(db, `SELECT id FROM ${table} WHERE id = ?`, e.id)) throw new Error('The record no longer exists');
  const record = { type: e.type as RecordType, id: e.id! };
  if (a.do === 'flag') {
    if (!await one(db, 'SELECT id FROM flag_types WHERE id = ?', a.flagTypeId)) throw new Error('The flag was deleted');
    if (await one(db, 'SELECT id FROM flags WHERE record_type = ? AND record_id = ? AND flag_type_id = ?', record.type, record.id, a.flagTypeId)) return;
    await run(db, 'INSERT INTO flags (id, record_type, record_id, flag_type_id, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newId('flg'), record.type, record.id, a.flagTypeId, a.text || e.text, rule.name, now);
    await logActivity(db, { ...actor, action: 'flagged', title: e.title, record, companyId: e.companyId });
  } else {
    if (!await one(db, 'SELECT id FROM labels WHERE id = ?', a.labelId)) throw new Error('The label was deleted');
    await run(db, 'INSERT INTO record_labels (label_id, record_type, record_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', a.labelId, record.type, record.id);
    await logActivity(db, { ...actor, action: 'labelled', title: e.title, record, companyId: e.companyId });
  }
}

/** Carries out a rule for the events of one round. A mail or webhook gets them together, up to fifty. */
export async function carryOut(db: DB, rule: RuleRow, events: AtlasEvent[]): Promise<void> {
  const errors: string[] = [];
  for (const a of JSON.parse(rule.actions) as Action[]) {
    try {
      if (a.do === 'email') {
        const shown = events.slice(0, 50), more = events.length - shown.length, link = events.length === 1 ? await linkTo(db, events[0]!) : '';
        await queueMail(db, { to: a.to, subject: events.length === 1 ? `${rule.name}: ${events[0]!.title}` : `${rule.name}: ${events.length} items`, text: `${(await mapSeq(shown, async (e) => `${await lineOf(db, e)}${!link && await linkTo(db, e) ? `\n${await linkTo(db, e)}` : ''}`)).join('\n\n')}${more > 0 ? `\n\nand ${more} more` : ''}`, ...(link ? { action: { label: 'Open in Atlas', url: link } } : {}) });
      } else if (a.do === 'webhook') await webhook(db, a.url, rule, events.slice(0, 50));
      else for (const e of events) await tx(db, () => onRecord(db, rule, a, e));
    } catch (e) { errors.push((e as Error).message); }
  }
  const title = events.length === 1 ? events[0]!.title : `${events[0]!.title} and ${events.length - 1} more`;
  await run(db, 'INSERT INTO rule_runs (rule_id, at, title, error) VALUES (?, ?, ?, ?)', rule.id, nowIso(), title, errors.join('; ').slice(0, 500));
  await run(db, 'DELETE FROM rule_runs WHERE rule_id = ? AND id NOT IN (SELECT id FROM rule_runs WHERE rule_id = ? ORDER BY id DESC LIMIT 50)', rule.id, rule.id);
}

/** One round over all rules. Returns how many of them had something to do. */
export async function runRules(db: DB, now = Date.now()): Promise<number> {
  const log = await fromLog(db), rules = await all<RuleRow>(db, 'SELECT * FROM rules WHERE active = 1 ORDER BY created_at, id');
  if (!rules.length) return 0;
  const parsed = rules.map((rule) => ({ rule, t: triggerSchema.parse(JSON.parse(rule.trigger)) })), wanted = new Set(parsed.map((p) => p.t.event));
  const events = [...log, ...(wanted.has('expiration') ? await fromDates(db, now) : []), ...(wanted.has('integration') ? await fromConnections(db) : []), ...(wanted.has('leaked') ? await fromLeaks(db) : [])];
  let busy = 0;
  for (const { rule, t } of parsed) {
    const due = await filterSeq(await filterSeq(events, async (e) => await matches(db, t, e)), async (e) => {
      if (!e.key) return !e.at || e.at >= rule.created_at;
      // Of several day marks the nearest one counts: a date found five days ahead is not announced for 30, too.
      const mark = e.event === 'expiration' ? [...t.days].sort((a, b) => a - b).find((d) => e.days! <= d) : undefined;
      if (e.event === 'expiration' && mark === undefined) return false;
      return await run(db, 'INSERT INTO rule_seen (rule_id, key) VALUES (?, ?) ON CONFLICT DO NOTHING', rule.id, mark === undefined ? e.key : `${e.key}:${mark}`) > 0;
    });
    if (!due.length) continue;
    busy++;
    await carryOut(db, rule, due);
  }
  return busy;
}
