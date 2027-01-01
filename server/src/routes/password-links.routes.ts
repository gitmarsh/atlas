/* Links for people without an account: a share shows chosen parts of a login, a request lets them send one in.
   What arrives is never written over the record; someone with access looks at it and accepts it. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { all, newId, nowIso, one, run, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { passwordAccess } from '../identity/access.js';
import { getSettings } from '../identity/shared.js';
import { mapSeq } from '../lib/seq.js';
import { logActivity } from '../records.js';
import { decryptSecret, encryptSecret } from '../slices/crypto.js';
import { otpCode, parseOtp } from '../slices/totp.js';

const FIELDS = ['username', 'password', 'url', 'notes', 'otp'] as const;
const MAX_HOURS = 24 * 30;
const PER_PASSWORD = 50;

interface ShareRow { id: string; password_id: string; kind: 'share' | 'request'; fields: string; message: string; once: number; uses: number; submission: string; created_at: string; expires_at: string; created_by: string }
interface PasswordRow { id: string; company_id: string; name: string; username: string; secret: string; url: string; notes: string; otp: string }

const createSchema = z.object({
  kind: z.enum(['share', 'request']),
  fields: z.array(z.enum(FIELDS)).min(1, 'Choose at least one field'),
  message: z.string().trim().max(2000, 'Keep it under 2000 characters').default(''),
  hours: z.number().min(0.25, 'At least 15 minutes').max(MAX_HOURS, 'At most 30 days'),
  once: z.boolean().default(true),
});
const tokenSchema = z.object({ token: z.string().min(20, 'It is not complete').max(100, 'It is not complete') });
const text = (max: number) => z.string().max(max, `Keep it under ${max} characters`).optional();
const submitSchema = tokenSchema.extend({ username: text(2000), password: text(2000), url: text(2000), notes: text(10000), otp: text(1000) });

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

const links: (app: FastifyInstance, ctx: RequestContext) => void = (app, ctx) => {
  const { db } = ctx;
  for (const p of ['/api/public/link', '/api/public/link/open', '/api/public/link/submit']) ctx.publicPaths.add(p);

  const password = async (req: FastifyRequest): Promise<PasswordRow> => {
    const row = await one<PasswordRow>(db, 'SELECT id, company_id, name, username, secret, url, notes, otp FROM passwords WHERE id = ?', (req.params as { id: string }).id);
    if (!row || !(await passwordAccess(db, req.user!)).has(row.company_id)) throw ApiError.notFound('Password');
    return row;
  };
  const link = async (req: FastifyRequest, p: PasswordRow): Promise<ShareRow> => {
    const row = await one<ShareRow>(db, 'SELECT * FROM password_shares WHERE id = ? AND password_id = ?', (req.params as { lid: string }).lid, p.id);
    if (!row) throw ApiError.notFound('Link');
    return row;
  };
  const log = (p: PasswordRow, action: string, user: { id: string; name: string } | null, who = 'Someone with the link') =>
    logActivity(db, { actorUserId: user?.id ?? null, actorName: user?.name ?? who, action, title: p.name, record: { type: 'password', id: p.id }, companyId: p.company_id });
  const out = async (s: ShareRow) => ({ id: s.id, kind: s.kind, fields: JSON.parse(s.fields) as string[], message: s.message, once: s.once === 1, uses: s.uses, received: s.submission !== '', created: s.created_at, expires: s.expires_at,
    by: (await one<{ name: string }>(db, 'SELECT name FROM users WHERE id = ?', s.created_by))?.name ?? '' });
  // An expired link goes, unless it holds an answer nobody has looked at yet.
  const sweep = () => run(db, "DELETE FROM password_shares WHERE expires_at <= ? AND submission = ''", nowIso());

  /* ---------- inside Atlas ---------- */
  app.get('/api/passwords/:id/links', async (req) => {
    const p = await password(req);
    await sweep();
    return { items: await mapSeq((await all<ShareRow>(db, 'SELECT * FROM password_shares WHERE password_id = ? ORDER BY created_at DESC', p.id)), out) };
  });

  const sharing = async () => (await getSettings<{ sharing?: boolean }>(db, 'security'))?.sharing !== false;

  app.post('/api/passwords/:id/links', async (req, reply) => {
    if (!await sharing()) throw ApiError.forbidden('An administrator turned off sharing outside Atlas');
    const p = await password(req), body = parse(createSchema, req.body), user = req.user!;
    await sweep();
    if ((await one<{ n: number }>(db, 'SELECT COUNT(*) n FROM password_shares WHERE password_id = ?', p.id))!.n >= PER_PASSWORD) throw ApiError.badRequest('This password has too many links. Delete some first');
    const token = randomBytes(32).toString('base64url'), id = newId('lnk'), now = Date.now();
    await tx(db, async () => {
      await run(db, 'INSERT INTO password_shares (id, password_id, kind, token_hash, fields, message, once, created_at, expires_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, p.id, body.kind, hash(token), JSON.stringify([...new Set(body.fields)]), body.message, body.once ? 1 : 0, new Date(now).toISOString(), new Date(now + body.hours * 3600e3).toISOString(), user.id);
      await log(p, body.kind === 'share' ? 'created a share link for' : 'created a request link for', user);
    });
    // The token is shown this once; Atlas cannot show the link again.
    return reply.code(201).send({ ...await out((await one<ShareRow>(db, 'SELECT * FROM password_shares WHERE id = ?', id))!), path: `/share.html#${token}` });
  });

  app.delete('/api/passwords/:id/links/:lid', async (req) => tx(db, async () => {
    const p = await password(req), s = await link(req, p);
    await run(db, 'DELETE FROM password_shares WHERE id = ?', s.id); await log(p, 'deleted a link of', req.user!);
    return { ok: true };
  }));

  /** What arrived through a request. The page puts it in the edit form; nothing changes until that is saved. */
  app.get('/api/passwords/:id/links/:lid/submission', async (req) => {
    const p = await password(req), s = await link(req, p);
    if (!s.submission) throw ApiError.notFound('Answer');
    const answer = decryptSecret(s.submission);
    if (!answer) throw new ApiError(500, 'internal', 'This answer cannot be decrypted with the current ATLAS_SECRET');
    await log(p, 'opened a received login for', req.user!);
    return JSON.parse(answer) as Record<string, string>;
  });

  /* ---------- for the person with the link ---------- */
  // One answer for unknown, used and expired links, so that trying tokens teaches nothing.
  const open = async (token: string, kind?: 'share' | 'request'): Promise<{ s: ShareRow; p: PasswordRow }> => {
    const s = await one<ShareRow>(db, 'SELECT * FROM password_shares WHERE token_hash = ? AND expires_at > ?', hash(token), nowIso());
    if (!await sharing() || !s || (kind && s.kind !== kind) || (s.once && s.uses > 0) || s.submission) throw new ApiError(404, 'not_found', 'This link has expired or was already used');
    return { s, p: (await one<PasswordRow>(db, 'SELECT id, company_id, name, username, secret, url, notes, otp FROM passwords WHERE id = ?', s.password_id))! };
  };

  /** Describes the link without using it up: chat apps and mail scanners open links to preview them. */
  app.post('/api/public/link', async (req) => {
    const { s, p } = await open(parse(tokenSchema, req.body).token);
    return { kind: s.kind, fields: JSON.parse(s.fields), message: s.message, once: s.once === 1, expires: s.expires_at, from: (await one<{ name: string }>(db, 'SELECT name FROM users WHERE id = ?', s.created_by))?.name ?? '', ...(s.kind === 'request' ? { name: p.name } : {}) };
  });

  app.post('/api/public/link/open', async (req) => tx(db, async () => {
    const { token } = parse(tokenSchema, req.body);
    return await (async () => {
      const { s, p } = await open(token, 'share');
      await run(db, 'UPDATE password_shares SET uses = uses + 1 WHERE id = ?', s.id);
      await log(p, 'viewed through a share link', null);
      const otp = parseOtp(decryptSecret(p.otp));
      const values: Record<string, string> = { username: p.username, password: decryptSecret(p.secret), url: p.url, notes: p.notes, otp: otp ? otpCode(otp).code : '' };
      return { name: p.name, values: Object.fromEntries((JSON.parse(s.fields) as string[]).map((f) => [f, values[f] ?? ''])) };
    })();
  }));

  app.post('/api/public/link/submit', async (req) => tx(db, async () => {
    const body = parse(submitSchema, req.body);
    return await (async () => {
      const { s, p } = await open(body.token, 'request');
      const asked = JSON.parse(s.fields) as (typeof FIELDS)[number][];
      const answer = Object.fromEntries(asked.map((f) => [f, body[f] ?? '']).filter(([, v]) => v !== ''));
      if (!Object.keys(answer).length) throw ApiError.badRequest('Fill in at least one field');
      if (answer.otp && !parseOtp(answer.otp)) throw ApiError.badRequest('Validation failed', { otp: 'This is not a valid one-time password key' });
      await run(db, 'UPDATE password_shares SET submission = ?, uses = uses + 1 WHERE id = ?', encryptSecret(JSON.stringify(answer)), s.id);
      await log(p, 'sent a login for', null);
      return { ok: true };
    })();
  }));
};

export default links;
