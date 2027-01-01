/* Secure notes: a text for somebody without an account, readable through a link once or until a set time. */
import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { RequestContext } from '../app.js';
import { all, newId, nowIso, one, run, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { getSettings } from '../identity/shared.js';
import { logActivity } from '../records.js';
import { decryptSecret, encryptSecret } from '../slices/crypto.js';

interface NoteRow { id: string; token_hash: string; title: string; body: string; once: number; opened_at: string | null; expires_at: string; created_at: string; user_id: string }
const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const createSchema = z.object({ title: z.string().trim().max(120).default(''), text: z.string().min(1, 'Write something').max(50_000, 'Keep it under 50000 characters'), hours: z.number().min(0.25).max(24 * 30, 'At most 30 days'), once: z.boolean().default(true) });

const routes = (app: FastifyInstance, ctx: RequestContext) => {
  const { db } = ctx;
  const sharing = async () => (await getSettings<{ sharing?: boolean }>(db, 'security'))?.sharing !== false;
  const out = (n: NoteRow) => ({ id: n.id, title: n.title, once: n.once === 1, opened: n.opened_at, expires: n.expires_at, created: n.created_at, readable: n.body !== '' && n.expires_at > nowIso() });
  /** Texts nobody can read any more are not kept; the entry stays a month to show what became of it. */
  const sweep = async () => { await run(db, "UPDATE secure_notes SET body = '' WHERE expires_at <= ?", nowIso()); await run(db, 'DELETE FROM secure_notes WHERE expires_at < ?', new Date(Date.now() - 30 * 86400e3).toISOString()); };

  app.get('/api/notes', async (req) => { await sweep(); return { items: (await all<NoteRow>(db, 'SELECT * FROM secure_notes WHERE user_id = ? ORDER BY created_at DESC', req.user!.id)).map(out) }; });
  app.post('/api/notes', async (req, rep) => {
    if (!await sharing()) throw ApiError.forbidden('An administrator turned off sharing outside Atlas');
    const b = parse(createSchema, req.body), token = `n.${randomBytes(32).toString('base64url')}`, id = newId('note'), now = Date.now();
    await sweep();
    await run(db, 'INSERT INTO secure_notes (id, token_hash, title, body, once, expires_at, created_at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, hash(token), b.title || 'Secure note', encryptSecret(b.text), b.once ? 1 : 0, new Date(now + b.hours * 3600e3).toISOString(), new Date(now).toISOString(), req.user!.id);
    await logActivity(db, { actorUserId: req.user!.id, actorName: req.user!.name, action: 'created a secure note', title: b.title || 'Secure note' });
    return rep.code(201).send({ ...out((await one<NoteRow>(db, 'SELECT * FROM secure_notes WHERE id = ?', id))!), path: `/share.html#${token}` });
  });
  app.delete('/api/notes/:id', async (req) => tx(db, async () => {
    if (!await run(db, 'DELETE FROM secure_notes WHERE id = ? AND user_id = ?', (req.params as { id: string }).id, req.user!.id)) throw ApiError.notFound('Note');
    return { ok: true };
  }));

  const open = async (token: string): Promise<NoteRow> => {
    const n = await sharing() ? await one<NoteRow>(db, "SELECT * FROM secure_notes WHERE token_hash = ? AND expires_at > ? AND body <> ''", hash(token), nowIso()) : null;
    if (!n) throw new ApiError(404, 'not_found', 'This link has expired or was already used');
    return n;
  };
  const tokenSchema = z.object({ token: z.string().min(20, 'It is not complete').max(100, 'It is not complete') });
  ctx.publicPaths.add('/api/public/note');
  ctx.publicPaths.add('/api/public/note/open');
  /** Without using it up: chat apps and mail scanners open links to preview them. */
  app.post('/api/public/note', async (req) => {
    const n = await open(parse(tokenSchema, req.body).token);
    return { kind: 'note', once: n.once === 1, expires: n.expires_at, from: (await one<{ name: string }>(db, 'SELECT name FROM users WHERE id = ?', n.user_id))?.name ?? '' };
  });
  app.post('/api/public/note/open', async (req) => tx(db, async () => {
    const n = await open(parse(tokenSchema, req.body).token), text = decryptSecret(n.body);
    await run(db, "UPDATE secure_notes SET opened_at = COALESCE(opened_at, ?), body = CASE WHEN once = 1 THEN '' ELSE body END WHERE id = ?", nowIso(), n.id);
    await logActivity(db, { actorName: 'Someone with the link', action: 'opened a secure note', title: n.title });
    return { text }; // the name is only for the sender
  }));
};

export default routes;
