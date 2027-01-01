/* Slice A — Admin > API Keys. Create returns the key once; only its sha256 is stored. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RoutePlugin } from '../app.js';
import { all, newId, nowIso, one, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { logActivity } from '../records.js';
import { newApiKey, sha256 } from '../identity/crypto.js';
import { requireAdmin } from '../identity/shared.js';

const ipText = /^[0-9a-fA-F:.\/]+$/;
const keySchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120),
  scope: z.string().trim().min(1).max(80).default('all'),           // 'all' or a companies.id
  ips: z.array(z.string().trim().regex(ipText, 'Enter an IP address or CIDR range')).max(50).default([]),
  expires: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable().optional().default(null),
});

interface KeyRow {
  id: string;
  name: string;
  scope: string;
  ips: string;
  created_by: string | null;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
}

const out = (r: KeyRow) => ({
  id: r.id,
  name: r.name,
  scope: r.scope,
  ips: JSON.parse(r.ips) as string[],
  by: r.created_by,
  created: r.created_at,
  used: r.last_used_at,
  expires: r.expires_at ? r.expires_at.slice(0, 10) : null,
});

const apiKeys: RoutePlugin = (app, ctx) => {
  requireAdmin(app);
  const db = ctx.db;

  app.get('/api/admin/api-keys', async () => ({ items: (await all<KeyRow>(db, 'SELECT * FROM api_keys ORDER BY created_at DESC')).map(out) }));

  app.post('/api/admin/api-keys', async (req) => tx(db, async () => {
    const body = parse(keySchema, req.body);
    const id = newId('key');
    const key = newApiKey();
    const expiresAt = body.expires ? `${body.expires}T23:59:59.999Z` : null;
    await db.prepare('INSERT INTO api_keys (id, name, key_hash, scope, ips, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, body.name, sha256(key), body.scope, JSON.stringify(body.ips), req.user!.id, nowIso(), expiresAt);
    await logActivity(db, { actorUserId: req.user!.id, action: 'created api key', title: body.name });
    return { ...out((await one<KeyRow>(db, 'SELECT * FROM api_keys WHERE id = ?', id))!), key };
  }));

  app.delete('/api/admin/api-keys/:id', async (req) => tx(db, async () => {
    const { id } = req.params as { id: string };
    const existing = await one<KeyRow>(db, 'SELECT * FROM api_keys WHERE id = ?', id);
    if (!existing) throw ApiError.notFound('API key');
    await db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
    await logActivity(db, { actorUserId: req.user!.id, action: 'deleted api key', title: existing.name });
    return { ok: true };
  }));
};

export default apiKeys;
