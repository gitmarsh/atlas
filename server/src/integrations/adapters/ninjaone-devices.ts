/* What a NinjaOne device record says, as asset fields. Shapes follow the Public API 2.0 spec
   (AgentDevice, MdmDevice, VMHost, VMGuest, NMSTarget ... of /v2/devices-detailed). Any part may be missing. */
import { addressParts } from '../../lib/address.js';
import type { Device, FieldSpec, LayoutSpec } from '../asset-sync.js';
import { orNone } from './assets.js';
import type { ServerFacts } from './ninjaone-servers.js';

export interface NinjaDevice {
  id: number; organizationId: number; locationId?: number; parentDeviceId?: number;
  nodeClass?: string; deviceType?: string; approvalStatus?: string;
  nodeRoleId?: number; policyId?: number; rolePolicyId?: number; assignedOwnerUid?: string;
  displayName?: string; systemName?: string; dnsName?: string; netbiosName?: string;
  created?: number; lastContact?: number; tags?: string[]; lastLoggedInUser?: string;
  ipAddresses?: string[]; macAddresses?: string[]; publicIP?: string;
  os?: { name?: string; architecture?: string; buildNumber?: string; releaseId?: string; lastBootTime?: number };
  system?: { manufacturer?: string; model?: string; serialNumber?: string; biosSerialNumber?: string; assetSerialNumber?: string; domain?: string; domainRole?: string; virtualMachine?: boolean; chassisType?: string; totalPhysicalMemory?: number; build?: string };
  memory?: { capacity?: number };
  processors?: { name?: string; numCores?: number; numLogicalCores?: number }[];
  volumes?: { name?: string; driveLetter?: string; label?: string; deviceType?: string; fileSystem?: string; capacity?: number; freeSpace?: number; bitLockerStatus?: { protectionStatus?: string; encryptionMethod?: string } }[];
  network?: { imei?: string; meid?: string; iccId?: string; eid?: string; phoneNumber?: string; carrier?: string }[];
  /** A virtual host has these instead of `system`, `os`, `memory` and `processors` ... */
  vendor?: string; model?: string; serviceTag?: string; cpuModel?: string; cpuPackages?: number; cpuCores?: number; cpuThreads?: number; memorySize?: number; releaseName?: string; version?: string; buildNumber?: string; lastBootTime?: number;
  /** ... and a virtual machine some of them, and these. */
  guestOSFullName?: string; toolStatus?: string; toolsVersion?: string; snapshotCount?: number;
  references?: { warranty?: { startDate?: number; endDate?: number; manufacturerFulfillmentDate?: number } };
}
export interface Antivirus { productName?: string; productState?: string; definitionStatus?: string; version?: string }
export interface Context {
  webUrl: string;
  locations: Map<number, string>;
  names: Map<number, string>;
  /** Names by id; null when NinjaOne did not give the list. */
  roles: Map<number, string> | null;
  policies: Map<number, string> | null;
  /** By the user's uid. */
  owners: Map<string, string>;
  servers: Map<number, ServerFacts>;
  antivirus: Map<number, Antivirus[]>;
  /** Of a device that is in the report, also the chosen fields that are empty. */
  custom: Map<number, { label: string; value: string }[]>;
}

/* ---------- layouts ---------- */
export const COMPUTER: LayoutSpec = { id: 'computer-assets', name: 'Computer Assets', icon: 'computer-assets', desc: 'Track computers and servers', listColumns: ['Model', 'Service tag', 'Operating system'] };
const VM: LayoutSpec = { id: 'virtual-machines', name: 'Virtual Machines', icon: 'virtual-machines', desc: 'Track virtual machines and their hosts', listColumns: ['Host Server', 'Operating System', 'vCPUs'] };
export const MOBILE: LayoutSpec = { id: 'mobile-devices', name: 'Mobile Devices', icon: 'mobile-devices', desc: 'Track phones, tablets, and hotspots', listColumns: ['Make / Model', 'Serial Number', 'Phone Number'] };
const NETWORK: LayoutSpec = { id: 'network-devices', name: 'Network Devices', icon: 'network-devices', desc: 'Track routers and other network equipment', listColumns: ['Device type', 'IP address', 'MAC address'] };
/** Device classes with a layout of their own (080_more_layouts.sql). */
const BY_CLASS: Record<string, LayoutSpec> = {
  NMS_FIREWALL: { id: 'firewalls', name: 'Firewalls', icon: 'firewalls', desc: 'Document firewalls, firmware and management access', listColumns: ['Model', 'WAN IP', 'Firmware'] },
  NMS_SWITCH: { id: 'switches', name: 'Switches', icon: 'switches', desc: 'Document switch models, port counts, and firmware', listColumns: ['Model', 'IP address', 'Ports'] },
  NMS_WAP: { id: 'wireless', name: 'Wireless', icon: 'wireless', desc: 'Document access points, SSIDs, and wireless networks', listColumns: ['Model', 'SSID', 'Location'] },
  NMS_PRINTER: { id: 'printing', name: 'Printing', icon: 'printing', desc: 'Document printers, copiers and print servers', listColumns: ['Model', 'IP address', 'Location'] },
};
const HOST: LayoutSpec = { id: 'hyper-visor', name: 'Hyper Visor', icon: 'hyper-visor', desc: 'Document virtualization hosts and clusters', listColumns: ['Platform', 'Model', 'IP address'] };
for (const c of ['VMWARE_VM_HOST', 'HYPERV_VMM_HOST', 'NMS_VM_HOST']) BY_CLASS[c] = HOST;
const OTHER: LayoutSpec = { id: 'special-role-devices', name: 'Special Role Devices', icon: 'special-role-devices', desc: 'Document servers, NAS, UPS, and other infrastructure', listColumns: ['Device type', 'IP address', 'Location'] };
const CAMERA: LayoutSpec = { id: 'security-cameras', name: 'Security Cameras', icon: 'security-cameras', desc: 'Document camera systems and their recorders', listColumns: ['Manufacturer / Platform', 'Retention Period'] };
/** Equipment somebody wrote down in NinjaOne by hand has no class that says what it is, only the role it was given. */
const BY_ROLE: [RegExp, LayoutSpec][] = [
  [/firewall/i, BY_CLASS.NMS_FIREWALL!], [/switch/i, BY_CLASS.NMS_SWITCH!], [/access point|wireless|\bw?ap\b/i, BY_CLASS.NMS_WAP!], [/print|copier|plotter/i, BY_CLASS.NMS_PRINTER!], [/camera|\b[nd]vr\b/i, CAMERA],
  [/mobile|smartphone|iphone|tablet|ipad|hotspot/i, MOBILE], [/router|gateway|modem/i, NETWORK], [/server|laptop|notebook|desktop|workstation|computer|\bpc\b/i, COMPUTER],
];
const byHand = (d: NinjaDevice) => d.nodeClass === 'UNMANAGED_DEVICE' || d.nodeClass === 'MANAGED_DEVICE';
const roleOf = (d: NinjaDevice, c: Context) => c.roles?.get(d.nodeRoleId ?? -1) ?? '';

/** Monitors and collectors, not equipment. */
const NOT_ASSETS = new Set(['CLOUD_MONITOR_TARGET', 'NMS_DIAL_MANAGER', 'NMS_IPSLA', 'NMS_NETWORK_MANAGEMENT_AGENT']);
const TYPE_NAMES: Record<string, string> = {
  WINDOWS_SERVER: 'Windows server', WINDOWS_WORKSTATION: 'Windows workstation', LINUX_WORKSTATION: 'Linux workstation', LINUX_SERVER: 'Linux server', MAC: 'Mac', MAC_SERVER: 'Mac server',
  ANDROID: 'Android device', AOSP: 'Android device', APPLE_IOS: 'iPhone', APPLE_IPADOS: 'iPad', CHROMEOS: 'ChromeOS device', VMWARE_VM_HOST: 'VMware host', VMWARE_VM_GUEST: 'VMware virtual machine',
  HYPERV_VMM_HOST: 'Hyper-V host', HYPERV_VMM_GUEST: 'Hyper-V virtual machine', NMS_WAP: 'Wireless access point', NMS_PRIVATE_NETWORK_GATEWAY: 'Network gateway', NMS_VM_HOST: 'Virtual machine host',
};

export function isAsset(d: NinjaDevice): boolean {
  return !NOT_ASSETS.has(d.nodeClass ?? '');
}
function layoutOf(d: NinjaDevice, role: string): LayoutSpec {
  const c = d.nodeClass ?? '';
  if (byHand(d)) return BY_ROLE.find(([is]) => is.test(role))?.[1] ?? OTHER;
  if (BY_CLASS[c]) return BY_CLASS[c]!;
  if (/_VM_GUEST$|_VMM_GUEST$/.test(c) || c === 'NMS_VIRTUAL_MACHINE') return VM;
  if (/^(ANDROID|AOSP|APPLE_)/.test(c)) return MOBILE;
  if (/^NMS_/.test(c) && !['NMS_COMPUTER', 'NMS_SERVER'].includes(c)) return NETWORK;
  return d.system?.virtualMachine ? VM : COMPUTER;
}
function typeName(c: string): string {
  if (TYPE_NAMES[c]) return TYPE_NAMES[c]!;
  return sentence(c.replace(/^NMS_/, ''));
}
/** "ROUTER" -> "Router", "MINI_TOWER" -> "Mini tower". */
function sentence(s: string): string {
  const t = s.replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/* ---------- formatting ---------- */
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const unique = (list: (string | undefined)[] | undefined) => [...new Set((list ?? []).map(text).filter(Boolean))];
/** Capacities as people name them: 17179869184 -> "16 GB", 1099511627776 -> "1 TB". */
export function size(bytes: unknown): string {
  if (typeof bytes !== 'number' || !(bytes > 0)) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const n = Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10)), v = bytes / 1024 ** n;
  return `${v >= 10 || Number.isInteger(v) ? Math.round(v) : v.toFixed(1)} ${units[n]}`;
}
/** Memory is reported a little under what is installed, because firmware keeps some. */
export function memory(bytes: unknown): string {
  if (typeof bytes !== 'number' || !(bytes > 0)) return '';
  const gb = bytes / 1024 ** 3, whole = Math.ceil(gb);
  return gb >= 1 && whole - gb < 0.35 ? `${whole % 2 && whole > 3 ? whole + 1 : whole} GB` : size(bytes);
}
/** NinjaOne sends seconds since 1970, some fields milliseconds. */
const iso = (t: unknown): string => {
  if (typeof t !== 'number' || !(t > 0)) return '';
  const d = new Date(t > 1e11 ? t : t * 1000);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
};
export const day = (t: unknown): string => iso(t).slice(0, 10);
/** With the time, and whose time it is, because Atlas does not know where the person was who entered it. */
export const moment = (t: unknown): string => { const s = iso(t); return s && `${s.slice(0, 16).replace('T', ' ')} UTC`; };
/** Placeholder serials are shared by thousands of machines, so they must never identify one. */
export function serial(...candidates: unknown[]): string {
  const junk = /^(0+|x+|none|n\/?a|unknown|invalid|default string|system serial number|chassis serial number|serial number|to be filled.*|not (specified|applicable|available)|o\.?e\.?m\.?|123456789\d*|\W*)$/i;
  return candidates.map(text).find((s) => s.length >= 4 && !junk.test(s)) ?? '';
}
export function model(s: NinjaDevice['system']): string {
  const junk = /^(to be filled.*|default string|system (manufacturer|product name)|unknown|none)$/i;
  const [make, m] = [text(s?.manufacturer), text(s?.model)].map((x) => (junk.test(x) ? '' : x)) as [string, string];
  return !make || m.toLowerCase().startsWith(make.toLowerCase().split(/[\s,.]/)[0]!) ? m || make : `${make} ${m}`.trim();
}
const routable = (ip: string) => !/^(127\.|169\.254\.|0\.0\.0\.0|::1$|fe80:)/i.test(ip);
type Volume = NonNullable<NinjaDevice['volumes']>[number];
const fixed = (v: Volume) => (v.capacity ?? 0) > 0 && !/removable|cd|network|optical/i.test(v.deviceType ?? '');
function volume(v: Volume): string {
  const name = [text(v.driveLetter) || text(v.name), text(v.label) && `(${text(v.label)})`].filter(Boolean).join(' ');
  // UNKNOWN and PENDING are neither on nor off, so nothing is said.
  const b = v.bitLockerStatus, how = /^(none|unknown)?$/i.test(text(b?.encryptionMethod)) ? '' : ` (${text(b?.encryptionMethod).replace('XTS_AES', 'XTS-AES').replace(/_/g, ' ')})`;
  const lock = b?.protectionStatus === 'PROTECTED' ? `BitLocker on${how}` : b?.protectionStatus === 'UNPROTECTED' ? 'BitLocker off' : '';
  return `${name || 'Volume'}: ${[size(v.capacity), v.freeSpace !== undefined && `${size(v.freeSpace) || '0 GB'} free`, text(v.fileSystem), lock].filter(Boolean).join(', ')}`;
}
function processor(list: NinjaDevice['processors']): string {
  const p = list?.find((x) => text(x.name));
  if (!p) return '';
  const cores = p.numCores ? ` (${p.numCores} cores${p.numLogicalCores ? `, ${p.numLogicalCores} threads` : ''})` : '';
  return `${list!.length > 1 ? `${list!.length} × ` : ''}${text(p.name).replace(/\s+/g, ' ')}${cores}`;
}
/** The cores and threads of a virtual host are those of all its processors together. */
function hostProcessor(d: NinjaDevice): string {
  const cores = [d.cpuCores && `${d.cpuCores} cores`, d.cpuThreads && `${d.cpuThreads} threads`].filter(Boolean).join(', ');
  return `${(d.cpuPackages ?? 1) > 1 ? `${d.cpuPackages} × ` : ''}${text(d.cpuModel).replace(/\s+/g, ' ')}${cores && ` (${cores}${(d.cpuPackages ?? 1) > 1 ? ' in all' : ''})`}`;
}
/** "toolsNotInstalled" -> "Not installed". */
const tools = (d: NinjaDevice) => [sentence(text(d.toolStatus).replace(/^tools_?/i, '').replace(/([a-z])([A-Z])/g, '$1 $2')), text(d.toolsVersion) && `version ${text(d.toolsVersion)}`].filter(Boolean).join(', ');
function antivirus(list: Antivirus[] | undefined): string {
  return unique(list?.map((a) => [text(a.productName), text(a.version)].filter(Boolean).join(' ') + (a.productState ? ` (${text(a.productState).toLowerCase()}${a.definitionStatus ? `, definitions ${text(a.definitionStatus).toLowerCase().replace(/_/g, ' ')}` : ''})` : ''))).join('\n');
}

/* ---------- fields ---------- */
const HW = 'Hardware', SRV = 'Server', OS = 'Operating system details', NET = 'Network', USE = 'Assignment', LIFE = 'Warranty', NINJA = 'NinjaOne';
export const STATUS: FieldSpec = { label: 'NinjaOne status', section: NINJA };

/** `known`: whether NinjaOne gave a full answer, so that an empty value means that there is none any more. */
const FIELDS: { spec: FieldSpec; get: (d: NinjaDevice, c: Context) => string; known?: (d: NinjaDevice, c: Context) => boolean; only?: LayoutSpec[] }[] = [
  { spec: { label: 'Model', aliases: ['Make / Model', 'Make/Model'], section: HW }, get: (d) => model(d.system ?? { manufacturer: d.vendor, model: d.model }) },
  { spec: { label: 'Service tag', aliases: ['Serial number'], section: HW }, get: (d) => serialOf(d) },
  { spec: { label: 'Device type', section: HW }, get: (d, c) => (byHand(d) && roleOf(d, c)) || typeName(d.nodeClass ?? '') },
  { spec: { label: 'Chassis', section: HW }, get: (d) => (/^(unknown|other)?$/i.test(text(d.system?.chassisType)) ? '' : sentence(text(d.system?.chassisType))) },
  { spec: { label: 'Processor', section: HW }, get: (d) => (d.cpuModel ? hostProcessor(d) : processor(d.processors)) },
  { spec: { label: 'vCPUs', section: HW, type: 'number' }, only: [VM], get: (d) => text(d.processors?.reduce((n, p) => n + (p.numLogicalCores ?? p.numCores ?? 0), 0) || d.cpuCores || '') },
  { spec: { label: 'Memory', aliases: ['RAM'], section: HW }, get: (d) => (d.deviceType === 'VMGuest' ? size(d.memorySize) : memory(d.memory?.capacity ?? d.system?.totalPhysicalMemory ?? d.memorySize)) },
  { spec: { label: 'Hard drive size', aliases: ['Storage'], section: HW }, get: (d) => size(d.volumes?.filter(fixed).reduce((n, v) => n + v.capacity!, 0)) },
  { spec: { label: 'Disks', section: HW, type: 'textarea', wide: true, volatile: true }, get: (d) => (d.volumes ?? []).filter(fixed).map(volume).join('\n') },
  { spec: { label: 'Host Server', section: HW }, only: [VM], get: (d, c) => c.names.get(d.parentDeviceId ?? -1) ?? '' },
  { spec: { label: 'Guest tools', section: HW, volatile: true }, only: [VM], get: tools },
  { spec: { label: 'Snapshots', section: HW, type: 'number', volatile: true }, only: [VM], get: (d) => text(d.snapshotCount) },

  { spec: { label: 'Server roles', section: SRV, wide: true }, get: (d, c) => c.servers.get(d.id)?.roles.join(', ') ?? '', known: (d, c) => c.servers.has(d.id) },
  { spec: { label: 'Service accounts', section: SRV, type: 'textarea', wide: true }, get: (d, c) => { const s = c.servers.get(d.id); return s ? orNone(s.accounts) : ''; } },

  { spec: { label: 'Operating system', section: OS }, get: (d) => text(d.os?.name) || text(d.releaseName) || text(d.guestOSFullName) },
  { spec: { label: 'OS version', section: OS }, get: (d) => { const build = text(d.os?.buildNumber ?? d.system?.build ?? d.buildNumber); return [text(d.os?.releaseId) || text(d.version), build && `build ${build}`, text(d.os?.architecture)].filter(Boolean).join(', '); } },
  { spec: { label: 'Last boot', section: OS, volatile: true }, get: (d) => day(d.os?.lastBootTime ?? d.lastBootTime) },
  { spec: { label: 'Antivirus', section: OS, type: 'textarea', wide: true, volatile: true }, get: (d, c) => antivirus(c.antivirus.get(d.id)) },

  { spec: { label: 'Hostname', section: NET }, get: (d) => text(d.dnsName) || text(d.systemName) },
  { spec: { label: 'Domain', section: NET }, get: (d) => text(d.system?.domain) },
  { spec: { label: 'Domain role', section: NET }, get: (d) => text(d.system?.domainRole) },
  { spec: { label: 'IP address', aliases: ['Management IP', 'Management IP Address/URL'], section: NET, volatile: true }, get: (d) => unique(d.ipAddresses).filter(routable).join(', ') },
  { spec: { label: 'MAC address', section: NET }, get: (d) => unique(d.macAddresses).join(', ') },
  { spec: { label: 'Public IP', section: NET, volatile: true }, get: (d) => text(d.publicIP) },

  { spec: { label: 'Location', section: USE }, get: (d, c) => c.locations.get(d.locationId ?? -1) ?? '' },
  { spec: { label: 'Assigned to', aliases: ['Assigned User'], section: USE }, get: (d, c) => c.owners.get(d.assignedOwnerUid ?? '') ?? '', known: (d) => !d.assignedOwnerUid },
  { spec: { label: 'Last user', section: USE, volatile: true }, get: (d) => text(d.lastLoggedInUser) },
  { spec: { label: 'Phone Number', section: USE }, only: [MOBILE], get: (d) => unique(d.network?.map((n) => n.phoneNumber)).join(', ') },
  { spec: { label: 'IMEI', section: USE }, only: [MOBILE], get: (d) => unique(d.network?.map((n) => n.imei)).join(', ') },
  { spec: { label: 'Carrier', section: USE }, only: [MOBILE], get: (d) => unique(d.network?.map((n) => n.carrier)).join(', ') },
  { spec: { label: 'MEID', section: USE }, only: [MOBILE], get: (d) => unique(d.network?.map((n) => n.meid)).join(', ') },
  { spec: { label: 'SIM number (ICCID)', section: USE }, only: [MOBILE], get: (d) => unique(d.network?.map((n) => n.iccId)).join(', ') },
  { spec: { label: 'eSIM number (EID)', section: USE }, only: [MOBILE], get: (d) => unique(d.network?.map((n) => n.eid)).join(', ') },
  { spec: { label: 'MDM Enrolled', section: USE }, only: [MOBILE], get: (d) => (byHand(d) ? '' : 'Yes') },

  { spec: { label: 'Shipped', section: LIFE, type: 'date' }, get: (d) => day(d.references?.warranty?.manufacturerFulfillmentDate) },
  { spec: { label: 'Warranty Start', section: LIFE, type: 'date' }, get: (d) => day(d.references?.warranty?.startDate) },
  { spec: { label: 'Warranty End', section: LIFE, type: 'date', expiry: true }, get: (d) => day(d.references?.warranty?.endDate) },

  { spec: { label: 'NinjaOne link', section: NINJA, type: 'url' }, get: (d, c) => `${c.webUrl}/#/deviceDashboard/${d.id}/overview` },
  { spec: { label: 'NinjaOne role', section: NINJA }, get: roleOf },
  { spec: { label: 'NinjaOne policy', section: NINJA }, get: (d, c) => c.policies?.get(d.policyId || d.rolePolicyId || -1) ?? '', known: (d, c) => !!c.policies && !d.policyId && !d.rolePolicyId },
  { spec: { label: 'NinjaOne tags', section: NINJA }, get: (d) => unique(d.tags).join(', '), known: (d) => Array.isArray(d.tags) },
  { spec: { label: 'Added to NinjaOne', section: NINJA }, get: (d) => day(d.created) },
  { spec: { label: 'Last contact', section: NINJA, volatile: true }, get: (d) => day(d.lastContact) },
];

function serialOf(d: NinjaDevice): string {
  return serial(d.system?.serialNumber, d.system?.biosSerialNumber, d.system?.assetSerialNumber, d.serviceTag);
}
export function nameOf(d: NinjaDevice): string {
  return text(d.displayName) || text(d.systemName) || text(d.dnsName) || text(d.netbiosName) || `Device ${d.id}`;
}

export function toDevice(d: NinjaDevice, c: Context): Device {
  const layout = layoutOf(d, roleOf(d, c));
  const facts: Device['facts'] = FIELDS.filter((f) => !f.only || f.only.includes(layout)).map((f) => ({ spec: f.spec, value: f.get(d, c), ...(f.known?.(d, c) ? { known: true } : {}) }));
  for (const x of c.custom.get(d.id) ?? []) facts.push({ spec: { label: x.label, section: 'NinjaOne custom fields', ...(x.value.length > 80 || x.value.includes('\n') ? { type: 'textarea' as const, wide: true } : {}) }, value: x.value, known: true });
  return {
    id: String(d.id), sourceId: String(d.organizationId), name: nameOf(d), layout, facts, serial: serialOf(d),
    names: [text(d.systemName), text(d.netbiosName), text(d.dnsName), text(d.dnsName).split('.')[0]!],
    importable: !['PENDING', 'STAGED', 'DECOMMISSIONED'].includes(d.approvalStatus ?? ''),
  };
}

/* ---------- locations ---------- */
const PLACE: LayoutSpec = { id: 'locations', name: 'Locations', icon: 'locations', desc: 'Document offices, sites and how to get in', listColumns: ['City', 'State/Region/Province', 'Front Desk Phone Number'] };
/** The ids of locations and contacts in `asset_links`, which holds those of devices as they are: a number, without a colon. */
export const PLACE_ID = 'location:', CONTACT_ID = 'contact:', NOT_DEVICE = '%:%';
export interface NinjaLocation { id: number; organizationId: number; name?: string; address?: string; description?: string }
export function toPlace(l: NinjaLocation): Device {
  const a = addressParts(text(l.address)), fact = (label: string, value: string, more: Partial<FieldSpec> = {}) => ({ spec: { label, section: '', ...more }, value });
  return {
    id: `${PLACE_ID}${l.id}`, sourceId: String(l.organizationId), name: text(l.name) || `Location ${l.id}`, layout: PLACE, serial: '', names: [], importable: true,
    facts: [fact('Address Line 1', a.line1, { aliases: ['Address', 'Street'] }), fact('Address Line 2', a.line2), fact('City', a.city), fact('State/Region/Province', a.state, { aliases: ['State'] }), fact('Postal Code', a.zip, { aliases: ['ZIP', 'Zip Code'] }), fact('Country', a.country), fact('Special Information', text(l.description), { aliases: ['Description'] })],
  };
}
