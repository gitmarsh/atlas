/* Slice A — Admin > Settings: one JSON object per section (general, security, design).
   PUT takes a full object or a partial patch (merged over the saved values). */
import type { FastifyInstance } from 'fastify';
import { z, type ZodObject, type ZodRawShape, type ZodType } from 'zod';
import type { RoutePlugin } from '../app.js';
import { one, tx } from '../db.js';
import { ApiError, parse } from '../http.js';
import { checkIpSettings } from '../identity/ip.js';
import { logActivity } from '../records.js';
import { getSettings, requireAdmin, saveSettings, settingsWithDefaults } from '../identity/shared.js';

const hex = /^#[0-9a-fa-f]{6}$/i;
const ipText = /^[0-9a-fA-F:.\/]+$/;
const frameText = /^https:\/\/\S+$/;

export const generalSchema = z.object({
  instance: z.string().trim().min(1, 'Business name cannot be empty').max(120),
  singular: z.string().trim().min(1, 'Enter a singular name').max(60),
  plural: z.string().trim().min(1, 'Enter a plural name').max(60),
  weekStart: z.enum(['Sunday', 'Monday']),
  timezone: z.string().trim().min(1).max(120),
  /** IANA name for everybody who has not chosen one; empty: each browser's own. */
  timeZone: z.string().max(60).refine((v) => { if (!v) return true; try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } }, 'Unknown time zone').optional(),
  /** Core tools that are not shown. Their records stay. */
  hidden: z.array(z.enum(['passwords', 'processes', 'kb', 'photos', 'networks', 'racks', 'websites', 'scripts', 'ai', 'expirations', 'vault'])).optional(),
  /** Look for the websites of clients at the domains Atlas knows (automation/find-websites.ts). */
  findWebsites: z.boolean().optional(),
  /** The address people open Atlas with; used in mails and for single sign-on. */
  publicUrl: z.string().trim().max(500).refine((v) => v === '' || /^https?:\/\/[^\s?#]+$/.test(v), 'The address starts with https://').optional(),
});

export const securitySchema = z.object({
  ipControl: z.boolean(),
  ips: z.array(z.object({ ip: z.string().trim().regex(ipText, 'Enter an IP address or CIDR range'), desc: z.string().trim().max(200).default('') })).max(200),
  csp: z.object({ frame: z.boolean(), media: z.boolean(), style: z.boolean(), script: z.boolean() }),
  /** Look passwords up in Have I Been Pwned (see slices/pwned.ts). */
  pwnedCheck: z.boolean().default(false),
  /** Links that share or request a login with someone outside. Off: none can be made and the existing ones stop working. */
  sharing: z.boolean().default(true),
  /** Signed out after this long without using Atlas. */
  idleMinutes: z.number().int().min(5, 'At least 5 minutes').max(10080, 'At most a week').default(10080),
  /** Everyone who signs in with a password needs a second factor. */
  require2fa: z.boolean().default(false),
  /** What the password generator starts with. */
  generator: z.object({ mode: z.enum(['all', 'say', 'read', 'words']), length: z.number().int().min(8).max(64), words: z.number().int().min(4).max(10), sep: z.enum(['-', '.', '_', ' ']), caps: z.boolean(), number: z.boolean() }).optional(),
  frames: z.array(z.string().trim().regex(frameText, 'Enter a source starting with https://')).max(200),
});

export const designSchema = z.object({
  accentLight: z.union([z.literal(''), z.string().regex(hex, 'Use a #rrggbb color')]),
  accentDark: z.union([z.literal(''), z.string().regex(hex, 'Use a #rrggbb color')]),
});

type Security = z.infer<typeof securitySchema>;

type LooseObject = ZodObject<ZodRawShape, any, any>;
type Loose = ZodType<Record<string, unknown>, any, any>;

interface SectionDef {
  schema: LooseObject;
  /** Same schema with every leaf optional, for PATCH-style bodies. */
  patchSchema: LooseObject;
  /** Shallow merge over the saved object; nested `csp` merges one level deep. */
  merge: (current: Record<string, unknown>, patch: Record<string, unknown>) => Record<string, unknown>;
  validate?: (value: Record<string, unknown>) => void;
}

/** What good documentation of a client contains; the page works out a rating from it. */
export const standardsSchema = z.object({
  rules: z.array(z.object({ kind: z.enum(['layout', 'passwords', 'articles', 'processes', 'websites', 'networks', 'photos']), layoutId: z.string().optional(), min: z.number().int().min(1).max(1000), fields: z.array(z.string()).max(100).default([]) })).max(200),
});

const portalSchema = z.object({ layouts: z.array(z.string()).max(500) });

const sections: Record<string, SectionDef> = {
  portal: { schema: portalSchema, patchSchema: portalSchema.partial(), merge: (c, p) => ({ ...c, ...p }) },
  standards: { schema: standardsSchema, patchSchema: standardsSchema.partial(), merge: (c, p) => ({ ...c, ...p }) },
  general: { schema: generalSchema, patchSchema: generalSchema.partial(), merge: (c, p) => ({ ...c, ...p }) },
  security: {
    schema: securitySchema,
    patchSchema: securitySchema.extend({ csp: securitySchema.shape.csp.partial() }).partial(),
    merge: (c, p) => {
      const out = { ...c, ...p };
      if (p.csp && c.csp) out.csp = { ...(c.csp as object), ...(p.csp as object) };
      return out;
    },
    validate: (v) => {
      const s = v as unknown as Security;
      if (s.ipControl && s.ips.length === 0) throw ApiError.badRequest('Add at least one IP address to enable IP access control', { ipControl: 'Add at least one IP address first' });
    },
  },
  design: { schema: designSchema, patchSchema: designSchema.partial(), merge: (c, p) => ({ ...c, ...p }) },
};

const settings: RoutePlugin = (app, ctx) => {
  requireAdmin(app);
  const db = ctx.db;

  const sectionOf = (raw: string): SectionDef => {
    const def = sections[raw];
    if (!def) throw ApiError.notFound('Settings section');
    return def;
  };

  app.get('/api/admin/settings/:section', async (req) => {
    const { section } = req.params as { section: string };
    sectionOf(section);
    return await settingsWithDefaults<Record<string, unknown>>(db, section);
  });

  app.put('/api/admin/settings/:section', async (req) => tx(db, async () => {
    const { section } = req.params as { section: string };
    const def = sectionOf(section);
    const patch = parse(def.patchSchema as unknown as Loose, req.body);
    const next = parse(def.schema as unknown as Loose, def.merge(await settingsWithDefaults<Record<string, unknown>>(db, section), patch));
    def.validate?.(next);
    if (section === 'security' && next.require2fa && !(await settingsWithDefaults<{ require2fa?: boolean }>(db, section)).require2fa) {
      const you = (await one<{ totp_enabled: number; password_hash: string }>(db, 'SELECT totp_enabled, password_hash FROM users WHERE id = ?', req.user!.id))!;
      if (!you.totp_enabled && you.password_hash !== '!') throw ApiError.badRequest('Validation failed', { require2fa: 'Turn on two-factor for your own account first (Profile)' });
    }
    if (section === 'security') checkIpSettings(req, next as { ipControl: boolean; ips: { ip: string }[] });
    await saveSettings(db, section, next, req.user!.id);
    await logActivity(db, { actorUserId: req.user!.id, action: 'updated settings', title: `Admin › ${section} settings` });
    return await getSettings(db, section);
  }));
};

export default settings;
