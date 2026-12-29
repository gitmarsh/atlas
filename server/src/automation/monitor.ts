/* Website monitoring: does it answer, how fast, until when are the certificate and the domain valid, and what does DNS
   say, including the records that protect a domain's email (SPF, DKIM, DMARC). */
import { Resolver } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { connect } from 'node:tls';
import { all, nowIso, one, run, tx, type DB } from '../db.js';
import { logActivity } from '../records.js';
import { MONITOR } from './rules.js';

export const EVERY_MIN = 5;
const DETAILS_HOURS = 6, DOMAIN_HOURS = 24, KEEP_DAYS = 30, AT_ONCE = 5;

export interface HttpResult { ok: boolean; code: number; ms: number; error: string }
export interface TlsResult { valid: boolean; expires: string | null; issuer: string; error: string }
export interface DnsResult { a: { address: string; ttl: number }[]; aaaa: { address: string; ttl: number }[]; mx: { priority: number; exchange: string }[]; ns: string[]; spf: string; dmarc: string; dkim: string[] }
/** The outside world, so that tests can stand in for it. */
export interface Probes {
  http(url: string): Promise<HttpResult>;
  tls(host: string, port: number): Promise<TlsResult>;
  dns(host: string, domain: string): Promise<DnsResult>;
  domainExpires(domain: string): Promise<string | null>;
}

const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'or', 'ne', 'gob', 'nom']);
/** "www.shop.example.co.uk" -> "example.co.uk". '' for addresses and single names. */
export function registeredDomain(host: string): string {
  const parts = host.toLowerCase().replace(/\.$/, '').split('.');
  if (isIP(host) || host.includes(':') || parts.length < 2) return '';
  const n = parts.length > 2 && parts[parts.length - 1]!.length === 2 && SECOND_LEVEL.has(parts[parts.length - 2]!) ? 3 : 2;
  return parts.slice(-n).join('.');
}

const SELECTORS = ['selector1', 'selector2', 'google', 'default', 'dkim', 'mail', 'k1', 'k2', 's1', 's2'];
function ask(url: URL): Promise<{ code: number; location: string | undefined }> {
  return new Promise((done, fail) => {
    const secure = url.protocol === 'https:', req = (secure ? httpsRequest : httpRequest)(url, { method: 'GET', agent: false, ...(secure ? { rejectUnauthorized: false } : {}), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Atlas monitoring)', Accept: 'text/html,*/*' } }, (res) => {
      done({ code: res.statusCode ?? 0, location: res.headers.location });
      res.destroy();
    });
    const timer = setTimeout(() => req.destroy(new Error('No answer within 20 seconds')), 20_000);
    req.on('error', fail).on('close', () => clearTimeout(timer)).end();
  });
}
export const realProbes: Probes = {
  /* Not fetch(): a site with a certificate nobody trusts still answers. That the certificate is bad is shown separately. */
  async http(url) {
    const start = performance.now(), took = () => Math.round(performance.now() - start);
    try {
      let at = new URL(url), code = 0;
      for (let hops = 0; ; hops++) {
        const r = await ask(at);
        code = r.code;
        if (![301, 302, 303, 307, 308].includes(code) || !r.location) break;
        if (hops === 8) return { ok: false, code, ms: took(), error: 'It redirects in circles' };
        at = new URL(r.location, at);
        if (!/^https?:$/.test(at.protocol)) break;
      }
      // A site that asks who you are is up.
      const ok = code < 400 || [401, 403, 405, 429].includes(code);
      return { ok, code, ms: took(), error: ok ? '' : `HTTP ${code}` };
    } catch (e) {
      const { code, message } = e as { code?: string; message: string };
      return { ok: false, code: 0, ms: took(), error: code === 'ENOTFOUND' ? 'The name does not exist in DNS' : code === 'ECONNREFUSED' ? 'Connection refused' : code === 'EHOSTUNREACH' ? 'The host cannot be reached' : message.slice(0, 200) };
    }
  },
  tls(host, port) {
    return new Promise((done) => {
      const s = connect({ host, port, servername: isIP(host) ? undefined : host, rejectUnauthorized: false }, () => {
        const c = s.getPeerCertificate();
        done({ valid: s.authorized, expires: c.valid_to ? new Date(c.valid_to).toISOString().slice(0, 10) : null, issuer: String(c.issuer?.O ?? c.issuer?.CN ?? ''), error: s.authorized ? '' : String(s.authorizationError ?? 'not trusted') });
        s.destroy();
      });
      s.setTimeout(10_000, () => { s.destroy(new Error('No answer')); });
      s.once('error', (e) => done({ valid: false, expires: null, issuer: '', error: e.message }));
    });
  },
  async dns(host, domain) {
    const r = new Resolver({ timeout: 4000, tries: 2 }), or = <T>(p: Promise<T>, none: T) => p.catch(() => none), txt = async (name: string) => (await or(r.resolveTxt(name), [])).map((t) => t.join(''));
    const [a, aaaa, mx, ns, own, policy, keys] = await Promise.all([
      or(r.resolve4(host, { ttl: true }), []), or(r.resolve6(host, { ttl: true }), []), or(r.resolveMx(domain), []), or(r.resolveNs(domain), []), txt(domain), txt(`_dmarc.${domain}`),
      Promise.all(SELECTORS.map(async (s) => ((await txt(`${s}._domainkey.${domain}`)).some((t) => /\bp=[^;\s]/.test(t)) ? s : ''))),
    ]);
    return { a, aaaa, mx: mx.sort((x, y) => x.priority - y.priority), ns: ns.sort(), spf: own.find((t) => /^v=spf1\b/i.test(t)) ?? '', dmarc: policy.find((t) => /^v=DMARC1\b/i.test(t)) ?? '', dkim: keys.filter(Boolean) };
  },
  /** RDAP, the successor of whois; rdap.org sends the question on to the right registry. */
  async domainExpires(domain) {
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/rdap+json', 'User-Agent': 'Atlas' } }); // without a name it answers 403
    if (!res.ok) return null;
    const d = (await res.json()) as { events?: { eventAction: string; eventDate: string }[] }, at = d.events?.find((e) => e.eventAction === 'expiration')?.eventDate;
    return at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString().slice(0, 10) : null;
  },
};

interface Site { id: string; company_id: string; name: string; state: string; fails: number; details: string; details_at: string | null; domain_at: string | null; monitored_at: string | null }
interface Details { http?: HttpResult & { error: string }; tls?: TlsResult; dns?: DnsResult; downSince?: string }

/** Checks one site. `everything` also renews certificate, DNS and domain details that are not due yet. */
export async function checkSite(db: DB, id: string, probes: Probes = realProbes, everything = false): Promise<void> {
  const site = one<Site>(db, 'SELECT id, company_id, name, state, fails, details, details_at, domain_at, monitored_at FROM websites WHERE id = ?', id);
  if (!site) return;
  const url = new URL(site.name), host = url.hostname.replace(/^\[|\]$/g, ''), domain = registeredDomain(host), due = (at: string | null, hours: number) => everything || !at || Date.now() - Date.parse(at) > hours * 3600e3;
  const more = due(site.details_at, DETAILS_HOURS), askDomain = domain !== '' && due(site.domain_at, DOMAIN_HOURS), now = nowIso();
  const [http, tls, dns, expires] = await Promise.all([
    probes.http(site.name),
    more && url.protocol === 'https:' ? probes.tls(host, Number(url.port) || 443) : undefined,
    more && domain ? probes.dns(host, domain) : undefined,
    askDomain ? probes.domainExpires(domain).catch(() => null) : null,
  ]);
  // One miss can be chance: a site counts as down at the second, five minutes later or on a check by hand.
  const fails = http.ok ? 0 : site.fails + 1, state = http.ok ? 'up' : fails >= 2 || site.state === 'down' ? 'down' : site.state;
  const details = JSON.parse(site.details) as Details;
  Object.assign(details, { http, ...(tls ? { tls } : {}), ...(dns ? { dns } : {}) });
  if (state === 'down') details.downSince ??= now; else delete details.downSince;
  tx(db, () => {
    const status = http.ok ? `Up, ${http.code}, ${http.ms} ms` : state === 'down' ? `Down: ${http.error}` : `Checking again: ${http.error}`;
    run(db, `UPDATE websites SET state = ?, fails = ?, status = ?, details = ?, monitored_at = ?, checked_at = ?, details_at = COALESCE(?, details_at), domain_at = COALESCE(?, domain_at), ssl_expires = COALESCE(?, ssl_expires), domain_expires = COALESCE(?, domain_expires) WHERE id = ?`,
      state, fails, status, JSON.stringify(details), now, now, more ? now : null, askDomain ? now : null, tls?.expires ?? null, expires, id);
    run(db, 'INSERT INTO website_checks (website_id, at, ok, ms) VALUES (?, ?, ?, ?)', id, now, http.ok ? 1 : 0, http.ms);
    if (state !== site.state && (state === 'down' || site.state === 'down')) logActivity(db, { actorName: MONITOR, action: state === 'down' ? 'went down' : 'came back', title: site.name, record: { type: 'website', id }, companyId: site.company_id });
  });
}

/** Checks the sites whose turn has come, a few at a time. */
export async function checkDueSites(db: DB, probes: Probes = realProbes, now = Date.now()): Promise<number> {
  const due = all<{ id: string }>(db, 'SELECT id FROM websites WHERE monitor = 1 AND archived_at IS NULL AND (monitored_at IS NULL OR monitored_at < ?) ORDER BY monitored_at LIMIT 100', new Date(now - EVERY_MIN * 60_000 + 5_000).toISOString());
  for (let i = 0; i < due.length; i += AT_ONCE) await Promise.all(due.slice(i, i + AT_ONCE).map((s) => checkSite(db, s.id, probes).catch((e) => console.error('Monitoring:', (e as Error).message))));
  if (due.length) run(db, 'DELETE FROM website_checks WHERE at < ?', new Date(now - KEEP_DAYS * 86400e3).toISOString());
  return due.length;
}

/** Share of good checks over 1, 7 and 30 days, and the last day in half hours for the bar on the page. */
export function uptime(db: DB, id: string, now = Date.now()) {
  const since = (days: number) => new Date(now - days * 86400e3).toISOString();
  const share = (days: number) => { const r = one<{ n: number; ok: number | null; ms: number | null }>(db, 'SELECT COUNT(*) n, SUM(ok) ok, AVG(CASE WHEN ok = 1 THEN ms END) ms FROM website_checks WHERE website_id = ? AND at >= ?', id, since(days))!; return { uptime: r.n ? Math.round(((r.ok ?? 0) / r.n) * 10000) / 100 : null, ms: r.ms === null ? null : Math.round(r.ms) }; };
  const slots = Array.from({ length: 48 }, (_, i) => ({ at: new Date(now - (48 - i) * 1800e3).toISOString(), n: 0, ok: 0, ms: 0 }));
  for (const c of all<{ at: string; ok: number; ms: number }>(db, 'SELECT at, ok, ms FROM website_checks WHERE website_id = ? AND at >= ?', id, since(1))) {
    const s = slots[Math.min(47, Math.max(0, Math.floor((Date.parse(c.at) - (now - 86400e3)) / 1800e3)))]!;
    s.n++; s.ok += c.ok; if (c.ok) s.ms += c.ms;
  }
  return { day: share(1), week: share(7), month: share(30), slots: slots.map((s) => ({ at: s.at, checks: s.n, ok: s.ok, ms: s.ok ? Math.round(s.ms / s.ok) : null })) };
}
