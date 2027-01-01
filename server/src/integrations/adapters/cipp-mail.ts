/* The email of a tenant as one record, out of CIPP: domains, mailboxes, connectors, rules, and what protects it. */
import { all, type DB } from '../../db.js';
import type { Device } from '../asset-sync.js';
import { fact, known, LAYOUTS, orNone, text, type Row } from './assets.js';
import { arr, isTrue, type Got, type Tenant } from './cipp-data.js';
import { exchangeAdmin } from './microsoft-365.js';

const HOST = 'Microsoft 365', S = 'Mailboxes', FLOW = 'Mail flow', long = { type: 'textarea' as const, wide: true };
/** Filters in front of the mailboxes, by the names of their servers. The first four are the choices Atlas comes with. */
const FILTERS: [RegExp, string][] = [
  [/proofpoint|pphosted|ppe-hosted/i, 'Proofpoint'], [/mimecast/i, 'Mimecast'], [/barracuda|cudamail/i, 'Barracuda'], [/defender for office/i, 'Microsoft Defender for Office 365'], [/iphmx|ironport/i, 'Cisco Secure Email'], [/messagelabs|symantec/i, 'Symantec Email Security'], [/hornetsecurity|antispameurope/i, 'Hornetsecurity'],
  [/avanan|checkpoint/i, 'Check Point Harmony Email'], [/sophos/i, 'Sophos Email'], [/trendmicro|tmes\./i, 'Trend Micro Email Security'], [/spamtitan|titanhq/i, 'SpamTitan'], [/appriver|zixcorp|zixmail/i, 'Zix'], [/fortimail/i, 'FortiMail'], [/mailprotector/i, 'Mailprotector'], [/spamhero/i, 'SpamHero'],
];
const TYPES: Record<string, string> = { usermailbox: 'person|people', sharedmailbox: 'shared|shared', roommailbox: 'room|rooms', equipmentmailbox: 'equipment|equipment' };
const DOMAIN: Record<string, string> = { internalrelay: 'internal relay', externalrelay: 'external relay' };
const address = (m: Row) => `${text(m.displayName)} <${text(m.primarySmtpAddress)}>`;
const sorted = (list: string[]) => [...new Set(list)].sort((a, b) => a.localeCompare(b));
export const sharedMailboxes = (boxes: Row[]): string => orNone(sorted(boxes.filter((m) => text(m.recipientTypeDetails) === 'SharedMailbox').map(address)));
/** The ones Exchange keeps for itself do not count. */
const real = (boxes: Row[]) => boxes.filter((m) => !/^(discovery|system|arbitration|audit|auxaudit|monitoring|supervisory)/i.test(text(m.recipientTypeDetails)));

/** One line per domain of what the Domains Analyser of CIPP found. A check without an answer is left out. */
function protection(d: Row): string {
  const is = (v: unknown, yes: string, no: string) => (v === null || v === undefined || v === '' ? '' : isTrue(v) ? yes : no), to = text(d.MailProvider), policy = text(d.DMARCActionPolicy).toLowerCase(), sts = text(d.MTASTS);
  const dmarc = is(d.DMARCPresent, `DMARC ${policy || 'on'}${d.DMARCPercentagePass === false ? ', not for all mail' : ''}`, 'no DMARC');
  return `${text(d.Domain)}: ${[to && !/^unknown$/i.test(to) ? `mail goes to ${to}` : '', is(d.SPFPassAll, 'SPF passes', 'SPF does not pass'), is(d.DKIMEnabled, 'DKIM on', 'DKIM off'), dmarc, is(d.DNSSECPresent, 'DNSSEC on', 'DNSSEC off'), sts && !/not configured|^false$/i.test(sts) ? `MTA-STS ${sts.toLowerCase()}` : ''].filter(Boolean).join(', ') || 'not checked'}`;
}

/** The Email record the client has already: the only one, and not for mail somewhere else. */
export async function emailRecordOf(db: DB, client: string): Promise<string[]> {
  const own = (await all<{ name: string; host: string | null }>(db, `SELECT a.name, (SELECT f.value FROM asset_fields f WHERE f.asset_id = a.id AND LOWER(f.label) = 'email host' LIMIT 1) AS host FROM assets a
    WHERE a.company_id = ? AND a.layout_id = 'email' AND a.archived_at IS NULL AND a.id NOT IN (SELECT asset_id FROM asset_links WHERE asset_id IS NOT NULL)`, client)).filter((r) => !r.host || /microsoft|office ?365|exchange online/i.test(r.host));
  return own.length === 1 ? [own[0]!.name] : [];
}

/** `analysed`: what the Domains Analyser says of all tenants, null when nobody could tell. `names`: see emailRecordOf. */
export function emailRecord(t: Tenant, got: Got, analysed: Row[] | null, names: string[]): Device {
  const boxes = got.Mailboxes && real(got.Mailboxes), has = !!boxes?.length, incoming = got.ExoInboundConnector, outgoing = got.ExoOutboundConnector;
  const owned = new Set([...(got.Domains ?? []).map((d) => text(d.id)), ...(got.ExoAcceptedDomains ?? []).map((d) => text(d.DomainName)), t.domain, t.initial].map((d) => d.toLowerCase()));
  const target = (m: Row) => text(m.ForwardingSmtpAddress).replace(/^smtp:/i, ''), outside = (m: Row) => { const d = target(m).split('@')[1]?.toLowerCase(); return !!d && !owned.has(d); };
  const kinds = new Map<string, number>(); for (const m of boxes ?? []) { const k = TYPES[text(m.recipientTypeDetails).toLowerCase()] ?? 'other|other'; kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  const list = (v: unknown) => arr(v).map(text).filter(Boolean).join(', '), off = (c: Row) => (isTrue(c.Enabled) ? '' : 'off'), line = (...parts: string[]) => parts.filter(Boolean).join(', ');
  const domains = analysed?.filter((d) => owned.has(text(d.Domain).toLowerCase()) && !/\.onmicrosoft\.com$/i.test(text(d.Domain)));
  // Only what the way of the mail names. That Microsoft filters as well goes without saying.
  const traces = [...(domains ?? []).map((d) => text(d.MailProvider)), ...[...(incoming ?? []), ...(outgoing ?? [])].filter((c) => isTrue(c.Enabled)).flatMap((c) => [c.TlsSenderCertificateName, c.TlsDomain, c.SmartHosts, c.Name].flatMap(arr).map(text))], filter = FILTERS.find(([re]) => traces.some((x) => re.test(x)))?.[1] ?? '';
  return {
    id: `${t.id}:mail`, sourceId: t.id, name: `Microsoft 365 email (${t.domain})`, layout: LAYOUTS.email, serial: '', names, importable: has,
    facts: [
      ...(boxes ? [
        known('', 'Email Host', has ? HOST : ''), known('', 'Webmail URL', has ? 'https://outlook.office.com/mail/' : '', { type: 'url' }), known('', 'Admin Portal URL', has ? exchangeAdmin(t.initial || t.domain) : '', { type: 'url' }),
        fact(S, 'Mailboxes', [...kinds].sort(([, a], [, b]) => b - a).map(([k, n]) => `${n} ${k.split('|')[n === 1 ? 0 : 1]}`).join(', ') || 'None', { volatile: true }), fact(S, 'Shared mailboxes', sharedMailboxes(boxes), long),
        fact(S, 'Forwarding to outside', got.Domains || got.ExoAcceptedDomains ? orNone(sorted(boxes.filter(outside).map((m) => `${address(m)} to ${target(m)}`))) : '', long),
        fact(S, 'Online archive', `${boxes.filter((m) => isTrue(m.ArchiveEnabled)).length} of ${boxes.length} mailboxes`, { volatile: true }), fact(S, 'Litigation hold', orNone(sorted(boxes.filter((m) => isTrue(m.LitigationHoldEnabled)).map(address))), long)] : []),
      (incoming && outgoing && domains ? known : fact)('', 'Anti-Spam Solution', filter),
      fact(FLOW, 'Mail domains', got.ExoAcceptedDomains ? orNone(sorted(got.ExoAcceptedDomains.map((d) => { const how = line(isTrue(d.Default) ? 'default' : '', DOMAIN[text(d.DomainType).toLowerCase()] ?? ''); return `${text(d.DomainName)}${how ? ` (${how})` : ''}`; }))) : '', long),
      fact(FLOW, 'Mail connectors', incoming && outgoing ? orNone([
        ...incoming.map((c) => line(`In: ${text(c.Name)}`, list(c.SenderIPAddresses) && `from ${list(c.SenderIPAddresses)}`, text(c.TlsSenderCertificateName) && `certificate ${text(c.TlsSenderCertificateName)}`, off(c))),
        ...outgoing.map((c) => line(`Out: ${text(c.Name)}`, list(c.SmartHosts) && `to ${list(c.SmartHosts)}`, text(c.TlsSettings) && `TLS ${text(c.TlsSettings)}`, off(c)))]) : '', long),
      fact(FLOW, 'Transport rules', got.ExoTransportRules ? orNone([...got.ExoTransportRules].sort((a, b) => Number(a.Priority) - Number(b.Priority)).map((r) => `${text(r.Name)}${/^disabled$/i.test(text(r.State)) ? ' (off)' : /^audit/i.test(text(r.Mode)) ? ' (test only)' : ''}`)) : '', long),
      ...(domains ? [known(FLOW, 'Mail security', sorted(domains.map(protection)).join('\n'), long)] : []),
    ],
  };
}
