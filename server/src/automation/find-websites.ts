/* Finds the websites of clients by itself. The domains come from what Atlas knows: the website of the client, its
   Microsoft 365 tenant (Cloud Accounts), or else the addresses of its people. One that answers is added and watched. */
import { all, newId, nowIso, one, run, tx, type DB } from '../db.js';
import { settingsWithDefaults } from '../identity/shared.js';
import { logActivity } from '../records.js';
import { realProbes, registeredDomain, type Probes } from './monitor.js';

const AGAIN_DAYS = 7, AT_ONCE = 5;
/** Names inside a network, and mailboxes anybody can have. */
const INTERNAL = /\.(local|lan|internal|intranet|corp|home|localdomain|arpa|invalid|test)$/;
const PUBLIC = /(^|\.)onmicrosoft\.(com|us|de|cn)$|^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|gmx|web|proton|protonmail|pm|zoho|mail|comcast|att|verizon|sbcglobal|bellsouth|cox|charter|spectrum|earthlink)\.[a-z.]+$/;

export interface ClientDomain { company: string; domain: string; from: string; /** The address somebody typed, tried first. */ address?: string }
const CLAIMS = ['website of the client', 'default domain of the Microsoft 365 tenant', 'domain of the Microsoft 365 tenant', 'email addresses of its people'];

/** A domain counts for one client: the one with the better claim. With two that are equally good, for nobody. */
export async function clientDomains(db: DB): Promise<ClientDomain[]> {
  const found = new Map<string, Map<string, { rank: number; address?: string }>>(), order: { company: string; domain: string }[] = [];
  const claim = (company: string, name: string, rank: number, address?: string) => {
    const host = name.trim().toLowerCase().replace(/\.$/, ''), domain = registeredDomain(host);
    // "sip.example.com" of a tenant is a service, not another domain.
    if (!domain || INTERNAL.test(domain) || PUBLIC.test(domain) || !/^[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(domain) || (rank > 0 && host !== domain)) return;
    const by = found.get(domain) ?? new Map<string, { rank: number; address?: string }>(); found.set(domain, by);
    if (by.has(company)) return;
    by.set(company, { rank, address }); order.push({ company, domain });
  };
  const clients = await all<{ id: string; website: string | null }>(db, 'SELECT id, website FROM companies WHERE archived = 0 ORDER BY name COLLATE NOCASE');
  const values = async (layout: string, labels: string[]) => {
    const per = new Map<string, string[]>();
    for (const r of await all<{ c: string; v: string }>(db, `SELECT a.company_id AS c, f.value AS v FROM asset_fields f JOIN assets a ON a.id = f.asset_id WHERE a.layout_id = ? AND a.archived_at IS NULL AND f.value <> '' AND f.label IN (${labels.map(() => '?').join()}) ORDER BY f.label, a.name, f.position`, layout, ...labels)) per.set(r.c, [...(per.get(r.c) ?? []), ...r.v.split(/[\s,;]+/).filter(Boolean)]);
    return per;
  };
  const main = await values('cloud-accounts', ['Default domain']), more = await values('cloud-accounts', ['Domains']), mails = await values('people', ['Email Address']);
  for (const c of clients) {
    const typed = (c.website ?? '').trim(), address = typed && (/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
    if (address && URL.canParse(address)) claim(c.id, new URL(address).hostname, 0, new URL(address).origin);
    for (const d of main.get(c.id) ?? []) claim(c.id, d, 1);
    for (const d of more.get(c.id) ?? []) claim(c.id, d, 2);
    if (order.some((o) => o.company === c.id)) continue;
    // Without either: the domain at least half of its people have, two or more of them. Others may be suppliers.
    const count = new Map<string, number>(), list = (mails.get(c.id) ?? []).filter((m) => m.includes('@'));
    for (const m of list) { const d = m.split('@').pop()!.toLowerCase(); count.set(d, (count.get(d) ?? 0) + 1); }
    for (const [d, n] of count) if (n >= 2 && n * 2 >= list.length) claim(c.id, d, 3);
  }
  return order.flatMap(({ company, domain }) => {
    const by = found.get(domain)!, mine = by.get(company)!;
    return [...by].some(([c, x]) => c !== company && x.rank <= mine.rank) ? [] : [{ company, domain, from: CLAIMS[mine.rank]!, ...(mine.address ? { address: mine.address } : {}) }];
  });
}

export interface Found { added: { id: string; company: string; name: string }[]; /** Domains without a website. */ silent: { company: string; domain: string }[] }
let busy: Promise<unknown> = Promise.resolve();
/** `again`: also ask those that did not answer in the last week. One round at a time, so that nothing is added twice. */
export function findWebsites(db: DB, probes: Pick<Probes, 'http'> = realProbes, o: { company?: string; again?: boolean; scheduled?: boolean } = {}): Promise<Found> {
  const round = busy.then(async () => await look(db, probes, o));
  busy = round.catch(() => {});
  return round;
}

async function look(db: DB, probes: Pick<Probes, 'http'>, o: { company?: string; again?: boolean; scheduled?: boolean }): Promise<Found> {
  const out: Found = { added: [], silent: [] };
  if (o.scheduled && (await settingsWithDefaults<{ findWebsites?: boolean }>(db, 'general')).findWebsites === false) return out;
  const known = new Map((await all<{ company_id: string; domain: string; website_id: string | null; tried_at: string }>(db, 'SELECT * FROM website_domains')).map((r) => [`${r.company_id} ${r.domain}`, r]));
  const there = new Set((await all<{ name: string }>(db, 'SELECT name FROM websites')).map((w) => (URL.canParse(w.name) ? registeredDomain(new URL(w.name).hostname) : '')));
  const since = new Date(Date.now() - AGAIN_DAYS * 86400e3).toISOString();
  const due = (await clientDomains(db)).filter((d) => {
    if ((o.company && d.company !== o.company) || there.has(d.domain)) return false;
    const k = known.get(`${d.company} ${d.domain}`);
    return !k || (!k.website_id && (o.again || k.tried_at < since));
  });
  const ask = async (d: ClientDomain) => {
    // All at once: a name that never answers takes long. The first in this order that does is the one.
    const ways = [...new Set([...(d.address ? [d.address] : []), `https://${d.domain}`, `https://www.${d.domain}`, `http://${d.domain}`])], up = await Promise.all(ways.map(async (x) => (await probes.http(x)).ok)), url = ways[up.indexOf(true)] ?? '';
    await tx(db, async () => {
      const now = nowIso(), id = url ? newId('web') : null;
      // The client may have gone while the site was asked.
      if (!await one(db, 'SELECT id FROM companies WHERE id = ? AND archived = 0', d.company)) return;
      await run(db, 'INSERT INTO website_domains (company_id, domain, website_id, tried_at) VALUES (?, ?, ?, ?) ON CONFLICT (company_id, domain) DO UPDATE SET website_id = excluded.website_id, tried_at = excluded.tried_at', d.company, d.domain, id, now);
      if (!id) { out.silent.push({ company: d.company, domain: d.domain }); return; }
      await run(db, 'INSERT INTO websites (id, company_id, name, notes, monitor, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, 1, ?, ?, NULL)', id, d.company, url, `Found by Atlas: ${d.from}`, now, now);
      await logActivity(db, { actorName: 'Atlas', action: 'found', title: url, record: { type: 'website', id }, companyId: d.company });
      out.added.push({ id, company: d.company, name: url });
    });
  };
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let d = due.shift(); d; d = due.shift()) await ask(d); }));
  return { added: out.added.sort((a, b) => a.name.localeCompare(b.name)), silent: out.silent.sort((a, b) => a.domain.localeCompare(b.domain)) };
}
