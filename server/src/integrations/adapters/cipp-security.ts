/* Who may do what in a tenant, out of CIPP: admin roles, sign-in rules, the partner's own access, and app secrets that end. */
import type { Device } from '../asset-sync.js';
import { dateOf, fact, known, LAYOUTS, text, type Row } from './assets.js';
import { arr, isTrue, rowsOf, type Got, type Tenant } from './cipp-data.js';

const M365 = 'Microsoft 365', SECURITY = 'Security', long = { type: 'textarea' as const, wide: true }, DAY = 86400e3;
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/* ---------- roles ---------- */

export interface Holder { name: string; upn: string; what: string; roles: string[] }
/** Everybody and everything with an admin role, by object ID. */
export function holders(roles: Row[]): Map<string, Holder> {
  const out = new Map<string, Holder>();
  for (const r of roles) for (const m of rowsOf(r.members)) {
    const id = text(m.id).toLowerCase(), upn = text(m.userPrincipalName), type = text(m.type); if (!id) continue;
    const h = out.get(id) ?? { name: text(m.displayName) || upn || id, upn, what: upn ? upn : /serviceprincipal/i.test(type) ? 'app' : /group/i.test(type) ? 'group' : 'app or group', roles: [] };
    h.roles.push(text(r.displayName)); out.set(id, h);
  }
  for (const h of out.values()) h.roles.sort((a, b) => Number(b === 'Global Administrator') - Number(a === 'Global Administrator') || a.localeCompare(b));
  return out;
}

/* ---------- Conditional Access ---------- */

const STATE: Record<string, string> = { enabled: 'on', disabled: 'off', enabledforreportingbutnotenforced: 'report only' };
const PEOPLE: Record<string, string> = { All: 'everyone', GuestsOrExternalUsers: 'guests' }, APPS: Record<string, string> = { All: 'all apps', None: 'no apps', Office365: 'Office 365', MicrosoftAdminPortals: 'admin portals' };
const ACTIONS: Record<string, string> = { 'urn:user:registersecurityinfo': 'registering sign-in methods', 'urn:user:registerdevice': 'registering a device' };
const CONTROLS: Record<string, string> = { block: 'block', mfa: 'multi-factor', compliantDevice: 'compliant device', domainJoinedDevice: 'hybrid joined device', approvedApplication: 'approved app', compliantApplication: 'app protection', passwordChange: 'password change', riskRemediation: 'risk remediation' };
const texts = (v: unknown) => arr(v).map(text).filter(Boolean);

/** Names where they are known, else how many. */
function who(u: Row, way: 'include' | 'exclude', names: Map<string, string>): string {
  const ids = [...texts(u[`${way}Users`]), ...texts(u[`${way}Roles`])].filter((i) => i !== 'None'), named = ids.map((i) => PEOPLE[i] ?? names.get(i.toLowerCase()) ?? ''), more = named.filter((n) => !n).length, groups = texts(u[`${way}Groups`]).length, some = named.some(Boolean);
  return [...named.filter(Boolean), more ? (some ? `${more} more ${more === 1 ? 'person' : 'people'}` : count(more, 'person', 'people')) : '', groups ? count(groups, 'group') : '', u[`${way}GuestsOrExternalUsers`] ? 'guests' : ''].filter(Boolean).join(', ');
}
function rule(p: Row, names: Map<string, string>): string {
  const c = (p.conditions ?? {}) as Row, users = (c.users ?? {}) as Row, apps = (c.applications ?? {}) as Row, places = (c.locations ?? {}) as Row, clients = texts(c.clientAppTypes), grant = (p.grantControls ?? {}) as Row;
  const ids = texts(apps.includeApplications), other = ids.filter((a) => !APPS[a]).length, not = who(users, 'exclude', names), left = texts(apps.excludeApplications).length;
  const needs = [...texts(grant.builtInControls).map((x) => CONTROLS[x] ?? x), text((grant.authenticationStrength as Row | null)?.displayName), texts(grant.termsOfUse).length ? 'terms of use' : ''].filter(Boolean);
  return `${text(p.displayName)} (${STATE[text(p.state).toLowerCase()] ?? text(p.state)}): ${[
    `${who(users, 'include', names) || 'nobody'}${not ? `, except ${not}` : ''}`,
    [...ids.map((a) => APPS[a] ?? ''), other ? count(other, 'app') : '', ...texts(apps.includeUserActions).map((a) => ACTIONS[a] ?? a)].filter(Boolean).join(', ') + (left ? `, except ${count(left, 'app')}` : ''),
    clients.length && clients.every((x) => /^(exchangeActiveSync|other)$/i.test(x)) ? 'old mail programs' : '', texts(places.includeLocations).includes('All') && texts(places.excludeLocations).length ? 'outside trusted locations' : texts(places.includeLocations).length && !texts(places.includeLocations).includes('All') ? 'from certain locations' : '',
    texts(c.signInRiskLevels).length || texts(c.userRiskLevels).length ? 'when there is a risk' : '', needs.length ? (needs[0] === 'block' ? 'block' : `requires ${needs.join(/^or$/i.test(text(grant.operator)) ? ' or ' : ' and ')}`) : 'limits the session',
  ].filter(Boolean).join('; ')}`;
}

/** What the tenant record says about security. `partners` are the relationships of all tenants, null when nobody could tell. */
export function securityFacts(t: Tenant, got: Got, partners: Row[] | null): Device['facts'] {
  const names = new Map([...(got.Users ?? []).map((u) => [text(u.id).toLowerCase(), text(u.displayName)] as const), ...(got.Roles ?? []).map((r) => [text(r.roleTemplateId).toLowerCase(), text(r.displayName)] as const)]), on = got.SecurityDefaults?.[0]?.isEnabled;
  const mine = (partners ?? []).filter((p) => text((p.customer as Row | null)?.tenantId).toLowerCase() === t.id.toLowerCase() && /^active$/i.test(text(p.status))).map((p) => ({ name: text(p.displayName), until: dateOf(p.endDateTime), again: /[1-9]/.test(text(p.autoExtendDuration)) })).sort((a, b) => a.name.localeCompare(b.name));
  return [
    fact(SECURITY, 'Security defaults', on === undefined || on === null ? '' : isTrue(on) ? 'On' : 'Off'),
    fact(SECURITY, 'Conditional Access', got.ConditionalAccessPolicies ? got.ConditionalAccessPolicies.map((p) => rule(p, names)).sort((a, b) => a.localeCompare(b)).join('\n') || 'None' : '', long),
    ...(partners ? [
      known(M365, 'Partner access', mine.map((p) => `${p.name}: until ${p.until}${p.again ? ', renews by itself' : ''}`).join('\n'), long),
      known(M365, 'Partner access ends', mine.filter((p) => !p.again).map((p) => p.until).filter(Boolean).sort()[0] ?? '', { type: 'date', expiry: true })] : []),
  ];
}

/* ---------- app secrets ---------- */

/** An app nobody renewed for this long is not in use. */
const DEAD_DAYS = 90;
/** Every tenant with joined devices has it, and it renews its own certificate. */
const OWN = /^P2P Server$/i;
/** One record per app, so that it goes on when the secret is renewed. `sso`: the certificate an app signs in people with. */
export function appSecrets(t: Tenant, apps: Row[], sso: boolean): Device[] {
  const today = dateOf(Date.now());
  return apps.filter((a) => text(a.appId) && !OWN.test(text(a.displayName))).map((a) => {
    const seen = new Set<string>(), all = (a.credentials as { kind: string; name: string; ends: string }[]).map((c) => ({ ...c, on: dateOf(c.ends) })).filter((c) => { const k = `${c.kind}|${c.name}|${c.on}`; return !seen.has(k) && seen.add(k); }).sort((x, y) => x.on.localeCompare(y.on));
    // The next one to end counts. When all have ended, the last one did.
    const next = all.find((c) => c.on >= today) ?? all[all.length - 1], name = `${text(a.displayName) || text(a.appId)}${sso ? ' (single sign-on)' : ''}`, list = (v: unknown) => arr(v).map(text).join(', ');
    return {
      id: `${t.id}:${sso ? 'sso' : 'app'}:${text(a.appId)}`, sourceId: t.id, name, layout: LAYOUTS.secret, serial: '', names: [], importable: !!next && Date.parse(next.on) > Date.now() - DEAD_DAYS * DAY,
      facts: [
        fact('', 'Service Name', name), known('', 'Key Name', next?.name ?? ''), known('', 'Expiration Date', next?.on ?? '', { type: 'date', expiry: true }), ...(sso ? [known(M365, 'Told before it ends', list(a.mails))] : [known('', 'Owner', list(a.owners))]),
        fact(M365, 'Application ID', text(a.appId)), fact(M365, 'Secrets and certificates', all.map((c) => `${c.kind}${c.name ? ` “${c.name}”` : ''}, ${!c.on ? 'no end' : `${c.on < today ? 'ended' : 'ends'} ${c.on}`}`).join('\n') || 'None', long),
      ],
    };
  });
}
