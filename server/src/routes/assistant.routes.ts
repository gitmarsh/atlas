/* The assistant (Admin > AI, #/assistant) and the MCP server for assistants outside Atlas. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { aiSettings, answer, DEFAULT_MODEL, type AiSettings, type Turn } from '../assistant/chat.js';
import { Lookup, TOOLS } from '../assistant/tools.js';
import { ApiError, parse } from '../http.js';
import { saveSettings } from '../identity/shared.js';
import { requireAdmin } from '../lib/record-lookup.js';
import { logActivity } from '../records.js';
import { encryptSecret } from '../slices/crypto.js';

const settingsSchema = z.object({ provider: z.enum(['off', 'anthropic', 'openai']), baseUrl: z.string().trim().max(500).refine((v) => v === '' || /^https?:\/\/[^\s?#]+$/.test(v), 'The address starts with https://'), model: z.string().trim().max(200), key: z.string().trim().max(500) }).partial();
const askSchema = z.object({ turns: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().min(1).max(30_000) })).min(1).max(40).refine((t) => t[t.length - 1]!.role === 'user' && t[0]!.role === 'user', 'Ask a question') });
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const routes = (app: FastifyInstance, { db }: RequestContext) => {
  const out = (s: AiSettings) => ({ provider: s.provider, baseUrl: s.baseUrl, model: s.model, hasKey: s.key !== '', defaultModel: DEFAULT_MODEL });
  const busy = new Set<string>();

  app.get('/api/admin/ai', async (req) => { requireAdmin(req); return out(aiSettings(db)); });
  app.put('/api/admin/ai', async (req) => {
    requireAdmin(req);
    const { key, ...body } = parse(settingsSchema, req.body), before = aiSettings(db), next: AiSettings = { ...before, ...body, key: key ? encryptSecret(key) : before.key };
    if ((next.provider !== before.provider || next.baseUrl !== before.baseUrl) && !key) next.key = ''; // a stored key stays with the service it was entered for
    if (next.provider === 'anthropic' && !next.key) throw ApiError.badRequest('Validation failed', { key: 'Enter the API key' });
    if (next.provider === 'openai' && (!next.baseUrl || !next.model)) throw ApiError.badRequest('Validation failed', next.baseUrl ? { model: 'Enter the name of the model' } : { baseUrl: 'Enter the address, like https://api.openai.com/v1' });
    saveSettings(db, 'ai', next, req.user!.id);
    logActivity(db, { actorUserId: req.user!.id, action: 'updated settings', title: 'Admin › AI' });
    return out(next);
  });

  const ask = async (req: { user: import('../auth.js').SessionUser | null }, turns: Turn[]) => {
    const user = req.user!, lookup = new Lookup(db, user);
    if (aiSettings(db).provider === 'off') throw ApiError.badRequest('The assistant is off. An administrator can set it up under Admin › AI');
    if (busy.has(user.id)) throw new ApiError(429, 'busy', 'Your last question is still being answered');
    busy.add(user.id);
    try { return { text: await answer(db, user.name, turns, lookup), sources: lookup.sources.slice(0, 12) }; } catch (e) { throw new ApiError(502, 'provider', (e as Error).message); } finally { busy.delete(user.id); }
  };
  app.post('/api/assistant', async (req) => ask(req, parse(askSchema, req.body).turns));
  app.post('/api/admin/ai/test', async (req) => { requireAdmin(req); return ask(req, [{ role: 'user', text: 'How many clients are documented? Answer in one short sentence.' }]); });

  /* ---------- MCP: JSON-RPC over HTTP, without sessions or streams ---------- */
  type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
  app.get('/api/mcp', async (_req, rep) => rep.code(405).header('Allow', 'POST').send({ error: { code: 'method_not_allowed', message: 'This server does not stream. Send POST requests', details: null } }));
  app.post('/api/mcp', async (req, rep) => {
    const m = (req.body ?? {}) as Rpc, fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } }), ok = (result: object) => ({ jsonrpc: '2.0', id: m.id, result });
    if (Array.isArray(req.body) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(-32600, 'Send one JSON-RPC 2.0 request');
    if (m.id === undefined || m.id === null) return rep.code(202).send(); // a notification
    switch (m.method) {
      case 'initialize': return ok({ protocolVersion: VERSIONS.includes(String(m.params?.protocolVersion)) ? m.params!.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'atlas', version: '1' }, instructions: 'IT documentation of a managed service provider: clients and their assets, articles, networks and logins (without passwords). Search first, then read.' });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema, annotations: { readOnlyHint: true, openWorldHint: false } })) });
      case 'tools/call': {
        if (!TOOLS.some((t) => t.name === m.params?.name)) return fail(-32602, 'Unknown tool');
        try { return ok({ content: [{ type: 'text', text: new Lookup(db, req.user!).run(String(m.params!.name), (m.params!.arguments ?? {}) as Record<string, unknown>) }] }); } catch (e) { return ok({ content: [{ type: 'text', text: (e as Error).message }], isError: true }); }
      }
      default: return fail(-32601, `Unknown method ${m.method}`);
    }
  });
};

export default routes;
