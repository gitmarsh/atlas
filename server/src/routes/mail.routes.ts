/* Email settings, invitations, and "forgot your password". */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { nowIso, one, run, tx, type DB } from '../db.js';
import { ApiError, parse } from '../http.js';
import { hashPassword } from '../identity/crypto.js';
import { getSettings, getUser, saveSettings } from '../identity/shared.js';
import { Throttle } from '../identity/throttle.js';
import { dropTokens, newToken, tokenUser } from '../identity/tokens.js';
import { requireAdmin } from '../lib/record-lookup.js';
import { flushMail, isEmail, mailOn, mailProblems, mailSettings, mailWaiting, publicUrl, queueMail, saveMail, sendNow, type MailSettings } from '../mail/mailer.js';
import { logActivity } from '../records.js';
import { encryptSecret } from '../slices/crypto.js';

const text = (max = 300) => z.string().trim().max(max);
const settingsSchema = z.object({
  kind: z.enum(['off', 'smtp', 'graph']), from: text(254), fromName: text(100), host: text(), port: z.number().int().min(1).max(65535), security: z.enum(['tls', 'starttls', 'none']), user: text(), trustCert: z.boolean(),
  tenant: text(), clientId: text(), password: z.string().max(500), clientSecret: z.string().max(500), publicUrl: text(500).refine((v) => v === '' || /^https?:\/\/[^\s?#]+$/.test(v), 'The address starts with https://'),
}).partial();

/** Sends or renews the invitation of somebody without a password. Returns the link, for handing it over by other means. */
export function invite(db: DB, userId: string, by: string): { link: string; mailed: boolean } {
  const user = getUser(db, userId), link = `${publicUrl(db)}/#/login/welcome?token=${newToken(db, userId, 'invite')}`, mailed = mailOn(db) && publicUrl(db) !== '';
  const name = getSettings<{ instance?: string }>(db, 'general')?.instance ?? 'Atlas';
  if (mailed) queueMail(db, { to: [user.email], subject: `${by} invited you to ${name}`, text: `Hello ${user.name},\n\n${by} gave you an account in ${name}, where your team keeps its documentation.\n\nThe invitation works for 7 days. Your sign-in is ${user.email}.`, action: { label: 'Accept the invitation', url: link }, invite: { name: user.name, by, email: user.email } });
  return { link, mailed };
}

const routes = (app: FastifyInstance, ctx: RequestContext) => {
  const { db } = ctx, throttle = new Throttle();
  const kick = () => { void flushMail(db).catch(() => undefined); };
  const out = (s: MailSettings) => ({ ...s, password: undefined, clientSecret: undefined, hasPassword: s.password !== '', hasClientSecret: s.clientSecret !== '', publicUrl: publicUrl(db), waiting: mailWaiting(db), problems: mailProblems(db) });

  app.get('/api/admin/mail', async (req) => { requireAdmin(req); return out(mailSettings(db)); });

  app.put('/api/admin/mail', async (req) => {
    requireAdmin(req);
    const { publicUrl: url, password, clientSecret, ...body } = parse(settingsSchema, req.body), before = mailSettings(db);
    const next: MailSettings = { ...before, ...body, password: password ? encryptSecret(password) : before.password, clientSecret: clientSecret ? encryptSecret(clientSecret) : before.clientSecret };
    // Stored secrets go only to the server they were entered for.
    if (next.host !== before.host && !password) next.password = '';
    if (next.tenant !== before.tenant && !clientSecret) next.clientSecret = '';
    if (next.kind !== 'off') {
      const problems: Record<string, string> = {};
      if (!isEmail(next.from)) problems.from = 'Enter the address mails come from';
      if (next.kind === 'smtp' && !next.host) problems.host = 'Enter the mail server';
      if (next.kind === 'smtp' && next.user && !next.password) problems.password = 'Enter the password';
      if (next.kind === 'graph') for (const [k, what] of [['tenant', 'tenant ID'], ['clientId', 'client ID'], ['clientSecret', 'client secret']] as const) if (!next[k]) problems[k] = `Enter the ${what}`;
      if (Object.keys(problems).length) throw ApiError.badRequest('Validation failed', problems);
    }
    tx(db, () => {
      saveMail(db, next, req.user!.id);
      if (url !== undefined) saveSettings(db, 'general', { ...getSettings(db, 'general'), publicUrl: url }, req.user!.id);
      logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'updated settings', title: 'Admin › email' });
    });
    kick();
    return out(next);
  });

  app.post('/api/admin/mail/test', async (req) => {
    requireAdmin(req);
    const { to } = parse(z.object({ to: z.string().trim().email('Enter an email address') }), req.body);
    try { await sendNow(db, { to: [to], subject: 'Test message', text: 'This message shows that Atlas can send email.' }); } catch (e) { throw ApiError.badRequest((e as Error).message); }
    return { ok: true };
  });

  app.post('/api/admin/users/:id/invite', async (req) => {
    requireAdmin(req);
    const user = getUser(db, (req.params as { id: string }).id);
    const r = invite(db, user.id, req.user!.name);
    logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'invited user', title: user.name });
    kick();
    return r;
  });

  /* ---------- without a session ---------- */
  for (const p of ['/api/auth/forgot', '/api/auth/token', '/api/auth/reset']) ctx.publicPaths.add(p);

  /** The answer is always the same and comes at once, so it does not tell who has an account. */
  app.post('/api/auth/forgot', async (req) => {
    const { email } = parse(z.object({ email: z.string().trim().toLowerCase().max(254) }), req.body), key = `forgot:${email}`;
    throttle.check(key, req.ip);
    throttle.fail(key, req.ip);
    setImmediate(() => {
      const user = one<{ id: string; name: string; email: string; password_hash: string; oidc_subject: string | null }>(db, 'SELECT id, name, email, password_hash, oidc_subject FROM users WHERE lower(email) = ?', email);
      if (!user || !mailOn(db) || !publicUrl(db) || (user.oidc_subject && user.password_hash === '!')) return;
      queueMail(db, { to: [user.email], subject: 'Choose a new password', text: `Hello ${user.name},\n\nsomebody asked for a new password for your account. The link works once, for one hour.\n\nIf it was not you, ignore this message. Your password stays as it is.`, action: { label: 'Choose a new password', url: `${publicUrl(db)}/#/login/welcome?token=${newToken(db, user.id, 'reset')}` } });
      kick();
    });
    return { ok: true };
  });

  const holder = (req: FastifyRequest) => {
    const { token } = parse(z.object({ token: z.string().max(100) }).passthrough(), req.body), user = tokenUser(db, token);
    if (!user) throw new ApiError(404, 'not_found', 'This link has expired or was already used');
    return user;
  };
  app.post('/api/auth/token', async (req) => { const u = holder(req); return { name: u.name, email: u.email, kind: u.kind }; });
  app.post('/api/auth/reset', async (req) => {
    const user = holder(req), { password } = parse(z.object({ password: z.string().min(8, 'Use at least 8 characters').max(200) }), req.body), hash = await hashPassword(password);
    tx(db, () => {
      if (!tokenUser(db, (req.body as { token: string }).token)) throw new ApiError(404, 'not_found', 'This link has expired or was already used');
      dropTokens(db, user.id);
      run(db, 'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hash, nowIso(), user.id);
      run(db, 'DELETE FROM sessions WHERE user_id = ?', user.id);
      logActivity(db, { actorUserId: user.id, actorName: user.name, action: user.kind === 'invite' ? 'accepted the invitation' : 'chose a new password', title: user.name });
    });
    return { email: user.email };
  });
};

export default routes;
