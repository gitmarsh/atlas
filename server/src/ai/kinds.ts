/* The AI library: what each kind of asset holds besides its name and text. */
import { z } from 'zod';
import { all, one, type DB } from '../db.js';
import type { SessionUser } from '../auth.js';
import { findSecrets } from '../lib/script-secrets.js';
import { find, paramsOf, settingSchema, sourceSchema, typedSecret, type Found, type Param, type Setting, type Source } from '../lib/sources.js';
import { safePath } from '../lib/zip.js';

export const KINDS = { prompt: 'Prompt', skill: 'Skill', plugin: 'Plugin', config: 'Config', model: 'Model', connection: 'Connection', agent: 'Agent' } as const;
export type Kind = keyof typeof KINDS;
export const kindNames = Object.keys(KINDS) as [Kind, ...Kind[]];
export const STATUS = ['draft', 'active', 'retired'] as const;
export const EFFORT = ['', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
const line = (most: number) => z.string().trim().max(most).refine((s) => !/[\r\n]/.test(s), 'One line only');

export const fileSchema = z.object({ path: z.string().transform((p, ctx) => safePath(p) ?? (ctx.addIssue({ code: 'custom', message: 'This path is not allowed' }), z.NEVER)), text: z.string().max(1_500_000), b64: z.boolean().optional() });
export type File = z.infer<typeof fileSchema>;
const files = z.array(fileSchema).max(300).default([]), uses = z.array(z.string().max(60)).max(100).default([]).transform((l) => [...new Set(l)]);
/** Further lines of the head of an agent or skill, kept as they were. */
const extra = z.string().max(20_000).default('');
const count = z.number().int().min(0).max(1e9).nullable().default(null), price = z.number().min(0).max(1e5).nullable().default(null);
const url = z.string().trim().max(1000).refine((v) => v === '' || /^https?:\/\/[^\s]+$/.test(v), 'The address starts with https://').default('');

export const DATA = {
  prompt: z.object({}),
  skill: z.object({ files, extra }),
  plugin: z.object({ uses, files, version: line(40).default('1.0.0'), author: line(200).default(''), homepage: url }),
  config: z.object({ file: z.string().trim().max(200).default('').refine((v) => v === '' || safePath(v) !== null, 'This path is not allowed'), tool: line(80).default('') }),
  model: z.object({ provider: line(80).default(''), model: line(200).default(''), baseUrl: url, key: sourceSchema.nullable().default(null), context: count, output: count, priceIn: price, priceOut: price }),
  connection: z.object({ transport: z.enum(['http', 'stdio', 'sse', 'api']).default('http'), url, command: line(500).default(''), args: z.array(z.string().max(2000)).max(100).default([]), env: z.array(settingSchema).max(60).default([]), headers: z.array(settingSchema).max(60).default([]) }),
  agent: z.object({ uses, model: z.string().max(60).default(''), effort: z.enum(EFFORT).default(''), tools: z.array(line(200)).max(100).default([]), extra }),
} satisfies Record<Kind, z.ZodTypeAny>;
export type Data = { uses?: string[]; files?: File[]; extra?: string; model?: string; effort?: string; tools?: string[]; version?: string; author?: string; homepage?: string; file?: string; tool?: string; provider?: string; baseUrl?: string; key?: Source | null; transport?: 'http' | 'stdio' | 'sse' | 'api'; url?: string; command?: string; args?: string[]; env?: Setting[]; headers?: Setting[]; context?: number | null; output?: number | null; priceIn?: number | null; priceOut?: number | null };

export interface AiRow { id: string; company_id: string | null; kind: Kind; name: string; slug: string; category: string; description: string; status: string; body: string; data: string; params: string; from_id: string | null; from_at: string | null; archived_at: string | null; created_at: string; updated_at: string; created_by: string | null; updated_by: string }
export const dataOf = (r: Pick<AiRow, 'data'>) => JSON.parse(r.data) as Data;
export const slugOf = (s: string) => s.replace(/ß/g, 'ss').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'unnamed';

/** What an agent or plugin can be made of. */
export const PARTS: Partial<Record<Kind, (Kind | 'script')[]>> = { agent: ['prompt', 'skill', 'plugin', 'config', 'connection', 'script'], plugin: ['prompt', 'skill', 'agent', 'connection'] };

/** Says what is wrong with what somebody entered, or null. */
export async function wrong(db: DB, kind: Kind, d: Data, companyId: string | null): Promise<string | null> {
  for (const s of [...(d.env ?? []), ...(d.headers ?? [])]) if (typedSecret(s)) return `“${s.name}” looks like a secret. Keep it under Passwords, and choose it here`;
  for (const t of [...(d.args ?? []), d.args?.join(' ') ?? '', d.command ?? '', d.url ?? '']) if (findSecrets(t).length || secretInUrl(t)) return 'There is a password or key in the command or address. Keep it under Passwords, and hand it over as a variable';
  if (d.key?.from === 'text') return 'Keep the key under Passwords, and choose it here';
  if ((d.files ?? []).reduce((n, f) => n + f.text.length, 0) > 3_000_000) return 'The files are too large together. Up to 3 MB are possible';
  if (new Set((d.files ?? []).map((f) => f.path.toLowerCase())).size !== (d.files ?? []).length) return 'Two files have the same name';
  for (const id of d.uses ?? []) {
    const p = await part(db, id);
    if (!p || (p.company_id && p.company_id !== companyId)) return 'Something chosen here is gone, or belongs to another client';
    if (!PARTS[kind]!.includes(p.kind)) return `“${p.name}” cannot be a part of this`;
  }
  if (d.model && kind === 'agent') { const m = await part(db, d.model); if (m?.kind !== 'model' || (m.company_id && m.company_id !== companyId)) return 'The model chosen here is gone'; }
  return null;
}
export const secretInUrl = (t: string) => /[?&](?:api[_-]?key|token|access_token|key|secret|password|sig)=(?!\$\{)[^&\s]{6,}/i.test(t);

export interface Part { id: string; name: string; company_id: string | null; kind: Kind | 'script'; description: string }
export const part = async (db: DB, id: string): Promise<Part | null> => await one<Part>(db, 'SELECT id, name, company_id, kind, description FROM ai_assets WHERE id = ? AND archived_at IS NULL', id) ?? await one<Part>(db, "SELECT id, name, company_id, 'script' AS kind, description FROM scripts WHERE id = ? AND archived_at IS NULL", id);
/** Who uses it, for the page and before it is deleted. */
export const usedBy = async (db: DB, id: string) => (await all<AiRow>(db, "SELECT * FROM ai_assets WHERE kind IN ('agent', 'plugin') AND archived_at IS NULL AND strpos(data, ?) > 0", `"${id}"`)).map((r) => r.id);

export const aiParams = (r: AiRow): Param[] => paramsOf(r.params);
export const aiFind = async (db: DB, user: SessionUser, s: Source, companyId: string | null): Promise<Found> => await find(db, user, s, companyId);
