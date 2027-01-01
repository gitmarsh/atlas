/* Slice A — sign in / out, two-factor, current user and profile, password change, public instance meta, API-key auth. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RequestContext, RoutePlugin } from '../app.js';
import { clearSessionCookie, createSession, deleteSession, setSessionCookie, tokenHash, userById } from '../auth.js';
import { newId, nowIso, one, run, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { logActivity } from '../records.js';
import { randomInt, timingSafeEqual } from 'node:crypto';
import { hashPassword, sha256, verifyPassword } from '../identity/crypto.js';
import { assertEmailFree, emailSchema, getSettings, publicUser, requestToken, type UserRow } from '../identity/shared.js';
import { mailOn, publicUrl } from '../mail/mailer.js';
import { brandingUrls } from './branding.routes.js';
import { ssoSettings } from '../identity/oidc.js';
import { Throttle } from '../identity/throttle.js';
import { dropTokens } from '../identity/tokens.js';
import * as twoFactor from '../identity/two-factor.js';

const loginSchema = z.object({ email: z.string().trim().toLowerCase().min(1, 'Enter your email').max(254), password: z.string().min(1, 'Enter your password').max(200), code: z.string().trim().max(40).optional(), remember: z.boolean().default(true) });
const passwordSchema = z.object({
  current: z.string().min(1, 'Enter your current password').max(200),
  next: z.string().min(8, 'Use at least 8 characters').max(200),
});
const isZone = (z: string) => { try { new Intl.DateTimeFormat('en', { timeZone: z }); return true; } catch { return false; } };
const profileSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120),
  email: emailSchema.optional(),
  timezone: z.string().max(60).refine((z) => z === '' || isZone(z), 'Unknown time zone').optional(),
  /** Needed to change the email address, which is what a person signs in with. */
  password: z.string().max(200).optional(),
});
const confirmSchema = z.object({ password: z.string().min(1, 'Enter your password').max(200) });
const codeSchema = z.object({ code: z.string().trim().min(1, 'Enter the code').max(40) });
const avatarSchema = z.object({ image: z.string().max(400_000, 'The picture is too large') });

/** What the bytes are, whatever the browser called them. SVG is left out: it can carry scripts. */
export function imageType(b: Buffer): string | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

interface GeneralSettings {
  instance: string;
  singular: string;
  plural: string;
}

let decoy: Promise<string> | null = null;
async function authenticate(db: RequestContext['db'], email: string, password: string): Promise<UserRow | null> {
  const row = await one<UserRow & { password_hash: string }>(db, 'SELECT id, email, name, role, password_hash FROM users WHERE lower(email) = lower(?)', email);
  // An unknown address takes as long as a wrong password, so the answer time does not tell which accounts exist.
  const usable = row && row.password_hash.startsWith('scrypt$') ? row.password_hash : null;
  const ok = await verifyPassword(password, usable ?? (await (decoy ??= hashPassword('nobody'))));
  return row && usable && ok ? row : null;
}

const setupSchema = z.object({ code: z.string().trim().min(1, 'Enter the setup code').max(40), name: z.string().trim().min(1, 'Enter your name').max(120), email: emailSchema, password: z.string().min(8, 'Use at least 8 characters').max(200) });
/** Without the letters and digits that look alike. */
const newCode = () => Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? '-' : '') + 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[randomInt(31)]).join('');

const auth: RoutePlugin = async (app: FastifyInstance, ctx: RequestContext) => {
  ctx.publicPaths.add('/api/meta');
  const { db } = ctx, throttle = new Throttle();
  const empty = async () => await one(db, 'SELECT 1 AS x FROM users LIMIT 1') === null;

  /* The first administrator of a new installation. Whoever can read the server's output has the code; a stranger who
     finds the page first does not. */
  if (await empty()) ctx.setupCode = newCode();
  ctx.publicPaths.add('/api/auth/setup');
  app.post('/api/auth/setup', async (req, reply) => {
    if (!ctx.setupCode || !await empty()) throw new ApiError(409, 'conflict', 'Atlas is already set up. Sign in instead');
    const body = parse(setupSchema, req.body), given = Buffer.from(sha256(body.code.toUpperCase())), real = Buffer.from(sha256(ctx.setupCode));
    throttle.check('setup', req.ip);
    if (!timingSafeEqual(given, real)) { throttle.fail('setup', req.ip); throw ApiError.badRequest('That code is wrong', { code: 'That code is wrong. The server printed it when it started' }); }
    const hash = await hashPassword(body.password), id = newId('usr'), now = nowIso();
    await tx(db, async () => {
      if (!await empty()) throw new ApiError(409, 'conflict', 'Atlas is already set up. Sign in instead');
      await run(db, "INSERT INTO users (id, email, name, role, password_hash, created_at, updated_at, last_login_at) VALUES (?, ?, ?, 'admin', ?, ?, ?, ?)", id, body.email, body.name, hash, now, now, now);
      await logActivity(db, { actorUserId: id, actorName: body.name, action: 'set up Atlas', title: body.name });
    });
    ctx.setupCode = null;
    setSessionCookie(reply, await createSession(db, id), req.protocol === 'https');
    return reply.code(201).send({ user: publicUser((await userById(db, id))!) });
  });

  /** The signed-in person's own password, before anything that could lock them out or let somebody else in. */
  const confirm = async (req: FastifyRequest, password: string | undefined, field = 'password') => {
    const user = req.user!, key = `user:${user.id}`;
    throttle.check(key, req.ip);
    const row = await one<{ password_hash: string }>(db, 'SELECT password_hash FROM users WHERE id = ?', user.id);
    if (!row || !(await verifyPassword(password ?? '', row.password_hash))) {
      throttle.fail(key, req.ip);
      throw ApiError.badRequest('Wrong current password', { [field]: 'Wrong current password' });
    }
    throttle.clear(key, req.ip);
  };
  const me = async (id: string) => {
    const u = (await one<UserRow & { password_hash: string; timezone: string; oidc_subject: string | null; avatar_type: string; updated_at: string }>(db, 'SELECT * FROM users WHERE id = ?', id))!;
    return { ...publicUser(u), timezone: u.timezone, hasPassword: u.password_hash !== '!', sso: u.oidc_subject !== null, twoFactor: await twoFactor.twoFactorOn(db, id), recoveryLeft: await twoFactor.recoveryLeft(db, id), avatar: u.avatar_type ? `/api/users/${u.id}/avatar?v=${Date.parse(u.updated_at)}` : null };
  };

  /* X-API-Key: maps to the user who created the key. Installed before `ready`, read by the hook in app.ts. */
  ctx.apiKeyAuth = async (req) => {
    const header = req.headers['x-api-key'];
    const bearer = /^Bearer (atlas_\S+)$/.exec(String(req.headers.authorization ?? ''))?.[1]; // what MCP clients send
    const raw = (Array.isArray(header) ? header[0] : header) ?? bearer;
    if (typeof raw !== 'string' || !raw) return null;
    const key = await one<{ id: string; scope: string; created_by: string | null; ips: string; expires_at: string | null }>(
      ctx.db,
      'SELECT id, scope, created_by, ips, expires_at FROM api_keys WHERE key_hash = ?',
      sha256(raw),
    );
    if (!key || !key.created_by) return null;
    if (key.expires_at && key.expires_at <= nowIso()) return null;
    const allowed = JSON.parse(key.ips) as string[];
    if (allowed.length && !allowed.includes(req.ip.replace(/^::ffff:/, ''))) return null;
    await ctx.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(nowIso(), key.id);
    const user = await userById(ctx.db, key.created_by);
    return user && key.scope !== 'all' ? { ...user, scope: key.scope } : user;
  };

  app.get('/api/meta', async () => {
    const general = await getSettings<GeneralSettings>(ctx.db, 'general') ?? { instance: 'Atlas', singular: 'Client', plural: 'Clients' };
    return { instance: general.instance, singular: general.singular, plural: general.plural, sso: (await ssoSettings(db)).enabled ? (await ssoSettings(db)).label : null, branding: await brandingUrls(db), forgot: await mailOn(db) && await publicUrl(db) !== '', setup: await empty() };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = parse(loginSchema, req.body), account = `login:${body.email}`;
    throttle.check(account, req.ip);
    const user = await authenticate(db, body.email, body.password);
    if (!user) {
      throttle.fail(account, req.ip);
      throw new ApiError(401, 'invalid_credentials', 'Wrong email or password');
    }
    const sso = await ssoSettings(db);
    if (sso.enabled && sso.only && user.role === 'user') throw new ApiError(403, 'sso_only', `Use ${sso.label} to sign in`);
    if (await twoFactor.twoFactorOn(db, user.id)) {
      if (!body.code) throw new ApiError(401, 'otp_required', 'Enter the code from your authenticator app');
      const used = await twoFactor.verify(db, user.id, body.code);
      if (!used) {
        throttle.fail(account, req.ip);
        throw new ApiError(401, 'otp_wrong', 'That code is wrong or was already used');
      }
      if (used === 'recovery') await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'used a recovery code', title: user.name });
    }
    throttle.clear(account, req.ip);
    const token = await createSession(db, user.id);
    await tx(db, async () => {
      await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), user.id);
      await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'signed in', title: user.name });
    });
    setSessionCookie(reply, token, req.protocol === 'https', body.remember);
    return { user: publicUser(user), token, setUpTwoFactor: await twoFactor.mustSetUp(db, tokenHash(token)) };
  });

  app.get('/api/auth/me', async (req) => ({ user: await me(req.user!.id) }));

  app.put('/api/auth/profile', async (req) => {
    const body = parse(profileSchema, req.body);
    const user = req.user!;
    if (body.email && body.email !== user.email.toLowerCase()) {
      if (!(await me(user.id)).hasPassword) throw ApiError.badRequest('Your address comes from single sign-on', { email: 'Your address comes from single sign-on' });
      await confirm(req, body.password);
      await assertEmailFree(db, body.email, user.id);
    }
    await tx(db, async () => {
      await db.prepare('UPDATE users SET name = ?, email = COALESCE(?, email), timezone = COALESCE(?, timezone), updated_at = ? WHERE id = ?').run(body.name, body.email ?? null, body.timezone ?? null, nowIso(), user.id);
      if (body.email && body.email !== user.email.toLowerCase()) await dropTokens(db, user.id);
      await logActivity(db, { actorUserId: user.id, actorName: body.name, action: 'updated profile', title: body.name });
    });
    return { user: await me(user.id) };
  });

  /** How this person likes the pages: theme, columns, dashboard, what is folded. Only the page itself reads it. */
  app.put('/api/auth/prefs', async (req) => tx(db, async () => {
    const { prefs } = parse(z.object({ prefs: z.record(z.unknown()) }), req.body), json = JSON.stringify(prefs);
    if (json.length > 100_000) throw ApiError.badRequest('These settings are too large');
    await run(db, 'UPDATE users SET prefs = ? WHERE id = ?', json, req.user!.id);
    return { ok: true };
  }));

  /* ---------- picture ---------- */

  app.put('/api/auth/avatar', async (req) => tx(db, async () => {
    const { image } = parse(avatarSchema, req.body), bytes = Buffer.from(image.replace(/^data:[^,]*,/, ''), 'base64'), type = image ? imageType(bytes) : '';
    if (type === null) throw ApiError.badRequest('Use a PNG, JPEG or WebP picture', { image: 'Use a PNG, JPEG or WebP picture' });
    await db.prepare('UPDATE users SET avatar = ?, avatar_type = ?, updated_at = ? WHERE id = ?').run(type ? bytes : null, type, nowIso(), req.user!.id);
    return { user: await me(req.user!.id) };
  }));

  app.get('/api/users/:id/avatar', async (req, reply) => {
    const row = await one<{ avatar: Uint8Array | null; avatar_type: string }>(db, 'SELECT avatar, avatar_type FROM users WHERE id = ?', (req.params as { id: string }).id);
    if (!row?.avatar) throw ApiError.notFound('Picture');
    return reply.header('Cache-Control', 'private, max-age=31536000, immutable').type(row.avatar_type).send(Buffer.from(row.avatar));
  });

  /* ---------- two-factor ---------- */

  app.post('/api/auth/2fa/setup', async (req) => {
    const { password } = parse(confirmSchema, req.body), user = req.user!;
    if (!(await me(user.id)).hasPassword) throw ApiError.badRequest('You sign in with single sign-on, which asks for the second factor itself');
    await confirm(req, password);
    if (await twoFactor.twoFactorOn(db, user.id)) throw new ApiError(409, 'conflict', 'Two-factor sign-in is already on');
    return await twoFactor.setup(db, user.id, user.email, (await getSettings<GeneralSettings>(db, 'general'))?.instance ?? 'Atlas');
  });

  app.post('/api/auth/2fa/enable', async (req) => tx(db, async () => {
    const { code } = parse(codeSchema, req.body), user = req.user!;
    if (await twoFactor.twoFactorOn(db, user.id)) throw new ApiError(409, 'conflict', 'Two-factor sign-in is already on');
    const recoveryCodes = await twoFactor.enable(db, user.id, code);
    if (!recoveryCodes) throw ApiError.badRequest('That code is wrong', { code: 'That code is wrong. Check that the clock of your phone is right' });
    // Whoever else is signed in as this person got in without a second factor.
    await db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(user.id, tokenHash(requestToken(req) ?? ''));
    await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'turned on two-factor for', title: user.name });
    return { recoveryCodes };
  }));

  app.post('/api/auth/2fa/recovery-codes', async (req) => {
    const { password } = parse(confirmSchema, req.body), user = req.user!;
    await confirm(req, password);
    if (!await twoFactor.twoFactorOn(db, user.id)) throw ApiError.badRequest('Two-factor sign-in is off');
    await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'made new recovery codes for', title: user.name });
    return { recoveryCodes: await twoFactor.newRecoveryCodes(db, user.id) };
  });

  app.post('/api/auth/2fa/disable', async (req) => {
    const { password } = parse(confirmSchema, req.body), user = req.user!;
    if (await twoFactor.twoFactorRequired(db)) throw ApiError.forbidden('Your administrator requires two-factor sign-in');
    await confirm(req, password);
    await twoFactor.turnOff(db, user.id);
    await logActivity(db, { actorUserId: user.id, actorName: user.name, action: 'turned off two-factor for', title: user.name });
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = requestToken(req);
    const user = req.user;
    if (token) {
      await tx(ctx.db, async () => {
        await deleteSession(ctx.db, token);
        if (user) await logActivity(ctx.db, { actorUserId: user.id, actorName: user.name, action: 'signed out', title: user.name });
      });
    }
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.post('/api/auth/password', async (req) => {
    const body = parse(passwordSchema, req.body);
    const user = req.user!;
    await confirm(req, body.current, 'current');
    const hash = await hashPassword(body.next);
    await tx(ctx.db, async () => {
      await ctx.db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hash, nowIso(), user.id);
      await dropTokens(ctx.db, user.id);
      // other sessions of this user are dropped; the current one stays
      const keep = tokenHash(requestToken(req) ?? '');
      await ctx.db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(user.id, keep);
      await logActivity(ctx.db, { actorUserId: user.id, actorName: user.name, action: 'changed password', title: user.name });
    });
    return { ok: true };
  });
};

export default auth;
