/* What a website record says beside its address: what people typed (`info`), and what monitoring found (`found`, read from
   the details of automation/monitor.ts). The page shows the typed value where there is one. */
import { z } from 'zod';
import { registeredDomain, type Details } from '../automation/monitor.js';

const line = z.string().trim().max(200, 'Keep it under 200 characters');
export const infoSchema = z.object({
  purpose: line, managedBy: line, contact: line, cost: line,
  adminUrl: z.string().trim().max(2000).refine((v) => v === '' || /^https?:\/\/\S+$/i.test(v), 'Enter a full address starting with http:// or https://'),
  autoRenew: z.enum(['', 'Yes', 'No']),
  /* In place of what Atlas found. */
  registrar: line, dnsProvider: line, emailProvider: line, hosting: line, platform: line,
}).partial().strict();
export type SiteInfo = z.infer<typeof infoSchema>;
/** One field at a time; an empty one is taken away. */
export const mergeInfo = (now: SiteInfo, next: SiteInfo | undefined): SiteInfo => Object.fromEntries(Object.entries({ ...now, ...next }).filter(([, v]) => v)) as SiteInfo;

const DNS: [RegExp, string][] = [[/\.cloudflare\.com$/, 'Cloudflare'], [/\.awsdns-/, 'Amazon Route 53'], [/\.azure-dns\./, 'Microsoft Azure'], [/\.domaincontrol\.com$/, 'GoDaddy'], [/\.registrar-servers\.com$/, 'Namecheap'], [/\.googledomains\.com$|\.google\.com$/, 'Google'], [/\.squarespacedns\.com$/, 'Squarespace'], [/\.wixdns\.net$/, 'Wix'], [/\.worldnic\.com$|\.register\.com$/, 'Network Solutions'], [/\.ui-dns\./, 'IONOS'], [/\.bluehost\.com$/, 'Bluehost'], [/\.hostgator\.com$/, 'HostGator'], [/\.dreamhost\.com$/, 'DreamHost'], [/\.siteground\.net$/, 'SiteGround'], [/\.wordpress\.com$/, 'WordPress.com'], [/\.digitalocean\.com$/, 'DigitalOcean'], [/\.nsone\.net$/, 'NS1'], [/\.dnsmadeeasy\.com$/, 'DNS Made Easy'], [/\.name-services\.com$/, 'Enom'], [/\.hover\.com$/, 'Hover'], [/\.akam\.net$/, 'Akamai'], [/\.ultradns\./, 'UltraDNS']];
const MAIL: [RegExp, string][] = [[/\.pphosted\.com$|\.ppe-hosted\.com$/, 'Proofpoint'], [/\.mimecast(-offshore)?\.com$/, 'Mimecast'], [/\.barracudanetworks\.com$/, 'Barracuda'], [/\.iphmx\.com$/, 'Cisco Secure Email'], [/\.mail\.protection\.outlook\.com$|\.mx\.microsoft$/, 'Microsoft 365'], [/(^|\.)(google|googlemail)\.com$/, 'Google Workspace'], [/\.secureserver\.net$/, 'GoDaddy'], [/\.emailsrvr\.com$/, 'Rackspace'], [/\.zoho\.(com|eu)$/, 'Zoho'], [/\.messagelabs\.com$/, 'Symantec'], [/\.registrar-servers\.com$|\.privateemail\.com$/, 'Namecheap'], [/\.icloud\.com$/, 'iCloud'], [/\.messagingengine\.com$/, 'Fastmail'], [/\.protonmail\.ch$/, 'Proton']];
const known = (list: [RegExp, string][], hosts: string[]) => {
  const names = hosts.map((h) => h.toLowerCase().replace(/\.$/, ''));
  for (const n of names) for (const [re, name] of list) if (re.test(n)) return name;
  return names[0] ? registeredDomain(names[0]) || names[0] : '';
};
export const dnsProvider = (ns: string[]) => known(DNS, ns);
/** The first to take the mail counts: a filter in front, not the mailbox behind it. */
export const emailProvider = (mx: string[]) => known(MAIL, mx) || 'None';

const yes = (v: boolean | undefined) => (v === undefined ? '' : v ? 'Yes' : 'No');
export function foundOf(name: string, d: Details): Record<string, string> {
  const host = (u: string) => (URL.canParse(u) ? new URL(u).hostname.replace(/^www\./, '') : ''), p = d.page, r = d.domain;
  return Object.fromEntries(Object.entries({
    registrar: r?.registrar, registered: r?.registered, transferLock: yes(r?.locked), dnssec: yes(r?.dnssec),
    dnsProvider: d.dns && dnsProvider(d.dns.ns), emailProvider: d.dns && emailProvider(d.dns.mx.map((m) => m.exchange)), hosting: d.owner,
    platform: p?.platform, title: p?.title, server: p?.server, redirectsTo: p && host(p.url) !== host(name) ? p.url : '',
  }).filter(([, v]) => v)) as Record<string, string>;
}

/** For the assistant. Titles and the like are left out: a page could say anything there, also to an assistant. */
export function siteLines(name: string, info: string, details: string): string[] {
  const f = { ...foundOf(name, JSON.parse(details) as Details), ...(JSON.parse(info) as SiteInfo) } as Record<string, string>;
  return Object.entries({ purpose: 'Purpose', managedBy: 'Looked after by', contact: 'Contact', registrar: 'Registrar', dnsProvider: 'DNS provider', emailProvider: 'Email provider', hosting: 'Hosting', autoRenew: 'Renews automatically', cost: 'Renewal cost', adminUrl: 'Admin page' }).map(([k, label]) => (f[k] ? `${label}: ${f[k]}` : ''));
}
