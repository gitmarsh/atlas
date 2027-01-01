/* Website monitoring: does it answer, how fast, until when are the certificate and the domain valid, what does DNS say,
   including the records that protect a domain's email (SPF, DKIM, DMARC), and what is the site made with. The public
   registry (RDAP) allows only a few questions at a time, so it is asked in a job of its own (checkDueDomains). */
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
  /** What the registry says about a domain, or null when it says nothing. undefined: ask again later. */
  domain(domain: string): Promise<DomainInfo | null | undefined>;
  /** Whose network an address belongs to: the host of the site. */
  owner(ip: string): Promise<string | undefined>;
  page(url: string): Promise<PageInfo | null>;
}
export interface DomainInfo { expires: string | null; registrar: string; registered: string; locked: boolean; dnssec: boolean }
export interface PageInfo { title: string; platform: string; server: string; /** Where it ends up. */ url: string }

const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'or', 'ne', 'gob', 'nom']);
/** "www.shop.example.co.uk" -> "example.co.uk". '' for addresses and single names. */
export function registeredDomain(host: string): string {
  const parts = host.toLowerCase().replace(/\.$/, '').split('.');
  if (isIP(host) || host.includes(':') || parts.length < 2) return '';
  const n = parts.length > 2 && parts[parts.length - 1]!.length === 2 && SECOND_LEVEL.has(parts[parts.length - 2]!) ? 3 : 2;
  return parts.slice(-n).join('.');
}

const SELECTORS = ['selector1', 'selector2', 'google', 'default', 'dkim', 'mail', 'k1', 'k2', 's1', 's2'];
interface Answer { code: number; location: string | undefined; server: string; body: string }
/** `most`: how many bytes of the page to read. Not fetch(): a site with a certificate nobody trusts still answers. */
function ask(url: URL, most = 0): Promise<Answer> {
  return new Promise((done, fail) => {
    const secure = url.protocol === 'https:', req = (secure ? httpsRequest : httpRequest)(url, { method: 'GET', agent: false, ...(secure ? { rejectUnauthorized: false } : {}), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Atlas monitoring)', Accept: 'text/html,*/*' } }, (res) => {
      const parts: Buffer[] = [], end = () => { done({ code: res.statusCode ?? 0, location: res.headers.location, server: String(res.headers.server ?? ''), body: Buffer.concat(parts).toString('utf8') }); res.destroy(); };
      if (!most) return end();
      let size = 0;
      res.on('data', (d: Buffer) => { parts.push(d); size += d.length; if (size >= most) end(); }).on('end', end).on('error', end);
    });
    const timer = setTimeout(() => req.destroy(new Error('No answer within 20 seconds')), 20_000);
    req.on('error', fail).on('close', () => clearTimeout(timer)).end();
  });
}
/** Follows redirects to the page that answers. */
async function follow(url: string, most = 0): Promise<Answer & { url: string; circles: boolean }> {
  let at = new URL(url);
  for (let hops = 0; ; hops++) {
    const r = await ask(at, most), end = { ...r, url: at.href, circles: hops === 8 };
    if (![301, 302, 303, 307, 308].includes(r.code) || !r.location) return { ...end, circles: false };
    if (hops === 8) return end;
    at = new URL(r.location, at);
    if (!/^https?:$/.test(at.protocol)) return { ...end, circles: false };
  }
}
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '\u2013', mdash: '\u2014', copy: '\u00a9', reg: '\u00ae', trade: '\u2122', rsquo: '\u2019' };
const readable = (html: string) => html.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (all, dec: string, hex: string, name: string) => { const n = dec ? Number(dec) : hex ? parseInt(hex, 16) : 0; return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ENTITIES[name?.toLowerCase()] ?? all; }).replace(/\s+/g, ' ').trim();
/** Traces of systems that do not say their name. */
const MADE_WITH: [RegExp, string][] = [[/\/wp-(content|includes)\//i, 'WordPress'], [/cdn\.shopify\.com/i, 'Shopify'], [/static\.wixstatic\.com|static\.parastorage\.com/i, 'Wix'], [/static1?\.squarespace\.com/i, 'Squarespace'], [/data-wf-(page|site)=/i, 'Webflow'], [/img1\.wsimg\.com/i, 'GoDaddy Website Builder'], [/irp\.cdn-website\.com/i, 'Duda'], [/cdn\d*\.editmysite\.com/i, 'Weebly'], [/\/sites\/default\/files\//i, 'Drupal'], [/cdn\d+\.bigcommerce\.com/i, 'BigCommerce']];
function platformOf(html: string): string {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) if (/\bname\s*=\s*["']?generator\b/i.test(tag)) { const c = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag), v = readable(c?.[1] ?? c?.[2] ?? ''); if (v) return v.slice(0, 80); }
  return MADE_WITH.find(([re]) => re.test(html))?.[1] ?? '';
}

/* The registry (rdap.org sends a question on to the right one) takes ten questions in ten seconds, so they stand in line. */
const RDAP_GAP_MS = 1300;
let line: Promise<unknown> = Promise.resolve();
interface Rdap { name?: string; status?: string[]; events?: { eventAction: string; eventDate: string }[]; entities?: { roles?: string[]; vcardArray?: [string, [string, unknown, string, unknown][]] }[]; secureDNS?: { delegationSigned?: boolean } }
/** null: nothing is known there. undefined: no answer now. */
function rdap(path: string): Promise<Rdap | null | undefined> {
  const turn = line.then(async () => {
    const res = await fetch(`https://rdap.org/${path}`, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/rdap+json', 'User-Agent': 'Atlas' } }).catch(() => null); // without a name it answers 403
    return !res || res.status === 429 || res.status >= 500 ? undefined : res.ok ? ((await res.json().catch(() => null)) as Rdap | null) : null;
  });
  line = turn.catch(() => {}).then(() => new Promise((r) => { setTimeout(r, RDAP_GAP_MS).unref(); }));
  return turn;
}
const entity = (d: Rdap, role: string) => String(d.entities?.find((e) => e.roles?.includes(role))?.vcardArray?.[1]?.find((x) => x[0] === 'fn')?.[3] ?? '').trim();
/** Addresses inside a network belong to nobody the registry knows. */
const inside = (ip: string) => /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(ip);

export const realProbes: Probes = {
  async http(url) {
    const start = performance.now(), took = () => Math.round(performance.now() - start);
    try {
      const { code, circles } = await follow(url);
      if (circles) return { ok: false, code, ms: took(), error: 'It redirects in circles' };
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
  async domain(domain) {
    const d = await rdap(`domain/${encodeURIComponent(domain)}`); if (!d) return d;
    const at = (action: string) => { const v = d.events?.find((e) => e.eventAction === action)?.eventDate; return v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString().slice(0, 10) : ''; };
    return { expires: at('expiration') || null, registrar: entity(d, 'registrar').slice(0, 200), registered: at('registration'), locked: !!d.status?.some((s) => /transfer prohibited/i.test(s)), dnssec: d.secureDNS?.delegationSigned === true };
  },
  async owner(ip) {
    if (inside(ip)) return '';
    const d = await rdap(`ip/${encodeURIComponent(ip)}`);
    return d === undefined ? undefined : d ? (entity(d, 'registrant') || String(d.name ?? '')).slice(0, 200) : '';
  },
  async page(url) {
    const r = await follow(url, 512 * 1024).catch(() => null); if (!r) return null;
    return { title: readable(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(r.body)?.[1] ?? '').slice(0, 200), platform: platformOf(r.body), server: r.server.slice(0, 100), url: r.url };
  },
};

interface Site { id: string; company_id: string; name: string; state: string; fails: number; details: string; details_at: string | null; monitored_at: string | null }
export interface Details { http?: HttpResult & { error: string }; tls?: TlsResult; dns?: DnsResult; page?: PageInfo; domain?: Omit<DomainInfo, 'expires'>; owner?: string; downSince?: string }

/** Checks one site. `everything` also renews certificate and DNS details that are not due yet, and asks the registry;
    an answer that takes longer than `patience` still arrives, but nobody waits for it. */
export async function checkSite(db: DB, id: string, probes: Probes = realProbes, everything = false, patience = 6000): Promise<void> {
  const site = await one<Site>(db, 'SELECT id, company_id, name, state, fails, details, details_at, monitored_at FROM websites WHERE id = ?', id);
  if (!site) return;
  const url = new URL(site.name), host = url.hostname.replace(/^\[|\]$/g, ''), domain = registeredDomain(host), due = (at: string | null, hours: number) => everything || !at || Date.now() - Date.parse(at) > hours * 3600e3;
  const more = due(site.details_at, DETAILS_HOURS), now = nowIso();
  const [http, tls, dns, page] = await Promise.all([
    probes.http(site.name),
    more && url.protocol === 'https:' ? probes.tls(host, Number(url.port) || 443) : undefined,
    more && domain ? probes.dns(host, domain) : undefined,
    more ? probes.page(site.name) : undefined,
  ]);
  // One miss can be chance: a site counts as down at the second, five minutes later or on a check by hand.
  const fails = http.ok ? 0 : site.fails + 1, state = http.ok ? 'up' : fails >= 2 || site.state === 'down' ? 'down' : site.state;
  const details = JSON.parse((await one<{ d: string }>(db, 'SELECT details AS d FROM websites WHERE id = ?', id))?.d ?? site.details) as Details;
  Object.assign(details, { http, ...(tls ? { tls } : {}), ...(dns ? { dns } : {}), ...(page ? { page } : {}) });
  if (state === 'down') details.downSince ??= now; else delete details.downSince;
  await tx(db, async () => {
    const status = http.ok ? `Up, ${http.code}, ${http.ms} ms` : state === 'down' ? `Down: ${http.error}` : `Checking again: ${http.error}`;
    await run(db, `UPDATE websites SET state = ?, fails = ?, status = ?, details = ?, monitored_at = ?, checked_at = ?, details_at = COALESCE(?, details_at), ssl_expires = COALESCE(?, ssl_expires) WHERE id = ?`,
      state, fails, status, JSON.stringify(details), now, now, more ? now : null, tls?.expires ?? null, id);
    await run(db, 'INSERT INTO website_checks (website_id, at, ok, ms) VALUES (?, ?, ?, ?)', id, now, http.ok ? 1 : 0, http.ms);
    if (state !== site.state && (state === 'down' || site.state === 'down')) await logActivity(db, { actorName: MONITOR, action: state === 'down' ? 'went down' : 'came back', title: site.name, record: { type: 'website', id }, companyId: site.company_id });
  });
  if (everything) { let timer: NodeJS.Timeout | undefined; await Promise.race([askRegistry(db, id, probes).catch(() => {}), new Promise((r) => { timer = setTimeout(r, patience); })]); clearTimeout(timer); }
}

/** Who sold the domain and until when, and whose network the site is in. What gets no answer is asked again in an hour. */
async function askRegistry(db: DB, id: string, probes: Probes): Promise<void> {
  const site = await one<Site>(db, 'SELECT id, name, details FROM websites WHERE id = ?', id); if (!site) return;
  const domain = registeredDomain(new URL(site.name).hostname.replace(/^\[|\]$/g, '')), ip = (JSON.parse(site.details) as Details).dns?.a[0]?.address;
  const about = domain ? await probes.domain(domain).catch(() => undefined) : null;
  const owner = ip ? await probes.owner(ip).catch(() => undefined) : '';
  await tx(db, async () => {
    const now = await one<Site>(db, 'SELECT name, details FROM websites WHERE id = ?', id); if (!now || now.name !== site.name) return;
    const { expires, ...more } = about ?? { expires: null }, details = { ...(JSON.parse(now.details) as Details), ...(about ? { domain: more } : {}), ...(owner ? { owner } : {}) };
    await run(db, 'UPDATE websites SET details = ?, domain_expires = COALESCE(?, domain_expires), domain_at = ? WHERE id = ?', JSON.stringify(details), expires, new Date(Date.now() - (about === undefined || owner === undefined ? (DOMAIN_HOURS - 1) * 3600e3 : 0)).toISOString(), id);
  });
}
/** Asks the registry about sites that were checked before, one after the other. Returns how many. */
export async function checkDueDomains(db: DB, probes: Probes = realProbes, now = Date.now()): Promise<number> {
  const due = await all<{ id: string }>(db, 'SELECT id FROM websites WHERE monitor = 1 AND archived_at IS NULL AND details_at IS NOT NULL AND (domain_at IS NULL OR domain_at < ?) ORDER BY domain_at NULLS FIRST, created_at LIMIT 20', new Date(now - DOMAIN_HOURS * 3600e3).toISOString());
  for (const s of due) await askRegistry(db, s.id, probes);
  return due.length;
}

/** Checks the sites whose turn has come, a few at a time. */
export async function checkDueSites(db: DB, probes: Probes = realProbes, now = Date.now()): Promise<number> {
  const due = await all<{ id: string }>(db, 'SELECT id FROM websites WHERE monitor = 1 AND archived_at IS NULL AND (monitored_at IS NULL OR monitored_at < ?) ORDER BY monitored_at NULLS FIRST LIMIT 100', new Date(now - EVERY_MIN * 60_000 + 5_000).toISOString());
  for (let i = 0; i < due.length; i += AT_ONCE) await Promise.all(due.slice(i, i + AT_ONCE).map((s) => checkSite(db, s.id, probes).catch((e) => console.error('Monitoring:', (e as Error).message))));
  if (due.length) await run(db, 'DELETE FROM website_checks WHERE at < ?', new Date(now - KEEP_DAYS * 86400e3).toISOString());
  return due.length;
}

/** Share of good checks over 1, 7 and 30 days, and the last day in half hours for the bar on the page. */
export async function uptime(db: DB, id: string, now = Date.now()) {
  const since = (days: number) => new Date(now - days * 86400e3).toISOString();
  const share = async (days: number) => { const r = (await one<{ n: number; ok: number | null; ms: number | null }>(db, 'SELECT COUNT(*) n, SUM(ok) ok, AVG(CASE WHEN ok = 1 THEN ms END) ms FROM website_checks WHERE website_id = ? AND at >= ?', id, since(days)))!; return { uptime: r.n ? Math.round(((r.ok ?? 0) / r.n) * 10000) / 100 : null, ms: r.ms === null ? null : Math.round(r.ms) }; };
  const slots = Array.from({ length: 48 }, (_, i) => ({ at: new Date(now - (48 - i) * 1800e3).toISOString(), n: 0, ok: 0, ms: 0 }));
  for (const c of await all<{ at: string; ok: number; ms: number }>(db, 'SELECT at, ok, ms FROM website_checks WHERE website_id = ? AND at >= ?', id, since(1))) {
    const s = slots[Math.min(47, Math.max(0, Math.floor((Date.parse(c.at) - (now - 86400e3)) / 1800e3)))]!;
    s.n++; s.ok += c.ok; if (c.ok) s.ms += c.ms;
  }
  return { day: await share(1), week: await share(7), month: await share(30), slots: slots.map((s) => ({ at: s.at, checks: s.n, ok: s.ok, ms: s.ok ? Math.round(s.ms / s.ok) : null })) };
}
