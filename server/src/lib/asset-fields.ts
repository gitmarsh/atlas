/* Asset layout fields: derivation from a seeded asset, value validation, date parsing.
   Shared by the asset routes, the seeder and the CSV import. */
import { z } from 'zod';
import { LIST_FIELDS } from './list-fields.js';

export const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'url', 'checkbox', 'list', 'email', 'phone', 'asset', 'secret', 'rich'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export interface LayoutField {
  id: string;
  label: string;
  /** Heading the field sits under in the form (`{h}` row before it); null for no heading. */
  section: string | null;
  type: FieldType;
  /** For type `list`: where the choices come from (Admin > Lists). */
  listId?: string;
  wide: boolean;
  /** Expiry fields feed /api/expirations. */
  expiry: boolean;
}

export interface Layout {
  id: string;
  name: string;
  icon: string;
  desc: string;
  listColumns: string[];
  fields: LayoutField[];
  createdAt: string;
  updatedAt: string;
}

/** Labels the prototype treats as expiration dates. */
export const EXPIRY_LABELS = ['End Date', 'Renewal Date', 'Next Battery Replacement', 'Warranty End', 'License Expiration', 'Expiration Date'];

export const layoutFieldSchema = z.object({
  id: z.string().trim().min(1, 'Field id is required'),
  label: z.string().trim().min(1, 'Label is required'),
  section: z.string().trim().nullable().optional().default(null),
  type: z.enum(FIELD_TYPES),
  listId: z.string().optional(),
  wide: z.boolean().optional().default(false),
  expiry: z.boolean().optional().default(false),
});
export const layoutSchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  icon: z.string().trim().min(1).default('circle'),
  desc: z.string().trim().default(''),
  /** Group in the sidebar, and what one record is called. */
  category: z.string().trim().max(40, 'Keep it under 40 characters').optional(),
  singular: z.string().trim().max(60, 'Keep it under 60 characters').optional(),
  listColumns: z.array(z.string().trim().min(1)).default([]),
  fields: z.array(layoutFieldSchema).default([]),
});

/** Derives the layout fields from a seeded asset's `fields` array (the prototype copies the first asset as the template). */
export function deriveLayoutFields(layoutId: string, assetFields: SeedField[]): LayoutField[] {
  const lists = LIST_FIELDS[layoutId] ?? [], out: LayoutField[] = [];
  let section: string | null = null;
  assetFields.forEach((f, i) => {
    if (f.h) { section = f.h; return; }
    if (!f.l) return;
    const label = f.l;
    const value = String(f.v ?? '');
    const expiry = EXPIRY_LABELS.includes(label);
    let type: FieldType = 'text';
    const list = lists.find(([l]) => l === label);
    if (list) { out.push({ id: `fld_${layoutId}_${i}`, label, section, type: 'list', listId: list[1], wide: false, expiry: false }); return; }
    if (expiry) type = 'date';
    else if (f.html || f.full) type = 'rich';
    else if (/^https?:\/\/\S+$/.test(value)) type = 'url';
    else if (/^\d{1,6}$/.test(value) && !/imei|serial|sim|mac|tag/i.test(label)) type = 'number';
    out.push({ id: `fld_${layoutId}_${i}`, label, section, type, wide: !!(f.full || f.html), expiry });
  });
  // The copied samples left the drop-downs out, so they go first, as on the original form.
  const missing = lists.filter(([l]) => !out.some((f) => f.label === l)).map(([label, listId]): LayoutField => ({ id: `fld_${layoutId}_${listId}`, label, section: null, type: 'list', listId, wide: false, expiry: false }));
  return [...missing, ...out];
}

export interface SeedField {
  h?: string;
  l?: string;
  v?: string;
  full?: number | boolean;
  html?: string;
  href?: string;
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** Parses ISO dates / datetimes and "Friday, 14 Jan. 2028" style strings into a `YYYY-MM-DD` date. Returns null when it cannot. */
export function parseDateValue(input: string): string | null {
  const s = String(input ?? '').trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/.exec(s) ?? /([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(s);
  if (m) {
    const month = MONTHS[m[2]!.slice(0, 3).toLowerCase()] ?? MONTHS[m[1]!.slice(0, 3).toLowerCase()];
    const day = Number(m[1]) || Number(m[2]);
    if (month !== undefined && day >= 1 && day <= 31) return `${m[3]}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return null;
}

/** Validates one value against a layout field type. Returns the normalised value or throws an Error with a message. */
export function coerceFieldValue(field: LayoutField, raw: unknown): string {
  let v = raw;
  if (typeof v === 'boolean') v = v ? 'Yes' : 'No';
  if (v === null || v === undefined) v = '';
  if (typeof v !== 'string' && typeof v !== 'number') throw new Error('Enter a value');
  const s = String(v).trim();
  switch (field.type) {
    case 'number': {
      if (s === '') return '';
      if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error('Enter a number');
      return s;
    }
    case 'date': {
      if (s === '') return '';
      if (!parseDateValue(s)) throw new Error('Enter a date (YYYY-MM-DD)');
      return s;
    }
    case 'url': {
      if (s === '') return '';
      if (!/^https?:\/\/\S+$/.test(s)) throw new Error('Enter a full address starting with http:// or https://');
      return s;
    }
    case 'email': {
      if (s !== '' && !/^[^\s@]+@[^\s@]+$/.test(s)) throw new Error('Enter an email address');
      return s;
    }
    case 'checkbox': {
      if (s === '' || /^(yes|no|true|false|on|off|1|0)$/i.test(s)) return /^(yes|true|on|1)$/i.test(s) ? 'Yes' : s === '' ? '' : 'No';
      throw new Error('Enter Yes or No');
    }
    default:
      return s;
  }
}

/** The readable text of a formatted value, for search, tables and exports. */
export function plainText(html: string): string {
  return html.replace(/([^>\s])\s*<(ul|ol)\b/gi, '$1\n<$2').replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
}
export const looksLikeHtml = (s: string) => /<(p|br|b|strong|i|em|u|s|ul|ol|li|h[1-6]|table|a|img|div|span|pre|code|blockquote|hr)\b[^>]*>/i.test(s);

/** The `{h}` / `{l, v}` row order the frontend renders, headings taken from the layout's section order. */
export function templateRows(fields: LayoutField[]): Array<{ h: string } | { field: LayoutField }> {
  const rows: Array<{ h: string } | { field: LayoutField }> = [];
  let lastSection: string | null = null;
  for (const field of fields) {
    if (field.section && field.section !== lastSection) rows.push({ h: field.section });
    lastSection = field.section;
    rows.push({ field });
  }
  return rows;
}
