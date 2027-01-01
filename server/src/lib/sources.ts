/* Values that come from the documentation: the parameters of scripts and prompts, and the keys of AI connections and
   models. A record keeps where a value comes from ("the password Domain admin of the client"), never a secret itself.
   The value is looked up when somebody uses it, with that person's rights, and use of a secret goes to the activity log. */
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { SessionUser } from '../auth.js';
import { all, one, run, tx, type DB } from '../db.js';
import { ApiError } from '../http.js';
import { passwordAccess } from '../identity/access.js';
import { mapSeq } from '../lib/seq.js';
import { logActivity, type RecordType } from '../records.js';
import { fieldsOf } from '../routes/asset-layouts.routes.js';
import { assetFields } from '../routes/assets.routes.js';
import { decryptSecret } from '../slices/crypto.js';
import { otpCode, parseOtp } from '../slices/totp.js';
import { plainText } from './asset-fields.js';
import { findSecrets } from './script-secrets.js';
import { fieldFor } from '../integrations/password-fields.js';
import { BLANK, commandLine, insertValues, Refused, type Problem, type Syntax, type Value } from './insert.js';

const id = z.string().min(1).max(100).optional(), name = z.string().trim().max(200).optional();
export const CLIENT_FIELDS = { name: 'Name', nickname: 'Nickname', id_number: 'ID number', address: 'Address', address2: 'Address line 2', city: 'City', state: 'State', zip: 'ZIP', country: 'Country', phone: 'Phone', fax: 'Fax', website: 'Website' } as const;
export const NETWORK_FIELDS = { cidr: 'Range', name: 'Name', vlan: 'VLAN', description: 'Description' } as const;
export const PASSWORD_PARTS = { password: 'Password', username: 'User name', url: 'Address', otp: 'One-time code' } as const;
const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
/** A record by its id, or by its name at whichever client the script is used for. */
export const sourceSchema = z.discriminatedUnion('from', [
  z.object({ from: z.literal('text'), text: z.string().max(4000) }),
  z.object({ from: z.literal('client'), field: z.enum(keys(CLIENT_FIELDS)) }),
  z.object({ from: z.literal('password'), id, name, part: z.enum(keys(PASSWORD_PARTS)).default('password') }),
  z.object({ from: z.literal('asset'), id, name, layout: z.string().max(100).optional(), field: z.string().max(200).default('') }),
  z.object({ from: z.literal('network'), id, name, field: z.enum(keys(NETWORK_FIELDS)).default('cidr') }),
]);
export type Source = z.infer<typeof sourceSchema>;

export const paramSchema = z.object({
  name: z.string().trim().regex(/^[A-Za-z_][\w-]{0,79}$/, 'A name has letters, digits, - and _, and starts with a letter'),
  label: z.string().trim().max(200).default(''),
  type: z.enum(['text', 'number', 'switch', 'choice', 'secret', 'login']).default('text'),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
  source: sourceSchema.nullable().default(null),
});
export type Param = z.infer<typeof paramSchema>;
export const paramsSchema = z.array(paramSchema).max(60).superRefine((list, ctx) => {
  const seen = new Set<string>();
  for (const p of list) {
    if (seen.has(p.name.toLowerCase())) ctx.addIssue({ code: 'custom', message: `“${p.name}” is there twice` });
    seen.add(p.name.toLowerCase());
    if ((p.type === 'secret' || p.type === 'login') && p.source?.from === 'text') ctx.addIssue({ code: 'custom', message: `Keep the value of “${p.name}” under Passwords, and choose it there` });
  }
});
export const paramsOf = (json: string): Param[] => JSON.parse(json) as Param[];

export interface Found { value: string; user?: string; secret: boolean; from: string; record?: { type: RecordType; id: string; name: string; companyId: string | null; field?: string } }
/** A reason somebody can read. */
export class NotFound extends Error {}
const miss = (what: string): never => { throw new NotFound(what); };

type Named = { id: string; name: string; company_id: string | null };
/** By id wherever the person may look, or by name at the client. */
async function pick<T extends Named>(db: DB, user: SessionUser, table: string, what: string, s: { id?: string; name?: string }, companyId: string | null, more = '', args: string[] = []): Promise<T> {
  const may = (r: Named) => !user.scope || r.company_id === user.scope;
  if (s.id) { const r = await one<T>(db, `SELECT * FROM ${table} WHERE id = ? AND archived_at IS NULL`, s.id); return r && may(r) ? r : miss(`The ${what} chosen here is gone. Choose another`); }
  if (!companyId) return miss('Choose a client first');
  const rows = (await all<T>(db, `SELECT * FROM ${table} WHERE company_id = ? AND archived_at IS NULL${more}${s.name ? ' AND name = ? COLLATE NOCASE' : ''} ORDER BY name COLLATE NOCASE`, companyId, ...args, ...(s.name ? [s.name] : []))).filter(may);
  if (rows.length === 1) return rows[0]!;
  return miss(rows.length ? `There are ${rows.length} that fit. Choose one` : s.name ? `This client has no ${what} “${s.name}”. Choose one` : `Choose a ${what}`);
}

export async function find(db: DB, user: SessionUser, s: Source, companyId: string | null): Promise<Found> {
  if (s.from === 'text') return { value: s.text, secret: false, from: '' };
  if (s.from === 'client') {
    if (!companyId || (user.scope && user.scope !== companyId)) return miss('Choose a client first');
    const c = await one<Record<string, string>>(db, 'SELECT * FROM companies WHERE id = ?', companyId);
    return { value: c?.[s.field] || miss(`The client has no ${CLIENT_FIELDS[s.field].toLowerCase()} yet`), secret: false, from: `${c!.name} · ${CLIENT_FIELDS[s.field]}` };
  }
  if (s.from === 'network') {
    const n = await pick<Named & Record<string, string>>(db, user, 'networks', 'network', s, companyId);
    return { value: n[s.field] || miss(`“${n.name}” has no ${NETWORK_FIELDS[s.field].toLowerCase()} yet`), secret: false, from: `${n.name} · ${NETWORK_FIELDS[s.field]}` };
  }
  if (s.from === 'password') {
    const access = await passwordAccess(db, user), secret = s.part === 'password' || s.part === 'otp';
    // The same words for a login that is not there and one somebody may not see.
    if (!s.id && companyId && !access.has(companyId)) return miss('You do not have access to this client’s passwords');
    const p = await pick<Named & { secret: string; username: string; url: string; otp: string }>(db, user, 'passwords', 'password', s, companyId);
    if (!access.has(p.company_id)) return miss('The password chosen here is gone. Choose another');
    const part = PASSWORD_PARTS[s.part], record = { type: 'password' as const, id: p.id, name: p.name, companyId: p.company_id }, from = `${p.name} · ${part}`;
    if (s.part === 'otp') { const otp = parseOtp(decryptSecret(p.otp)); return { value: otp ? otpCode(otp).code : miss(`“${p.name}” has no one-time code`), secret, from, record }; }
    const value = s.part === 'password' ? decryptSecret(p.secret) : p[s.part];
    return { value: value || miss(`“${p.name}” has no ${part.toLowerCase()} yet`), secret, from, record, ...(s.part === 'password' ? { user: p.username } : {}) };
  }
  const a = await pick<Named & { layout_id: string }>(db, user, 'assets', 'asset', s, companyId, s.layout ? ' AND layout_id = ?' : '', s.layout ? [s.layout] : []);
  if (!s.field) return { value: a.name, secret: false, from: `${a.name} · Name` };
  const row = (await assetFields(db, a.id, a.layout_id)).find((f) => String(f.l ?? '').toLowerCase() === s.field.toLowerCase()), from = `${a.name} · ${s.field}`;
  if (!row) return miss(`“${a.name}” has no field “${s.field}”`);
  if (row.t === 'secret') {
    if (!(await passwordAccess(db, user)).has(a.company_id)) return miss('You do not have access to this client’s passwords');
    const f = (await fieldsOf(db, a.layout_id)).find((x) => x.id === row.f)!, value = decryptSecret((await one<{ value: string }>(db, 'SELECT value FROM asset_fields WHERE asset_id = ? AND field_id = ?', a.id, f.id))?.value ?? '');
    return { value: value || miss(`“${a.name}” has no ${s.field} yet`), secret: true, from, record: { type: 'asset', id: a.id, name: a.name, companyId: a.company_id, field: f.label } };
  }
  const v = row.t === 'asset' ? (await one<{ name: string }>(db, 'SELECT name FROM assets WHERE id = ?', String(row.v)))?.name : row.html || row.t === 'rich' ? plainText(String(row.html ?? row.v)) : String(row.v);
  return { value: v || miss(`“${a.name}” has no ${s.field} yet`), secret: false, from };
}

/** Writes down that secrets were used, like opening them one by one. */
export async function logUse(db: DB, user: SessionUser, found: Found[], what: string): Promise<void> {
  const seen = new Set<string>();
  for (const f of found) {
    if (!f.secret || !f.record || seen.has(f.record.id + f.from)) continue;
    seen.add(f.record.id + f.from);
    await logActivity(db, { actorUserId: user.id, actorName: user.name, action: `${f.record.field ? `used ${f.record.field}` : 'used'} for “${what}”:`, title: f.record.name, record: { type: f.record.type, id: f.record.id }, companyId: f.record.companyId });
  }
}

/* ---------- filling in ---------- */
export const fillSchema = z.object({ companyId: z.string().nullable().default(null), values: z.record(z.string(), sourceSchema.nullable()).default({}), reveal: z.boolean().default(false), /** It will run in NinjaOne: a secret that is a custom field there is read there, not written into it. */ ninja: z.boolean().default(false) });
export interface Fillable { type: RecordType; id: string; companyId: string | null; name: string; syntax: Syntax; file: string; body: string; params: Param[]; /** For a text that goes to an AI provider. */ open?: boolean }
const HIDDEN = '••••••••';

/** The text with its values, and how to start it. Without `reveal` secrets are dots, and nothing is written down. */
export async function fill(db: DB, req: FastifyRequest, r: Fillable, b: z.infer<typeof fillSchema>) {
  const user = req.user!, cid = r.companyId ?? b.companyId;
  if (cid && !await one(db, 'SELECT 1 FROM companies WHERE id = ?', cid)) throw ApiError.notFound('Client');
  if (cid && user.scope && user.scope !== cid) throw ApiError.forbidden('This API key is limited to one client');
  const saved = JSON.parse((await one<{ choices: string }>(db, 'SELECT choices FROM fill_choices WHERE record_type = ? AND record_id = ? AND company_id = ?', r.type, r.id, cid ?? ''))?.choices ?? '{}') as Record<string, Source>;
  const used: Found[] = [], values = new Map<string, Value>(), keep: Record<string, Source> = {};
  const rows = await mapSeq(r.params, async (p) => {
    const guarded = p.type === 'secret' || p.type === 'login', source = (p.name in b.values ? b.values[p.name] : null) ?? (p.name in b.values ? null : saved[p.name]) ?? p.source, row = { name: p.name, label: p.label, type: p.type, required: p.required, options: p.options, source, from: '', shown: '', secret: guarded, error: '', read: '' };
    const blank = !source || (source.from === 'text' && source.text === '');
    if (blank && p.type !== 'switch') return p.required ? { ...row, error: 'Still missing' } : row;
    try {
      const found = blank ? { value: 'false', secret: false, from: '' } : await find(db, user, source!, cid), secret = found.secret || guarded;
      if (secret && r.open) return { ...row, error: 'This text goes to an AI provider. Leave passwords out of it' };
      if (p.type === 'login' && !(source!.from === 'password' && source!.part === 'password')) return { ...row, error: 'A login needs a password record' };
      if (p.type === 'choice' && !p.options.includes(found.value)) return { ...row, error: `Choose one of ${p.options.join(', ')}` };
      if (p.type === 'number' && !/^-?\d+(\.\d+)?$/.test(found.value.trim())) return { ...row, error: 'This is not a number' };
      const record = (found as Found).record, field = b.ninja && found.secret && record && !(source!.from === 'password' && source!.part === 'otp') ? await fieldFor(db, record) : null;
      if (field?.error) return { ...row, secret: true, from: found.from, error: field.error };
      if (field) {
        values.set(p.name.toLowerCase(), { text: '', type: p.type === 'login' ? 'login' : 'text', read: field.name, ...((found as Found).user ? { user: (found as Found).user! } : {}) }); keep[p.name] = source!;
        return { ...row, secret: false, from: found.from, read: `Read in NinjaOne when it runs${field.device ? `, only on ${field.place}` : ''}` };
      }
      if (found.secret) used.push(found as Found);
      const on = /^(true|yes|on|1)$/i.test(found.value);
      values.set(p.name.toLowerCase(), { text: secret && !b.reveal ? HIDDEN : p.type === 'switch' ? String(on) : p.type === 'number' ? found.value.trim() : found.value, type: p.type === 'number' || p.type === 'switch' || p.type === 'login' ? p.type : 'text', ...(found.user ? { user: found.user } : {}) });
      if (source && !(source.from === 'text' && (secret || SECRET_NAME.test(p.name)))) keep[p.name] = source;
      return { ...row, secret, from: found.from, shown: secret ? HIDDEN : p.type === 'switch' ? (on ? 'Yes' : 'No') : found.value, read: b.ninja && found.secret ? 'Not in NinjaOne, so it is written into the script' : '' };
    } catch (e) { if (e instanceof NotFound) return { ...row, error: e.message }; throw e; }
  });
  const inBody = new Set([...r.body.matchAll(BLANK)].map((m) => m[1]!.toLowerCase())), out = insertValues(r.body, r.syntax, values), problems: Problem[] = [...out.problems];
  let command = '';
  try { command = commandLine(r.syntax, r.file, r.body, r.params.filter((p) => !inBody.has(p.name.toLowerCase()) && values.has(p.name.toLowerCase())).map((p) => ({ name: p.name, value: values.get(p.name.toLowerCase())! }))); } catch (e) { if (!(e instanceof Refused)) throw e; problems.push({ line: 0, name: '', what: e.message }); }
  const open = r.params.filter((p) => inBody.has(p.name.toLowerCase()) && !values.has(p.name.toLowerCase())).map((p) => p.name), ready = rows.every((x) => !x.error) && !problems.length && !open.length;
  if (b.reveal) {
    if (!ready) throw ApiError.badRequest(rows.find((x) => x.error) ? `${rows.find((x) => x.error)!.name}: ${rows.find((x) => x.error)!.error}` : problems[0]?.what ?? `${open[0]} is still empty`);
    await tx(db, async () => {
      await logUse(db, user, used, r.name);
      await run(db, 'INSERT INTO fill_choices (record_type, record_id, company_id, choices) VALUES (?, ?, ?, ?) ON CONFLICT (record_type, record_id, company_id) DO UPDATE SET choices = excluded.choices', r.type, r.id, cid ?? '', JSON.stringify(keep));
      await logActivity(db, { actorUserId: user.id, actorName: user.name, action: cid && !r.companyId ? `filled in for ${(await one<{ name: string }>(db, 'SELECT name FROM companies WHERE id = ?', cid))!.name}` : 'filled in', title: r.name, record: { type: r.type, id: r.id }, companyId: r.companyId });
    });
  }
  return { companyId: cid, values: rows, body: out.body, command, problems, open, ready, secrets: used.length };
}

/* ---------- keys and settings of AI assets ---------- */
/** One environment variable or header: its text, or where its value comes from. `before` stands in front, like "Bearer ". */
export const settingSchema = z.object({ name: z.string().trim().regex(/^[\w-]{1,100}$/, 'A name has letters, digits, - and _'), before: z.string().max(40).default(''), source: sourceSchema.nullable().default(null) });
export type Setting = z.infer<typeof settingSchema>;
const SECRET_NAME = /pass(word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|authorization|cookie|credential/i;
/** Whether this is a secret somebody typed in. Those belong under Passwords. */
export const typedSecret = (s: Setting): boolean => s.source?.from === 'text' && s.source.text !== '' && !/^\$\{[\w:.-]+\}$/.test(s.source.text) && (SECRET_NAME.test(s.name) || findSecrets(`${s.name}="${s.source.text}"`).length > 0);

/** For a copy that goes to another client: records are looked for there by name, instead of pointing back to the old one. */
export async function loosen<T extends { source: Source | null }>(db: DB, list: T[]): Promise<T[]> {
  const TABLE = { password: 'passwords', asset: 'assets', network: 'networks' } as const;
  return await mapSeq(list, async (p) => {
    const s = p.source;
    if (!s || s.from === 'text' || s.from === 'client' || !s.id) return p;
    const { id: old, ...rest } = s, was = (await one<{ name: string }>(db, `SELECT name FROM ${TABLE[s.from]} WHERE id = ?`, old!))?.name ?? s.name;
    return { ...p, source: was ? { ...rest, name: was } : null };
  });
}
