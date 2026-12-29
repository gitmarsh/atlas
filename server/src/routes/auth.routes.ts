/* Slice A — sign in / out, current user, password change, public instance meta, API-key auth. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext, RoutePlugin } from '../app.js';
import { clearSessionCookie, createSession, deleteSession, setSessionCookie, tokenHash, userById } from '../auth.js';
import { nowIso, one, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { logActivity } from '../records.js';
import { hashPassword, sha256, verifyPassword } from '../identity/crypto.js';
import { getSettings, publicUser, requestToken, type UserRow } from '../identity/shared.js';

const loginSchema = z.object({ email: z.string().trim().toLowerCase().min(1, 'Enter your email').max(254), password: z.string().min(1, 'Enter your password').max(200) });
const passwordSchema = z.object({
  current: z.string().min(1, 'Enter your current password').max(200),
  next: z.string().min(8, 'Use at least 8 characters').max(200),
});
const profileSchema = z.object({ name: z.string().trim().min(1, 'Enter a name').max(120) });

interface GeneralSettings {
  instance: string;
  singular: string;
  plural: string;
}

async function authenticate(db: RequestContext['db'], email: string, password: string): Promise<UserRow | null> {
  const row = one<UserRow & { password_hash: string }>(db, 'SELECT id, email, name, role, password_hash FROM users WHERE lower(email) = lower(?)', email);
  if (!row || !(await verifyPassword(password, row.password_hash))) return null;
  return row;
}

const auth: RoutePlugin = (app: FastifyInstance, ctx: RequestContext) => {
  ctx.publicPaths.add('/api/meta');

  /* X-API-Key: maps to the user who created the key. Installed before `ready`, read by the hook in app.ts. */
  ctx.apiKeyAuth = async (req) => {
    const header = req.headers['x-api-key'];
    const raw = Array.isArray(header) ? header[0] : header;
    if (typeof raw !== 'string' || !raw) return null;
    const key = one<{ id: string; scope: string; created_by: string | null; ips: string; expires_at: string | null }>(
      ctx.db,
      'SELECT id, scope, created_by, ips, expires_at FROM api_keys WHERE key_hash = ?',
      sha256(raw),
    );
    if (!key || !key.created_by) return null;
    if (key.expires_at && key.expires_at <= nowIso()) return null;
    const allowed = JSON.parse(key.ips) as string[];
    if (allowed.length && !allowed.includes(req.ip.replace(/^::ffff:/, ''))) return null;
    ctx.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(nowIso(), key.id);
    const user = userById(ctx.db, key.created_by);
    return user && key.scope !== 'all' ? { ...user, scope: key.scope } : user;
  };

  app.get('/api/meta', async () => {
    const general = getSettings<GeneralSettings>(ctx.db, 'general') ?? { instance: 'Atlas', singular: 'Client', plural: 'Clients' };
    return { instance: general.instance, singular: general.singular, plural: general.plural };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = parse(loginSchema, req.body);
    const user = await authenticate(ctx.db, body.email, body.password);
    if (!user) throw new ApiError(401, 'invalid_credentials', 'Wrong email or password');
    const token = createSession(ctx.db, user.id);
    tx(ctx.db, () => {
      ctx.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), user.id);
      logActivity(ctx.db, { actorUserId: user.id, actorName: user.name, action: 'signed in', title: user.name });
    });
    setSessionCookie(reply, token);
    return { user: publicUser(user), token };
  });

  app.get('/api/auth/me', async (req) => ({ user: req.user }));

  app.put('/api/auth/profile', async (req) => {
    const body = parse(profileSchema, req.body);
    const user = req.user!;
    tx(ctx.db, () => {
      ctx.db.prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?').run(body.name, nowIso(), user.id);
      logActivity(ctx.db, { actorUserId: user.id, actorName: body.name, action: 'updated profile', title: body.name });
    });
    return { user: publicUser({ ...user, name: body.name }) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = requestToken(req);
    const user = req.user;
    if (token) {
      tx(ctx.db, () => {
        deleteSession(ctx.db, token);
        if (user) logActivity(ctx.db, { actorUserId: user.id, actorName: user.name, action: 'signed out', title: user.name });
      });
    }
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.post('/api/auth/password', async (req) => {
    const body = parse(passwordSchema, req.body);
    const user = req.user!;
    const row = one<{ password_hash: string }>(ctx.db, 'SELECT password_hash FROM users WHERE id = ?', user.id);
    if (!row || !(await verifyPassword(body.current, row.password_hash))) {
      throw ApiError.badRequest('Wrong current password', { current: 'Wrong current password' });
    }
    const hash = await hashPassword(body.next);
    tx(ctx.db, () => {
      ctx.db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hash, nowIso(), user.id);
      // other sessions of this user are dropped; the current one stays
      const keep = tokenHash(requestToken(req) ?? '');
      ctx.db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(user.id, keep);
      logActivity(ctx.db, { actorUserId: user.id, actorName: user.name, action: 'changed password', title: user.name });
    });
    return { ok: true };
  });
};

export default auth;
