/* Outgoing mail: settings, the look of a message, and a queue that tries again when the server is away. */
import { z } from 'zod';
import { all, newId, nowIso, one, run, type DB } from '../db.js';
import { getSettings, saveSettings } from '../identity/shared.js';
import { fetchJson } from '../integrations/http.js';
import { decryptSecret, encryptSecret } from '../slices/crypto.js';
import { invitation, type Invitation } from './invitation.js';
import { sendSmtp, type Message } from './smtp.js';

export interface MailSettings {
  kind: 'off' | 'smtp' | 'graph';
  from: string; fromName: string;
  host: string; port: number; security: 'tls' | 'starttls' | 'none'; user: string; password: string; trustCert: boolean;
  tenant: string; clientId: string; clientSecret: string;
}
const DEFAULTS: MailSettings = { kind: 'off', from: '', fromName: 'Atlas', host: '', port: 587, security: 'starttls', user: '', password: '', trustCert: false, tenant: '', clientId: '', clientSecret: '' };
export const mailSettings = async (db: DB): Promise<MailSettings> => ({ ...DEFAULTS, ...await getSettings<Partial<MailSettings>>(db, 'mail') });
export const saveMail = (db: DB, s: MailSettings, userId: string) => saveSettings(db, 'mail', s, userId);
export const mailOn = async (db: DB) => (await mailSettings(db)).kind !== 'off';
export const isEmail = (s: string) => z.string().email().max(254).safeParse(s).success && !/[\r\n<>]/.test(s);

/** The address people open Atlas with, for links in mails. '' until an administrator entered it. */
export async function publicUrl(db: DB): Promise<string> {
  return ((await getSettings<{ publicUrl?: string }>(db, 'general'))?.publicUrl ?? '').replace(/\/+$/, '');
}

export interface Mail { to: string[]; subject: string; text: string; action?: { label: string; url: string }; invite?: Invitation }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function render(db: DB, m: Mail): Promise<Pick<Message, 'text' | 'html' | 'images'>> {
  const name = (await getSettings<{ instance?: string }>(db, 'general'))?.instance ?? 'Atlas';
  const text = `${m.text.trim()}${m.action ? `\n\n${m.action.label}: ${m.action.url}` : ''}\n\n-- \n${name}\n`;
  if (m.invite && m.action) return { text, ...invitation(name, m.invite, m.action, !await one(db, "SELECT 1 FROM branding WHERE key = 'signin'")) };
  const paragraphs = m.text.trim().split(/\n\s*\n/).map((p) => `<p style="margin:0 0 16px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const button = m.action ? `<p style="margin:24px 0"><a href="${esc(m.action.url)}" style="display:inline-block;padding:14px 26px;border-radius:10px;background:#f08a24;color:#1a1005;font-weight:600;text-decoration:none">${esc(m.action.label)}</a></p><p style="margin:0 0 16px;font-size:13px;color:#586273">Or open this address:<br>${esc(m.action.url)}</p>` : '';
  return {
    text,
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#eceef2;font-family:Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#2c3442"><div style="max-width:560px;margin:0 auto;padding:32px;border-radius:16px;background:#ffffff"><p style="margin:0 0 20px;font-size:18px;font-weight:700">${esc(name)}</p>${paragraphs}${button}</div></body></html>`,
  };
}

/** Sends right away; throws what went wrong. */
export async function sendNow(db: DB, m: Mail): Promise<void> {
  const s = await mailSettings(db), to = m.to.filter(isEmail);
  if (s.kind === 'off') throw new Error('Email is not set up');
  if (!to.length) throw new Error('No valid recipient');
  const message: Message = { from: s.from, fromName: s.fromName, to, subject: m.subject.slice(0, 200), ...await render(db, m) };
  if (s.kind === 'smtp') return await sendSmtp({ host: s.host, port: s.port, security: s.security, user: s.user, password: decryptSecret(s.password), trustCert: s.trustCert }, message);
  const token = (await fetchJson(`https://login.microsoftonline.com/${encodeURIComponent(s.tenant)}/oauth2/v2.0/token`, { form: { grant_type: 'client_credentials', client_id: s.clientId, client_secret: decryptSecret(s.clientSecret), scope: 'https://graph.microsoft.com/.default' } })) as { access_token: string };
  await fetchJson(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(s.from)}/sendMail`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
    body: { message: { subject: message.subject, body: { contentType: 'HTML', content: message.html }, toRecipients: to.map((address) => ({ emailAddress: { address } })), ...(message.images ? { attachments: message.images.map((p) => ({ '@odata.type': '#microsoft.graph.fileAttachment', name: p.cid, contentType: p.type, contentId: p.cid, isInline: true, contentBytes: p.data.toString('base64') })) } : {}) }, saveToSentItems: false },
  });
}

const RETRY_MIN = [1, 5, 30, 120, 360];
/** Hands a mail over; it goes out within seconds, or as soon as the mail server is back. */
export async function queueMail(db: DB, m: Mail): Promise<void> {
  await run(db, 'INSERT INTO mail_queue (id, recipients, subject, body, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', newId('mail'), JSON.stringify(m.to), m.subject, encryptSecret(JSON.stringify({ text: m.text, action: m.action, invite: m.invite })), nowIso(), nowIso());
}
let busy = false;
export async function flushMail(db: DB): Promise<number> {
  if (busy) return 0;
  busy = true; // before anything is waited for, or two rounds send the same mail
  let sent = 0;
  try {
    if (!await mailOn(db)) return 0;
    for (const q of await all<{ id: string; recipients: string; subject: string; body: string; attempts: number }>(db, 'SELECT * FROM mail_queue WHERE next_at <= ? ORDER BY created_at LIMIT 25', nowIso())) {
      try {
        await sendNow(db, { to: JSON.parse(q.recipients) as string[], subject: q.subject, ...(JSON.parse(decryptSecret(q.body)) as Pick<Mail, 'text' | 'action' | 'invite'>) });
        await run(db, 'DELETE FROM mail_queue WHERE id = ?', q.id);
        sent++;
      } catch (e) {
        const wait = RETRY_MIN[q.attempts];
        await run(db, 'UPDATE mail_queue SET attempts = attempts + 1, next_at = ?, error = ? WHERE id = ?', wait === undefined ? null : new Date(Date.now() + wait * 60_000).toISOString(), (e as Error).message.slice(0, 500), q.id);
      }
    }
    // Mails nobody could deliver are kept for a week, so that the error can be read.
    await run(db, 'DELETE FROM mail_queue WHERE next_at IS NULL AND created_at < ?', new Date(Date.now() - 7 * 86400e3).toISOString());
  } finally { busy = false; }
  return sent;
}
export const mailProblems = async (db: DB) => (await all<{ subject: string; error: string; created_at: string; next_at: string | null }>(db, "SELECT subject, error, created_at, next_at FROM mail_queue WHERE error <> '' ORDER BY created_at DESC LIMIT 20")).map((q) => ({ subject: q.subject, error: q.error, at: q.created_at, next: q.next_at }));
export const mailWaiting = async (db: DB) => (await one<{ n: number }>(db, 'SELECT COUNT(*) n FROM mail_queue WHERE next_at IS NOT NULL'))!.n;
