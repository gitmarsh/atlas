/* Outgoing mail: settings, the look of a message, and a queue that tries again when the server is away. */
import { z } from 'zod';
import { all, newId, nowIso, one, run, type DB } from '../db.js';
import { getSettings, saveSettings } from '../identity/shared.js';
import { fetchJson } from '../integrations/http.js';
import { decryptSecret, encryptSecret } from '../slices/crypto.js';
import { sendSmtp, type Message } from './smtp.js';

export interface MailSettings {
  kind: 'off' | 'smtp' | 'graph';
  from: string; fromName: string;
  host: string; port: number; security: 'tls' | 'starttls' | 'none'; user: string; password: string; trustCert: boolean;
  tenant: string; clientId: string; clientSecret: string;
}
const DEFAULTS: MailSettings = { kind: 'off', from: '', fromName: 'Atlas', host: '', port: 587, security: 'starttls', user: '', password: '', trustCert: false, tenant: '', clientId: '', clientSecret: '' };
export const mailSettings = (db: DB): MailSettings => ({ ...DEFAULTS, ...getSettings<Partial<MailSettings>>(db, 'mail') });
export const saveMail = (db: DB, s: MailSettings, userId: string) => saveSettings(db, 'mail', s, userId);
export const mailOn = (db: DB) => mailSettings(db).kind !== 'off';
export const isEmail = (s: string) => z.string().email().max(254).safeParse(s).success && !/[\r\n<>]/.test(s);

/** The address people open Atlas with, for links in mails. '' until an administrator entered it. */
export function publicUrl(db: DB): string {
  return (getSettings<{ publicUrl?: string }>(db, 'general')?.publicUrl ?? '').replace(/\/+$/, '');
}

export interface Mail { to: string[]; subject: string; text: string; action?: { label: string; url: string } }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function render(db: DB, m: Mail): Pick<Message, 'text' | 'html'> {
  const name = getSettings<{ instance?: string }>(db, 'general')?.instance ?? 'Atlas';
  const paragraphs = m.text.trim().split(/\n\s*\n/).map((p) => `<p style="margin:0 0 16px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const button = m.action ? `<p style="margin:24px 0"><a href="${esc(m.action.url)}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#bc4819;color:#ffffff;font-weight:600;text-decoration:none">${esc(m.action.label)}</a></p><p style="margin:0 0 16px;font-size:13px;color:#5f6875">Or open this address:<br>${esc(m.action.url)}</p>` : '';
  return {
    text: `${m.text.trim()}${m.action ? `\n\n${m.action.label}: ${m.action.url}` : ''}\n\n-- \n${name}\n`,
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f4f6;font-family:Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#171a21"><div style="max-width:560px;margin:0 auto;padding:28px;border-radius:12px;background:#ffffff"><p style="margin:0 0 20px;font-size:18px;font-weight:700">${esc(name)}</p>${paragraphs}${button}</div></body></html>`,
  };
}

/** Sends right away; throws what went wrong. */
export async function sendNow(db: DB, m: Mail): Promise<void> {
  const s = mailSettings(db), to = m.to.filter(isEmail);
  if (s.kind === 'off') throw new Error('Email is not set up');
  if (!to.length) throw new Error('No valid recipient');
  const message: Message = { from: s.from, fromName: s.fromName, to, subject: m.subject.slice(0, 200), ...render(db, m) };
  if (s.kind === 'smtp') return sendSmtp({ host: s.host, port: s.port, security: s.security, user: s.user, password: decryptSecret(s.password), trustCert: s.trustCert }, message);
  const token = (await fetchJson(`https://login.microsoftonline.com/${encodeURIComponent(s.tenant)}/oauth2/v2.0/token`, { form: { grant_type: 'client_credentials', client_id: s.clientId, client_secret: decryptSecret(s.clientSecret), scope: 'https://graph.microsoft.com/.default' } })) as { access_token: string };
  await fetchJson(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(s.from)}/sendMail`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
    body: { message: { subject: message.subject, body: { contentType: 'HTML', content: message.html }, toRecipients: to.map((address) => ({ emailAddress: { address } })) }, saveToSentItems: false },
  });
}

const RETRY_MIN = [1, 5, 30, 120, 360];
/** Hands a mail over; it goes out within seconds, or as soon as the mail server is back. */
export function queueMail(db: DB, m: Mail): void {
  run(db, 'INSERT INTO mail_queue (id, recipients, subject, body, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', newId('mail'), JSON.stringify(m.to), m.subject, encryptSecret(JSON.stringify({ text: m.text, action: m.action })), nowIso(), nowIso());
}
let busy = false;
export async function flushMail(db: DB): Promise<number> {
  if (busy || !mailOn(db)) return 0;
  busy = true;
  let sent = 0;
  try {
    for (const q of all<{ id: string; recipients: string; subject: string; body: string; attempts: number }>(db, 'SELECT * FROM mail_queue WHERE next_at <= ? ORDER BY created_at LIMIT 25', nowIso())) {
      try {
        await sendNow(db, { to: JSON.parse(q.recipients) as string[], subject: q.subject, ...(JSON.parse(decryptSecret(q.body)) as Pick<Mail, 'text' | 'action'>) });
        run(db, 'DELETE FROM mail_queue WHERE id = ?', q.id);
        sent++;
      } catch (e) {
        const wait = RETRY_MIN[q.attempts];
        run(db, 'UPDATE mail_queue SET attempts = attempts + 1, next_at = ?, error = ? WHERE id = ?', wait === undefined ? null : new Date(Date.now() + wait * 60_000).toISOString(), (e as Error).message.slice(0, 500), q.id);
      }
    }
    // Mails nobody could deliver are kept for a week, so that the error can be read.
    run(db, 'DELETE FROM mail_queue WHERE next_at IS NULL AND created_at < ?', new Date(Date.now() - 7 * 86400e3).toISOString());
  } finally { busy = false; }
  return sent;
}
export const mailProblems = (db: DB) => all<{ subject: string; error: string; created_at: string; next_at: string | null }>(db, "SELECT subject, error, created_at, next_at FROM mail_queue WHERE error <> '' ORDER BY created_at DESC LIMIT 20").map((q) => ({ subject: q.subject, error: q.error, at: q.created_at, next: q.next_at }));
export const mailWaiting = (db: DB) => one<{ n: number }>(db, 'SELECT COUNT(*) n FROM mail_queue WHERE next_at IS NOT NULL')!.n;
