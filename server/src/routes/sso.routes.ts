/* Single sign-on: the two browser steps (start, callback) and its settings for administrators. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { createSession, setSessionCookie } from '../auth.js';
import { newId, nowIso, one, run, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { callbackUrl, discover, saveSso, SsoError, SsoFlow, ssoSettings, type Identity, type SsoSettings } from '../identity/oidc.js';
import { requireAdmin } from '../identity/shared.js';
import { logActivity } from '../records.js';
import { encryptSecret } from '../slices/crypto.js';

const COOKIE = 'atlas_sso';
const web = (what: string) => z.string().trim().max(500).refine((v) => v === '' || /^https?:\/\/[^\s?#]+$/.test(v), `${what} starts with https://`);
const settingsSchema = z.object({
  enabled: z.boolean(),
  label: z.string().trim().min(1, 'Enter the text for the button').max(40),
  issuer: web('The issuer'),
  clientId: z.string().trim().max(300),
  /** Left out or empty: the stored one stays. */
  clientSecret: z.string().trim().max(500).optional(),
  publicUrl: web('The address'),
  autoCreate: z.boolean(),
  trustEmail: z.boolean(),
  only: z.boolean(),
}).partial();

type Found = { id: string; name: string; oidc_subject: string | null };

const sso: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx, flow = new SsoFlow();
  ctx.publicPaths.add('/api/auth/sso/start');
  ctx.publicPaths.add('/api/auth/sso/callback');

  /** The account behind an identity: the linked one, else the one with the same address, else a new one if allowed. */
  const account = async (s: SsoSettings, who: Identity): Promise<Found> => {
    const linked = await one<Found>(db, 'SELECT id, name, oidc_subject FROM users WHERE oidc_subject = ?', who.subject);
    if (linked) return linked;
    if (!z.string().email().safeParse(who.email).success || !(who.emailVerified || s.trustEmail)) throw new SsoError('email');
    const known = await one<Found>(db, 'SELECT id, name, oidc_subject FROM users WHERE lower(email) = ?', who.email);
    if (known) {
      if (known.oidc_subject) throw new SsoError('unknown_user', 'That address belongs to somebody else at the provider');
      await run(db, 'UPDATE users SET oidc_subject = ?, updated_at = ? WHERE id = ?', who.subject, nowIso(), known.id);
      return known;
    }
    if (!s.autoCreate) throw new SsoError('unknown_user');
    const id = newId('usr'), name = who.name || who.email, now = nowIso();
    await run(db, "INSERT INTO users (id, email, name, role, password_hash, oidc_subject, created_at, updated_at) VALUES (?, ?, ?, 'user', '!', ?, ?, ?)", id, who.email, name, who.subject, now, now);
    await logActivity(db, { actorUserId: id, actorName: name, action: 'created user', title: name });
    return { id, name, oidc_subject: who.subject };
  };

  app.get('/api/auth/sso/start', async (req, reply) => {
    const s = await ssoSettings(db);
    if (!s.enabled) throw ApiError.notFound('Single sign-on');
    try {
      const { url, browser } = await flow.start(s);
      return reply.setCookie(COOKIE, browser, { path: '/api/auth/sso', httpOnly: true, sameSite: 'lax', secure: req.protocol === 'https', maxAge: 600 }).redirect(url);
    } catch { return reply.redirect('/#/login?sso=provider'); }
  });

  app.get('/api/auth/sso/callback', async (req, reply) => {
    const s = await ssoSettings(db), q = req.query as { code?: string; state?: string };
    if (!s.enabled) throw ApiError.notFound('Single sign-on');
    reply.clearCookie(COOKIE, { path: '/api/auth/sso' });
    try {
      const who = await flow.finish(s, { code: String(q.code ?? ''), state: String(q.state ?? '') }, req.cookies[COOKIE]);
      const token = await tx(db, async () => {
        const user = await account(s, who);
        await run(db, 'UPDATE users SET last_login_at = ? WHERE id = ?', nowIso(), user.id);
        await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'signed in', title: user.name });
        return await createSession(db, user.id, 'sso');
      });
      setSessionCookie(reply, token, req.protocol === 'https');
      return reply.redirect('/#/login?sso=ok');
    } catch (e) {
      const reason = e instanceof SsoError ? e.reason : 'provider';
      await logActivity(db, { action: 'refused a single sign-on', title: e instanceof Error ? e.message.slice(0, 200) : reason });
      return reply.redirect(`/#/login?sso=${reason}`);
    }
  });

  app.register(async (admin) => {
    requireAdmin(admin);
    const out = (s: SsoSettings) => ({ ...s, clientSecret: undefined, hasSecret: s.clientSecret !== '', callback: s.publicUrl ? callbackUrl(s) : '' });

    admin.get('/api/admin/sso', async () => out(await ssoSettings(db)));

    admin.put('/api/admin/sso', async (req) => {
      const body = parse(settingsSchema, req.body), before = await ssoSettings(db);
      const next: SsoSettings = { ...before, ...body, clientSecret: body.clientSecret ? encryptSecret(body.clientSecret) : before.clientSecret };
      // A stored secret goes only to the provider it was entered for.
      if (next.issuer !== before.issuer && before.issuer && !body.clientSecret) next.clientSecret = '';
      if (next.enabled) {
        const missing = ([['issuer', 'Enter the issuer'], ['clientId', 'Enter the client ID'], ['clientSecret', 'Enter the client secret'], ['publicUrl', 'Enter the address people open Atlas with']] as const).filter(([k]) => !next[k]);
        if (missing.length) throw ApiError.badRequest('Validation failed', Object.fromEntries(missing));
        await discover(next.issuer).catch((e: Error) => { throw ApiError.badRequest('Validation failed', { issuer: e.message }); });
      }
      await tx(db, async () => {
        await saveSso(db, next, req.user!.id);
        await logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'updated settings', title: 'Admin › single sign-on' });
      });
      return out(next);
    });
  });
};

export default sso;
