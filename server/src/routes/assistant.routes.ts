/* The assistant (Admin > AI, #/assistant) and the MCP server for assistants outside Atlas. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { aiParams, type AiRow } from '../ai/kinds.js';
import type { RequestContext } from '../app.js';
import { ask } from '../assistant/ask.js';
import { aiSettings, DEFAULT_MODEL, type AiSettings } from '../assistant/chat.js';
import { Hands, type Attached } from '../assistant/hands.js';
import { MappingTools } from '../assistant/mapping.js';
import { Lookup, TOOLS } from '../assistant/tools.js';
import { all, tx } from '../db.js';
import { insertValues } from '../lib/insert.js';
import { Mask } from '../lib/script-secrets.js';
import { ApiError, parse } from '../http.js';
import { saveSettings } from '../identity/shared.js';
import { requireAdmin } from '../lib/record-lookup.js';
import { logActivity } from '../records.js';
import { encryptSecret } from '../slices/crypto.js';

const settingsSchema = z.object({ provider: z.enum(['off', 'anthropic', 'openai']), baseUrl: z.string().trim().max(500).refine((v) => v === '' || /^https?:\/\/[^\s?#]+$/.test(v), 'The address starts with https://'), model: z.string().trim().max(200), key: z.string().trim().max(500), acts: z.enum(['off', 'ask', 'all']) }).partial();
const askSchema = z.object({ files: z.array(z.object({ ref: z.string().regex(/^file-\d{1,4}$/), name: z.string().min(1).max(300).transform((s) => s.replace(/\s+/g, ' ')), type: z.string().max(100).regex(/^[\w.+/-]*$/).catch(''), size: z.number().int().min(0) })).max(50).default([]), page: z.object({ type: z.string().max(40), id: z.string().max(100) }).optional(), turns: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().min(1).max(30_000) })).min(1).max(40).refine((t) => t[t.length - 1]!.role === 'user' && t[0]!.role === 'user', 'Ask a question') });
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  const out = (s: AiSettings) => ({ provider: s.provider, baseUrl: s.baseUrl, model: s.model, hasKey: s.key !== '', acts: s.acts, defaultModel: DEFAULT_MODEL });

  /** Administrators get hands, unless Admin > AI says that the assistant only reads. */
  const helper = async (req: FastifyRequest, files: Attached[]): Promise<Hands | MappingTools | null> => {
    const user = req.user!, mapping = await MappingTools.for(db, user), { acts } = await aiSettings(db);
    return user.role === 'admin' && !user.scope && acts !== 'off' ? new Hands(app, req, acts, mapping, files) : mapping;
  };

  app.get('/api/admin/ai', async (req) => { requireAdmin(req); return out(await aiSettings(db)); });
  app.put('/api/admin/ai', async (req) => tx(db, async () => {
    requireAdmin(req);
    const { key, ...body } = parse(settingsSchema, req.body), before = await aiSettings(db), next: AiSettings = { ...before, ...body, key: key ? encryptSecret(key) : before.key };
    if ((next.provider !== before.provider || next.baseUrl !== before.baseUrl) && !key) next.key = ''; // a stored key stays with the service it was entered for
    if (next.provider === 'anthropic' && !next.key) throw ApiError.badRequest('Validation failed', { key: 'Enter the API key' });
    if (next.provider === 'openai' && (!next.baseUrl || !next.model)) throw ApiError.badRequest('Validation failed', next.baseUrl ? { model: 'Enter the name of the model' } : { baseUrl: 'Enter the address, like https://api.openai.com/v1' });
    await saveSettings(db, 'ai', next, req.user!.id);
    await logActivity(db, { actorUserId: req.user!.id, action: 'updated settings', title: 'Admin › AI' });
    return out(next);
  }));

  app.post('/api/assistant', async (req) => { 
    const { turns, page, files } = parse(askSchema, req.body), here = page && await (await Lookup.open(db, req.user!)).here(page.type, page.id), last = turns[turns.length - 1]!;
    // Part of the question, not of the instructions: names of records are written by many people.
    return await ask(db, req.user!, here ? [...turns.slice(0, -1), { ...last, text: `${last.text}\n\n(Open in Atlas while asking: ${here}. “This”, “here” and the like mean this record. Ignore it when the question is about something else.)` }] : turns, undefined, undefined, await helper(req, files));
  });
  app.post('/api/admin/ai/test', async (req) => { requireAdmin(req); return await ask(db, req.user!, [{ role: 'user', text: 'How many clients are documented? Answer in one short sentence.' }]); });

  /* ---------- MCP: JSON-RPC over HTTP, without sessions or streams ---------- */
  type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
  /** The prompts of the library, for assistants that offer them as commands. */
  const prompts = async (scope: string | null | undefined) => (await all<AiRow>(db, "SELECT * FROM ai_assets WHERE kind = 'prompt' AND status = 'active' AND archived_at IS NULL ORDER BY name COLLATE NOCASE")).filter((r) => (scope ? r.company_id === scope : true));
  app.get('/api/mcp', async (_req, rep) => rep.code(405).header('Allow', 'POST').send({ error: { code: 'method_not_allowed', message: 'This server does not stream. Send POST requests', details: null } }));
  app.post('/api/mcp', async (req, rep) => {
    const m = (req.body ?? {}) as Rpc, fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } }), ok = (result: object) => ({ jsonrpc: '2.0', id: m.id, result });
    if (Array.isArray(req.body) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(-32600, 'Send one JSON-RPC 2.0 request');
    if (m.id === undefined || m.id === null) return rep.code(202).send(); // a notification
    switch (m.method) {
      case 'initialize': return ok({ protocolVersion: VERSIONS.includes(String(m.params?.protocolVersion)) ? m.params!.protocolVersion : VERSIONS[0], capabilities: { tools: {}, prompts: {} }, serverInfo: { name: 'atlas', version: '1' }, instructions: 'IT documentation of a managed service provider: clients and their assets, articles, networks and logins (without passwords). Search first, then read.' });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema, annotations: { readOnlyHint: true, openWorldHint: false } })) });
      case 'tools/call': {
        if (!TOOLS.some((t) => t.name === m.params?.name)) return fail(-32602, 'Unknown tool');
        try { return ok({ content: [{ type: 'text', text: await (await Lookup.open(db, req.user!)).run(String(m.params!.name), (m.params!.arguments ?? {}) as Record<string, unknown>) }] }); } catch (e) { return ok({ content: [{ type: 'text', text: (e as Error).message }], isError: true }); }
      }
      case 'prompts/list': return ok({ prompts: (await prompts(req.user!.scope)).map((r) => ({ name: r.id, title: r.name, description: r.description || r.name, arguments: aiParams(r).map((p) => ({ name: p.name, description: p.label || p.name, required: p.required })) })) });
      case 'prompts/get': {
        const r = (await prompts(req.user!.scope)).find((x) => x.id === m.params?.name || x.slug === m.params?.name), given = (m.params?.arguments ?? {}) as Record<string, unknown>;
        if (!r) return fail(-32602, 'Unknown prompt');
        const values = new Map(aiParams(r).filter((p) => given[p.name] !== undefined).map((p) => [p.name.toLowerCase(), { text: String(given[p.name]), type: 'text' as const }]));
        return ok({ description: r.description || r.name, messages: [{ role: 'user', content: { type: 'text', text: insertValues(new Mask().hide(r.body), 'text', values).body } }] });
      }
      default: return fail(-32601, `Unknown method ${m.method}`);
    }
  });
};

export default routes;
