/* A small SMTP client (RFC 5321) for handing one message to a mail server: TLS from the start or STARTTLS, PLAIN and
   LOGIN sign-in. No dependency, because this is all Atlas needs. */
import { randomBytes } from 'node:crypto';
import { connect as netConnect, isIP, type Socket } from 'node:net';
import { hostname } from 'node:os';
import { connect as tlsConnect } from 'node:tls';

export interface SmtpOptions { host: string; port: number; security: 'tls' | 'starttls' | 'none'; user: string; password: string; trustCert: boolean; timeoutMs?: number }
export interface Message { from: string; fromName: string; to: string[]; subject: string; text: string; html: string; images?: Picture[] }
/** A picture inside the mail, shown where the HTML says `cid:<cid>`. */
export interface Picture { cid: string; type: string; data: Buffer }

const oneLine = (s: string) => s.replace(/[\r\n\x00]+/g, ' ').trim();
/** A header text, encoded when it is not plain ASCII (RFC 2047). */
const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : (Buffer.from(s).toString('utf8').match(/.{1,12}/gsu) ?? []).map((p) => `=?UTF-8?B?${Buffer.from(p).toString('base64')}?=`).join('\r\n '));
const body64 = (s: string) => Buffer.from(s.replace(/\r?\n/g, '\r\n')).toString('base64').replace(/.{76}/g, '$&\r\n');

export function buildMessage(m: Message, date = new Date()): string {
  const boundary = `atlas-${randomBytes(12).toString('hex')}`, name = oneLine(m.fromName).replace(/["\\]/g, '');
  const alternative = `Content-Type: multipart/alternative; boundary="${boundary}"`, outer = `${boundary}-r`;
  const picture = (p: Picture) => `--${outer}\r\nContent-Type: ${p.type}\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <${p.cid}>\r\nContent-Disposition: inline; filename="${p.cid}"\r\n\r\n${p.data.toString('base64').replace(/.{76}/g, '$&\r\n')}\r\n`;
  const part = (type: string, content: string) => `--${boundary}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${body64(content)}\r\n`;
  return [
    `From: ${name ? (/^[\x20-\x7e]*$/.test(name) ? `"${name}"` : word(name)) + ' ' : ''}<${m.from}>`, `To: ${m.to.map((t) => `<${t}>`).join(', ')}`, `Subject: ${word(oneLine(m.subject))}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${randomBytes(16).toString('hex')}@${m.from.split('@')[1]}>`, 'MIME-Version: 1.0', 'Auto-Submitted: auto-generated',
    ...(m.images?.length ? [`Content-Type: multipart/related; type="multipart/alternative"; boundary="${outer}"`, '', `--${outer}`] : []),
    alternative, '', part('text/plain', m.text) + part('text/html', m.html) + `--${boundary}--`, '',
    ...(m.images?.length ? [m.images.map(picture).join('') + `--${outer}--`, ''] : []),
  ].join('\r\n');
}

class Line {
  private buffer = '';
  private waiting: { done: (r: { code: number; text: string }) => void; fail: (e: Error) => void } | null = null;
  private broken: Error | null = null;
  constructor(public socket: Socket, private timeoutMs: number) { this.listen(); }
  private listen(): void {
    this.socket.setEncoding('utf8');
    this.socket.on('data', (d: string) => { this.buffer += d; this.deliver(); });
    this.socket.on('error', (e) => this.stop(e));
    this.socket.on('close', () => this.stop(new Error('The mail server closed the connection')));
    this.socket.setTimeout(this.timeoutMs, () => { this.stop(new Error('The mail server did not answer in time')); this.socket.destroy(); });
  }
  private stop(e: Error): void { this.broken ??= e; this.waiting?.fail(this.broken); this.waiting = null; }
  private deliver(): void {
    const m = /^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\r?\n/.exec(this.buffer);
    if (!m || !this.waiting) return;
    this.buffer = this.buffer.slice(m[0].length);
    const w = this.waiting; this.waiting = null;
    w.done({ code: Number(m[1]), text: m[0].replace(/^\d{3}[ -]/gm, '').trim() });
  }
  read(): Promise<{ code: number; text: string }> {
    return new Promise((done, fail) => { if (this.broken) return fail(this.broken); this.waiting = { done, fail }; this.deliver(); });
  }
  /** Sends a line and insists on one of the expected reply codes. `shown` stands in for secrets in error messages. */
  async say(text: string, expect: number[], shown = text): Promise<string> {
    this.socket.write(`${text}\r\n`);
    const r = await this.read();
    if (!expect.includes(r.code)) throw new Error(`The mail server answered ${r.code} to ${shown.split(' ')[0]}: ${r.text.slice(0, 300)}`);
    return r.text;
  }
  /** Lets go of the plain socket, so that TLS can take it over. What was sent ahead of TLS is not trusted. */
  release(): Socket { this.socket.removeAllListeners(); this.socket.setTimeout(0); this.buffer = ''; return this.socket; }
}

export async function sendSmtp(o: SmtpOptions, m: Message): Promise<void> {
  const timeoutMs = o.timeoutMs ?? 20_000, servername = isIP(o.host) ? undefined : o.host, secure = { servername, host: o.host, rejectUnauthorized: !o.trustCert };
  const ready = (s: Socket, event: string) => new Promise<Socket>((done, fail) => {
    s.setTimeout(timeoutMs, () => { fail(new Error(`${o.host} did not answer on port ${o.port}`)); s.destroy(); });
    s.once('error', fail); s.once(event, () => { s.removeListener('error', fail); s.setTimeout(0); done(s); });
  });
  let line = new Line(await (o.security === 'tls' ? await ready(tlsConnect({ ...secure, port: o.port }), 'secureConnect') : await ready(netConnect(o.port, o.host), 'connect')), timeoutMs);
  try {
    const hello = async () => line.say(`EHLO ${hostname().replace(/[^\w.-]/g, '') || 'atlas'}`, [250]);
    const greeting = await line.read();
    if (greeting.code !== 220) throw new Error(`The mail server answered ${greeting.code}: ${greeting.text.slice(0, 300)}`);
    let can = await hello();
    if (o.security === 'starttls') {
      if (!/^STARTTLS$/im.test(can)) throw new Error('The mail server does not offer STARTTLS');
      await line.say('STARTTLS', [220]);
      line = new Line(await ready(tlsConnect({ ...secure, socket: line.release() }), 'secureConnect'), timeoutMs);
      can = await hello();
    }
    if (o.user) {
      const b64 = (s: string) => Buffer.from(s).toString('base64');
      if (/^AUTH\b.*\bPLAIN\b/im.test(can)) await line.say(`AUTH PLAIN ${b64(`\0${o.user}\0${o.password}`)}`, [235], 'AUTH');
      else { await line.say('AUTH LOGIN', [334]); await line.say(b64(o.user), [334], 'AUTH'); await line.say(b64(o.password), [235], 'AUTH'); }
    }
    await line.say(`MAIL FROM:<${m.from}>`, [250]);
    for (const to of m.to) await line.say(`RCPT TO:<${to}>`, [250, 251]);
    await line.say('DATA', [354]);
    await line.say(`${buildMessage(m).replace(/^\./gm, '..')}\r\n.`, [250], 'DATA');
    line.socket.write('QUIT\r\n');
  } finally { line.socket.end(); setTimeout(() => line.socket.destroy(), 1000).unref(); }
}
