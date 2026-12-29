import { describe, it, expect } from 'vitest';
import { coerceFieldValue, deriveLayoutFields, parseDateValue, templateRows, type LayoutField } from '../lib/asset-fields.js';
import { parseCsv, toCsv } from '../lib/csv.js';

describe('asset field helpers', () => {
  it('parses ISO and display dates', () => {
    expect(parseDateValue('2028-01-14')).toBe('2028-01-14');
    expect(parseDateValue('2026-05-30T02:22:00')).toBe('2026-05-30');
    expect(parseDateValue('Friday, 14 Jan. 2028')).toBe('2028-01-14');
    expect(parseDateValue('Saturday, 01 Aug. 2026')).toBe('2026-08-01');
    expect(parseDateValue('Jan 14, 2028')).toBe('2028-01-14');
    expect(parseDateValue('soon')).toBeNull();
    expect(parseDateValue('')).toBeNull();
  });

  it('derives layout fields from a seeded asset', () => {
    const fields = deriveLayoutFields('lay', [
      { l: 'Webpage', v: 'https://www.dell.com' },
      { h: 'Support' },
      { l: 'Port', v: '443' },
      { l: 'IMEI', v: '356789012345678' },
      { l: 'Renewal Date', v: 'Saturday, 01 Aug. 2026' },
      { l: 'Notes', v: 'long text', full: 1, html: '<p>long text</p>' },
    ]);
    expect(fields.map((f) => [f.id, f.label, f.section, f.type, f.wide, f.expiry])).toEqual([
      ['fld_lay_0', 'Webpage', null, 'url', false, false],
      ['fld_lay_2', 'Port', 'Support', 'number', false, false],
      ['fld_lay_3', 'IMEI', 'Support', 'text', false, false],
      ['fld_lay_4', 'Renewal Date', 'Support', 'date', false, true],
      ['fld_lay_5', 'Notes', 'Support', 'textarea', true, false],
    ]);
    const rows = templateRows(fields);
    expect(rows.map((r) => ('h' in r ? { h: r.h } : r.field.label))).toEqual(['Webpage', { h: 'Support' }, 'Port', 'IMEI', 'Renewal Date', 'Notes']);
  });

  it('coerces values against the field type', () => {
    const f = (type: LayoutField['type'], expiry = false): LayoutField => ({ id: 'x', label: 'L', section: null, type, wide: false, expiry });
    expect(coerceFieldValue(f('number'), ' 443 ')).toBe('443');
    expect(() => coerceFieldValue(f('number'), 'abc')).toThrow('Enter a number');
    expect(coerceFieldValue(f('number'), '')).toBe('');
    expect(coerceFieldValue(f('checkbox'), true)).toBe('Yes');
    expect(coerceFieldValue(f('checkbox'), 'off')).toBe('No');
    expect(() => coerceFieldValue(f('checkbox'), 'maybe')).toThrow();
    expect(coerceFieldValue(f('url'), 'https://x.example/a?b=1')).toBe('https://x.example/a?b=1');
    expect(() => coerceFieldValue(f('url'), 'x.example')).toThrow('Enter a full address');
    expect(coerceFieldValue(f('date', true), 'Friday, 14 Jan. 2028')).toBe('Friday, 14 Jan. 2028');
    expect(() => coerceFieldValue(f('date'), 'next tuesday')).toThrow('Enter a date');
    expect(coerceFieldValue(f('text'), undefined)).toBe('');
  });

  it('round-trips CSV with quotes and newlines', () => {
    const csv = toCsv([['name', 'Notes'], ['a,b', 'line "1"\nline 2'], ['plain', '']]);
    expect(csv).toBe('name,Notes\n"a,b","line ""1""\nline 2"\nplain,\n');
    expect(parseCsv(csv)).toEqual([['name', 'Notes'], ['a,b', 'line "1"\nline 2'], ['plain', '']]);
    expect(parseCsv('a,b\n\n \n1,2\n')).toEqual([['a', 'b'], ['1', '2']]);
  });
});
