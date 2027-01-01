/* What is set up in Meraki, as text for the records of its devices: internet connections, what is let in, VPN, Wi-Fi,
   switch ports, stacks, spare appliances, firmware windows, and the organization with its administrators and licenses.
   Meraki sends keys along (Wi-Fi passwords, VPN secrets, license keys). Only named fields are read here, never those. */
import type { Device } from '../asset-sync.js';
import { ConnectError } from '../types.js';
import { comma, dateOf, fact, known, LONG, orNone, text, words, type optional, type Row } from './assets.js';
import { get, list, redundancy, roles, type Meraki } from './meraki-api.js';

type Facts = Device['facts'];
type More = Parameters<typeof fact>[3];
type Extra = ReturnType<typeof optional>;
/** `null` is no answer and changes nothing; '' is the answer that there is none. */
const tell = (section: string, label: string, value: string | null, more?: More): Facts[number] => (value === null ? fact(section, label, '', more) : known(section, label, value, more));
const TEXT: More = { type: 'textarea', wide: true }, NOW: More = { volatile: true };
const NET = 'Internet', LETS_IN = 'Reachable from the internet', VPN = 'VPN', WIFI = 'Wi-Fi', LIFE = 'Lifecycle', M = 'Meraki';

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter(Boolean) : []);
const listed = (v: unknown): Row[] | null => (Array.isArray(v) ? v as Row[] : null);
/** 'wan1' and 'internet1' are both WAN 1. */
const wan = (v: unknown): string => { const s = text(v), n = /^(?:wan|internet)\s?(\d)$/i.exec(s)?.[1]; return n ? `WAN ${n}` : words(s.replace(/^man/, 'management ')); };
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/* ---------- what is asked once for an organization ---------- */

/** By serial number or site; null where there was no answer or nothing to ask. */
export interface Org {
  inventory: Map<string, Row> | null; addresses: Map<string, Row> | null; cellular: Map<string, Row> | null; ports: Map<string, Row> | null; pairs: Map<string, Row> | null; peers: Row[] | null; admins: Row[] | null;
  /** Names of the objects that firewall rules point at. Asked for when a rule does. */
  objects: () => Promise<Map<string, string> | null>;
}
const LTE = /^(MX|Z)\d+C/, WITH_WIFI = /^(MX\d+C?W|Z\d)/;

export async function readOrg(ctx: Meraki, devices: Row[], extra: Extra): Promise<Org> {
  const at = `/organizations/${ctx.org}`, has = (type: string) => devices.some((d) => d.productType === type);
  const by = async (key: string, what: string, load: () => Promise<Row[]>, wanted = true) => { const r = wanted ? await extra<Row[] | null>(what, load, null) : null; return r && new Map(r.map((x) => [String(x[key]), x])); };
  let names: Promise<Map<string, string> | null> | undefined;
  const [inventory, addresses, cellular, ports, pairs, peers, admins] = await Promise.all([
    by('serial', 'inventory', () => list(ctx, `${at}/inventory/devices`)),
    by('serial', 'internet connections', () => list(ctx, `${at}/devices/uplinks/addresses/byDevice`), has('appliance')),
    by('serial', 'cellular connections', () => list(ctx, `${at}/uplinks/statuses`), has('cellularGateway') || devices.some((d) => LTE.test(text(d.model)))),
    by('serial', 'switch ports', () => list(ctx, `${at}/switch/ports/bySwitch`, { perPage: 50 }), has('switch')),
    by('networkId', 'warm spares', () => redundancy(ctx), has('appliance')),
    has('appliance') ? extra<Row[] | null>('VPN with other firewalls', async () => listed(((await get(ctx, `${at}/appliance/vpn/thirdPartyVPNPeers`)) as Row | null)?.peers), null) : null,
    extra<Row[] | null>('administrators', async () => listed(await get(ctx, `${at}/admins`)), null),
  ]);
  const objects = async () => (names ??= extra<Map<string, string> | null>('policy objects', async () => {
    const [single, groups] = await Promise.all([list(ctx, `${at}/policyObjects`), list(ctx, `${at}/policyObjects/groups`)]), what = (o: Row) => text(o.cidr) || text(o.fqdn);
    return new Map([...single.map((o): [string, string] => [`OBJ[${o.id}]`, `${text(o.name)}${what(o) && ` (${what(o)})`}`]), ...groups.map((g): [string, string] => [`GRP[${g.id}]`, text(g.name)])]);
  }, null));
  return { inventory, addresses, cellular, ports, pairs, peers, admins, objects };
}

/** The addresses of an appliance towards the internet, the first connection first. */
export const links = (d: Row, org: Org) => (listed(org.addresses?.get(String(d.serial))?.uplinks) ?? []).filter((u) => u.interface !== 'cellular').flatMap((u) => (listed(u.addresses) ?? []).filter((a) => text(a.address)).map((a) => {
  const address = text(a.address), how = text(a.assignmentMode), gateway = text(a.gateway), open = text(a.public?.address), vlan = text(a.vlan?.id), dns = strings(a.nameservers?.addresses);
  return { address, v4: a.protocol !== 'ipv6', open, line: `${wan(u.interface)}: ${comma(`${address}${how && ` (${how})`}`, gateway && `gateway ${gateway}`, open && `public address ${open}`, vlan && `VLAN ${vlan}`, dns.length > 0 && `DNS ${dns.join(' and ')}`)}` };
}));

/** One line per port; neighbors without a name that are set up alike share one. */
function portLines(ports: Row[]): string[] {
  const poe = ports.some((p) => p.poeEnabled === true), out: { from: string; to: string; name: string; what: string }[] = [];
  for (const p of ports) {
    const id = text(p.portId), name = text(p.name), type = text(p.type), trunk = type === 'trunk', vlan = text(p.vlan), voice = text(p.voiceVlan), allowed = text(p.allowedVlans), policy = text(p.accessPolicyType), last = out[out.length - 1];
    const what = comma(type !== 'access' && type, vlan && `${trunk ? 'native ' : ''}VLAN ${vlan}`, trunk && allowed && (/^all$/i.test(allowed) ? 'all VLANs' : `VLANs ${allowed}`), !trunk && voice && `voice VLAN ${voice}`,
      poe && p.poeEnabled === false && 'no PoE', !trunk && policy && policy !== 'Open' && policy.charAt(0).toLowerCase() + policy.slice(1), p.enabled === false && 'off');
    if (last && !name && !last.name && last.what === what && Number(id) === Number(last.to) + 1) last.to = id; else out.push({ from: id, to: id, name, what });
  }
  return out.map((p) => `${p.from}${p.to === p.from ? '' : `-${p.to}`}${p.name && ` ${p.name}`}: ${p.what || 'on'}`);
}

/** What the organization knows about one device. `perDevice`: each device has a license of its own. */
export function deviceFacts(d: Row, org: Org, perDevice: boolean): Facts {
  const out: Facts = [], serial = String(d.serial), i = org.inventory?.get(serial), date: More = { type: 'date' }, ends: More = { ...date, expiry: true };
  if (i) out.push(tell(LIFE, 'End of Sale', dateOf(i.eox?.endOfSaleAt), date), tell(LIFE, 'End of Support', dateOf(i.eox?.endOfSupportAt), ends), fact(LIFE, 'Claimed in Meraki', dateOf(i.claimedAt), date), fact(LIFE, 'Order Number', text(i.orderNumber)),
    // With one date for the whole organization the license has a record of its own, and every device would only repeat it.
    ...(perDevice ? [tell(LIFE, 'License Expiration', dateOf(i.licenseExpirationDate), ends)] : []),
    fact('Hardware', 'Catalyst Serial Number', text(listed(i.details)?.find((x) => /^catalyst serial$/i.test(text(x.name)))?.value)));
  const sim = listed(org.cellular?.get(serial)?.uplinks)?.find((u) => u.interface === 'cellular'), carrier = text(sim?.provider), card = text(sim?.iccid), number = text(sim?.msisdn), apn = text(sim?.apn);
  if (d.productType === 'appliance') {
    // One that is offline tells no addresses, which does not mean that it has none.
    const all = links(d, org);
    out.push(fact(NET, 'Internet connections', all.map((a) => a.line).join('\n'), LONG), fact(NET, 'Public IP', [...new Set(all.map((a) => a.open).filter(Boolean))].join(', '), NOW),
      fact(NET, 'Cellular connection', comma(carrier, card && `SIM ${card}`, number && `number ${number}`, apn && `APN ${apn}`), LONG));
  } else if (sim) out.push(fact('', 'Carrier', carrier), fact('', 'SIM Number', card), fact('', 'Phone Number', number), fact('', 'IP Address', text(sim.ip), NOW), fact('', 'Public IP', text(sim.publicIp), NOW), fact('', 'APN', apn));
  const ports = listed(org.ports?.get(serial)?.ports);
  if (ports) out.push(tell('', 'Port Count', String(ports.filter((p) => p.type !== 'stack').length)), tell('Ports', 'Ports', orNone(portLines(ports)), TEXT));
  return out;
}

/* ---------- what is asked for each site ---------- */

const who = (v: unknown): string => { const from = strings(v); return !from.length ? '' : from.some((x) => /^any$/i.test(x)) ? 'from anywhere' : `only from ${from.join(', ')}`; };
const on = (v: unknown): string => (!text(v) ? '' : /^(both|all)$/i.test(text(v)) ? 'on every connection' : `on ${wan(v)}`);
const proto = (v: unknown): string => (/^any$/i.test(text(v)) ? 'any' : /^icmp-ping$/i.test(text(v)) ? 'ping' : text(v).toUpperCase());
const inside = (ip: unknown, port: unknown, outside: unknown) => `${text(ip)}${text(port) && text(port) !== text(outside) ? ` port ${text(port)}` : ''}`;
const ruleName = (r: Row) => text(r.name) || 'Rule';
const forwarded = (r: Row) => comma(`${ruleName(r)}: ${proto(r.protocol)} ${text(r.publicPort)} to ${inside(r.lanIp, r.localPort, r.publicPort)}`, who(r.allowedIps), on(r.uplink));
const oneToOne = (r: Row) => {
  const allowed = (listed(r.allowedInbound) ?? []).map((a) => [proto(a.protocol), strings(a.destinationPorts).join(', '), who(a.allowedIps)].filter(Boolean).join(' ')).join('; ');
  return `${comma(`${ruleName(r)}: ${text(r.publicIp)} to ${text(r.lanIp)}`, on(r.uplink))}${allowed && ` (${allowed})`}`;
};
const oneToMany = (r: Row) => (listed(r.portRules) ?? []).map((p) => comma(`${ruleName(p)}: ${text(r.publicIp)} ${proto(p.protocol)} ${text(p.publicPort)} to ${inside(p.localIp, p.localPort, p.publicPort)}`, who(p.allowedIps), on(r.uplink)));
const service = (s: Row) => { const access = text(s.access).toLowerCase(); return `${text(s.service)}: ${access === 'unrestricted' ? 'from anywhere' : access === 'restricted' ? who(s.allowedIps) || access : access}`; };

async function inbound(rules: Row[] | null, org: Org): Promise<string | null> {
  if (!rules) return null;
  const names = rules.some((r) => /(OBJ|GRP)\[/.test(`${r.srcCidr} ${r.destCidr}`)) ? await org.objects() : new Map<string, string>();
  if (!names) return null; // numbers would say less than the names that are there
  const end = (cidr: unknown, port: unknown) => `${text(cidr).replace(/(OBJ|GRP)\[\d+\]/g, (m) => names.get(m) ?? m).split(/\s*,\s*/).join(', ').replace(/^any$/i, 'any')}${!text(port) || /^any$/i.test(text(port)) ? '' : ` port ${text(port)}`}`;
  return orNone(rules.map((r) => `${words(r.policy)} ${proto(r.protocol)} from ${end(r.srcCidr, r.srcPort)} to ${end(r.destCidr, r.destPort)}${text(r.comment) && ` (${text(r.comment)})`}`));
}

function vpnText(v: Row | null, sites: Map<string, Row>): string | null {
  const mode = text(v?.mode); if (!mode) return null;
  if (mode === 'none') return 'Off';
  const nets = (listed(v!.subnets) ?? []).filter((s) => s.useVpn).map((s) => `${text(s.localSubnet)}${s.nat?.enabled && text(s.nat.remoteSubnet) ? ` (seen as ${text(s.nat.remoteSubnet)})` : ''}`);
  const hubs = (listed(v!.hubs) ?? []).map((h) => `${text(sites.get(String(h.hubId))?.name) || text(h.hubId)}${h.useDefaultRoute ? ' (all traffic)' : ''}`);
  return `${words(mode)}${hubs.length ? ` of ${hubs.join(', ')}` : ''}${nets.length ? `\nNetworks: ${nets.join(', ')}` : ''}`;
}
/** Peers belong to the organization and name the sites they are for, by number or by tag. */
function peerText(peers: Row[] | null, net: Row): string | null {
  const tags = strings(net.tags), here = (p: Row) => { const ids = strings(p.network?.ids), of = Array.isArray(p.networkTags) ? strings(p.networkTags) : ['all']; return ids.includes(String(net.id)) || of.some((x) => tags.includes(x)) || !ids.length && of.includes('all'); };
  return peers && orNone(peers.filter(here).map((p) => {
    const nets = strings(p.privateSubnets), ike = text(p.ikeVersion), policy = text(p.ipsecPoliciesPreset), as = text(p.ebgpNeighbor?.remoteAsNumber);
    return `${text(p.name)}: ${comma(text(p.publicIp), nets.length > 0 && `networks ${nets.join(', ')}`, ike && `IKEv${ike}`, policy && `policy ${policy}`, as && `BGP with AS ${as}`)}`;
  }));
}

const SIGN_IN: Record<string, string> = { open: 'open', 'open-enhanced': 'open, encrypted', 'open-with-radius': 'open, devices checked over RADIUS', psk: 'shared password', 'ipsk-without-radius': 'a password per group', 'ipsk-with-radius': 'a password per device, over RADIUS',
  '8021x-meraki': 'sign-in with Meraki accounts', '8021x-google': 'sign-in with Google', '8021x-entra': 'sign-in with Microsoft Entra ID', '8021x-radius': 'sign-in over RADIUS', '8021x-localradius': 'sign-in checked by the access point' };
function ssidLine(s: Row): string {
  const hosts = (listed(s.radiusServers) ?? []).map((r) => text(r.host)).filter(Boolean), how = SIGN_IN[text(s.authMode)] ?? text(s.authMode), vlan = s.useVlanTagging === false ? '' : text(s.defaultVlanId), mode = text(s.ipAssignmentMode), splash = text(s.splashPage), tags = strings(s.availabilityTags);
  return `${text(s.name)}: ${comma(`${how}${hosts.length ? ` (${hosts.join(', ')})` : ''}`, text(s.wpaEncryptionMode), vlan && `VLAN ${vlan}`, mode !== 'Bridge mode' && mode, splash !== 'None' && splash, s.visible === false && 'hidden', s.availableOnAllAps === false && tags.length > 0 && `only access points tagged ${tags.join(', ')}`)}`;
}
const enabled = (v: unknown): Row[] | null => listed(v)?.filter((s) => s.enabled) ?? null;

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Meraki writes both "sun" and "sunday". */
const dayName = (v: unknown) => DAYS.find((d) => d.toLowerCase().startsWith(text(v).toLowerCase())) ?? text(v);

/** Reads one site; the answer gives the facts for each of its devices. */
export async function readSite(ctx: Meraki, net: Row, devices: Row[], org: Org, sites: Map<string, Row>, extra: Extra): Promise<(d: Row) => Facts> {
  const at = `/networks/${encodeURIComponent(String(net.id))}`, wall = '/appliance/firewall', boxes = devices.filter((d) => d.productType === 'appliance'), box = boxes.length > 0, pairOfSwitches = devices.filter((d) => d.productType === 'switch').length > 1;
  // 400 is how Meraki says that a site does not have this. That is no answer, but nothing to report either.
  const ask = async (wanted: boolean, what: string, path: string) => (wanted ? await extra<unknown>(what, () => get(ctx, `${at}${path}`).catch((e: unknown) => { if (e instanceof ConnectError && e.status === 400) return null; throw e; }), null) : null) as Row | null;
  const mode = text((await ask(box, 'deployment mode', '/appliance/settings'))?.deploymentMode), nat = box && mode !== 'passthrough';
  const [forward, one, many, services, incoming, vpn, ownWifi, wifi, stacked, firmware] = await Promise.all([
    ask(nat, 'port forwarding', `${wall}/portForwardingRules`), ask(nat, 'NAT rules', `${wall}/oneToOneNatRules`), ask(nat, 'NAT rules', `${wall}/oneToManyNatRules`),
    ask(box, 'reachable services', `${wall}/firewalledServices`), ask(box, 'inbound rules', `${wall}/inboundFirewallRules`), ask(box, 'site-to-site VPN', '/appliance/vpn/siteToSiteVpn'),
    ask(boxes.some((d) => WITH_WIFI.test(text(d.model))), 'Wi-Fi of the appliance', '/appliance/ssids'), ask(devices.some((d) => d.productType === 'wireless'), 'Wi-Fi networks', '/wireless/ssids'),
    ask(pairOfSwitches, 'switch stacks', '/switch/stacks'), ask(true, 'firmware window', '/firmwareUpgrades'),
  ]);
  const nameOf = (serial: string) => text(devices.find((d) => String(d.serial) === serial)?.name) || serial;

  const appliance: Facts = [];
  if (box) {
    const forwards = listed(forward?.rules), ones = listed(one?.rules), manys = listed(many?.rules), open = listed(services);
    const pair = org.pairs?.get(String(net.id)), order = pair ? roles(pair) : null, shared = (listed(pair?.uplink?.interfaces) ?? []).flatMap((i) => (listed(i.addresses) ?? []).filter((a) => text(a.address)).map((a) => `Shared address ${wan(i.name)}: ${text(a.address)}`));
    appliance.push(tell('Hardware', 'Deployment mode', words(mode) || null),
      tell('', 'HA Pair', order && (order.length > 1 ? 'Yes' : 'No'), { type: 'checkbox' }), tell('Hardware', 'Warm spare', order && (order.length > 1 ? [`${nameOf(order[0]!)} is in charge, ${nameOf(order[1]!)} takes over`, ...shared].join('\n') : ''), TEXT),
      tell(LETS_IN, 'Port forwarding', forwards && orNone(forwards.map(forwarded)), TEXT), tell(LETS_IN, 'NAT', ones && manys && orNone([...ones.map(oneToOne), ...manys.flatMap(oneToMany)]), TEXT),
      tell(LETS_IN, 'Reachable services', open && orNone(open.map(service)), TEXT), tell(LETS_IN, 'Inbound rules', await inbound(listed(incoming?.rules), org), TEXT),
      tell(VPN, 'Site-to-site VPN', vpnText(vpn, sites), TEXT), tell(VPN, 'VPN with other firewalls', peerText(org.peers, net), TEXT));
  }
  const own = enabled(ownWifi), sent = enabled(wifi), stacks = pairOfSwitches ? listed(stacked) : [], day = text(firmware?.upgradeWindow?.dayOfWeek), zone = text(firmware?.timezone);

  return (d) => {
    const out: Facts = [tell(M, 'Firmware window', day ? `${dayName(day)} ${text(firmware?.upgradeWindow?.hourOfDay)}${zone && ` (${zone})`}` : null)];
    if (firmware) { const next = firmware.products?.[text(d.productType)]?.nextUpgrade as Row | undefined, when = dateOf(next?.time); out.push(tell(M, 'Next firmware upgrade', when && `${text(next?.toVersion?.shortName) || 'Planned'} on ${when}`, NOW)); }
    if (d.productType === 'appliance') out.push(...appliance, ...(WITH_WIFI.test(text(d.model)) ? [tell(WIFI, 'Wi-Fi networks', own && orNone(own.map(ssidLine)), TEXT)] : []));
    if (d.productType === 'wireless') {
      const mine = sent && sent.filter((s) => s.availableOnAllAps !== false || strings(s.availabilityTags).some((x) => strings(d.tags).includes(x)));
      out.push(tell('', 'Network SSID', mine && mine.map((s) => text(s.name)).join(', ')), tell('', 'Encryption Type', mine && [...new Set(mine.map((s) => text(s.wpaEncryptionMode) || 'Open'))].join(', ')), tell(WIFI, 'Wi-Fi networks', mine && orNone(mine.map(ssidLine)), TEXT));
    }
    if (d.productType === 'switch') {
      const stack = stacks?.find((s) => strings(s.serials).includes(String(d.serial))), members = listed(stack?.members);
      const names = members?.length ? members.map((m) => `${text(m.name) || nameOf(String(m.serial))}${text(m.role) && m.role !== 'member' ? ` (${text(m.role)})` : ''}`) : strings(stack?.serials).map(nameOf);
      out.push(tell('', 'Stack Member', stacks && (stack ? 'Yes' : 'No'), { type: 'checkbox' }), tell('Hardware', 'Stack', stacks && (stack ? `${text(stack.name)}: ${names.join(', ')}` : '')));
    }
    return out;
  };
}

/* ---------- the organization itself ---------- */

const noSecond = (a: Row) => a.twoFactorAuthEnabled === false && a.authenticationMethod !== 'SAML'; // with SAML the other side asks for it
function adminLine(a: Row): string {
  const sites = listed(a.networks)?.length ?? 0, tags = listed(a.tags)?.length ?? 0, access = text(a.orgAccess), state = text(a.accountStatus), last = dateOf(a.lastActive);
  const what = access && access !== 'none' ? `${access} access` : [sites > 0 && count(sites, 'site'), tags > 0 && count(tags, 'tag')].filter(Boolean).join(' and ') || 'no access';
  return `${text(a.name)} <${text(a.email)}>: ${comma(what, a.authenticationMethod === 'SAML' ? 'signs in over SAML' : a.twoFactorAuthEnabled === true ? 'two-factor sign-in' : noSecond(a) && 'no two-factor sign-in', a.hasApiKey === true && 'API key', state !== 'ok' && state, last && `last active ${last}`)}`;
}
/** Undefined when nothing about it could be read. */
export function orgFacts(o: Row, org: Org): Facts | undefined {
  const { admins, inventory } = org; if (!admins && !inventory) return undefined;
  const without = admins?.filter(noSecond).length, idle = inventory && [...inventory.values()].filter((i) => !text(i.networkId)).map((i) => `${text(i.model)} (${text(i.serial)})`).sort();
  return [fact('', 'Provider', 'Cisco Meraki'), fact('', 'Account / Tenant ID', String(o.id)), fact('', 'Account Name', text(o.name)), fact(M, 'Meraki link', /^https:/.test(text(o.url)) ? text(o.url) : '', { type: 'url' }),
    tell('Administrators', 'Without two-factor sign-in', admins && (without ? `${without} of ${count(admins.length, 'administrator')}` : 'None')),
    tell('Administrators', 'Administrators', admins && orNone([...admins].sort((a, b) => text(a.name).localeCompare(text(b.name))).map(adminLine)), LONG),
    tell(M, 'Unused devices', idle && orNone(idle), TEXT)];
}

export interface License { id: string; name: string; facts: Facts }
const licenseFacts = (type: string, seats: number, used: number | null, until: string, lines: string[]): Facts => [fact('', 'Software / Product', 'Cisco Meraki'), fact('', 'License Type', type), fact('', 'Vendor', 'Cisco Meraki'), fact('', 'Seats Purchased', seats ? String(seats) : ''),
  fact('', 'Seats Used', used === null ? '' : String(used)), fact('', 'Renewal Date', until, { type: 'date', expiry: true }), tell('', 'Licenses', orNone(lines), TEXT)];

/** The licenses of an organization, in each of the three ways Meraki sells them. Null when they could not be read. */
export async function readLicenses(ctx: Meraki, o: Row, suffix: string, extra: Extra): Promise<License[] | null> {
  const model = text(o.licensing?.model), id = `license:${o.id}`, name = `Cisco Meraki licensing${suffix}`;
  if (model === 'subscription') {
    const subs = await extra<Row[] | null>('subscriptions', () => list(ctx, '/administered/licensing/subscription/subscriptions', { 'organizationIds[]': String(o.id) }), null);
    return subs && subs.map((s) => ({ id: `${id}:${s.subscriptionId}`, name: `Cisco Meraki subscription ${text(s.name) || text(s.subscriptionId)}`,
      facts: [...licenseFacts('Subscription', Number(s.counts?.seats?.limit) || 0, s.counts?.seats?.assigned ?? null, dateOf(s.endDate), (listed(s.entitlements) ?? []).map((e) => `${text(e.sku)}: ${e.seats?.assigned ?? 0} of ${e.seats?.limit ?? 0} used`)), fact('', 'License status', words(s.status)), fact('', 'Order Number', text(s.webOrderId))] }));
  }
  if (model === 'per-device') {
    const all = await extra<Row[] | null>('licenses', () => list(ctx, `/organizations/${o.id}/licenses`), null);
    if (!all?.length) return all && [];
    const live = all.filter((l) => l.state !== 'expired'), used = live.filter((l) => text(l.deviceSerial)), ends = used.map((l) => dateOf(l.expirationDate)).filter(Boolean).sort();
    // In use first, then what is left over, then what has run out, each by its date.
    const kinds = new Map<string, { order: string; line: string; n: number }>();
    for (const l of all) {
      const until = dateOf(l.expirationDate), gone = l.state === 'expired', busy = !gone && !!text(l.deviceSerial), type = text(l.licenseType);
      const line = gone ? `expired ${until}` : `${busy ? '' : l.state === 'recentlyQueued' ? 'queued ' : 'unused '}${until && `until ${until}`}`, k = `${type}|${line}`, old = kinds.get(k);
      if (old) old.n++; else kinds.set(k, { order: `${gone ? 2 : busy ? 0 : 1}${until}${type}`, line: `${type}: # ${line}`.trim(), n: 1 });
    }
    return [{ id, name, facts: licenseFacts('Per device', live.length, used.length, ends[0] ?? '', [...kinds.values()].sort((a, b) => a.order.localeCompare(b.order)).map((x) => x.line.replace('#', String(x.n)))) }];
  }
  const lic = await extra<Row | null>('license overview', async () => (await get(ctx, `/organizations/${o.id}/licenses/overview`)) as Row | null, null), until = dateOf(lic?.expirationDate);
  if (!until) return null; // without a date it says nothing about this kind of license
  const counts = Object.entries((lic!.licensedDeviceCounts ?? {}) as Record<string, number>);
  return [{ id, name, facts: licenseFacts('Co-termination', counts.reduce((n, [, x]) => n + x, 0), null, until, counts.map(([k, n]) => `${k}: ${n}`)) }];
}
