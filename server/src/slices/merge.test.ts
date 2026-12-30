/* assets/merge.js: what two people wrote in the same article, put together part by part. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type Change = { from: number; to: number; by: string[] };
const page = {} as { Merge: { changes(a: string[], b: string[]): Change[]; merge(base: string[], mine: string[], theirs: string[], both?: boolean): string[] | null } };
new Function('window', readFileSync(new URL('../../../assets/merge.js', import.meta.url), 'utf8'))(page);
const { changes, merge } = page.Merge, s = (t: string) => t.split('').filter(Boolean), m = (a: string, b: string, c: string) => merge(s(a), s(b), s(c))?.join('') ?? null;

describe('merging two texts', () => {
  it('finds what changed', () => {
    expect(changes(s('abcd'), s('abcd'))).toEqual([]);
    expect(changes(s('abcd'), s('aXcdY'))).toEqual([{ from: 1, to: 2, by: ['X'] }, { from: 4, to: 4, by: ['Y'] }]);
    expect(changes([], s('ab'))).toEqual([{ from: 0, to: 0, by: ['a', 'b'] }]);
  });
  it('puts changes in different places together', () => {
    expect(m('abcd', 'aXcd', 'abcY')).toBe('aXcY');
    expect(m('abcd', 'abcdE', 'Zabcd')).toBe('ZabcdE');
    expect(m('abcd', 'acd', 'abcQd')).toBe('acQd');
    expect(m('abcd', 'aXcd', 'abYd')).toBe('aXYd');
    expect(m('abcd', 'aXcd', 'abcd')).toBe('aXcd');
  });
  it('takes the same change once', () => { expect(m('abcd', 'aXcdE', 'aXcd')).toBe('aXcdE'); });
  it('leaves the choice to a person when both changed the same place', () => {
    expect(m('abcd', 'aXcd', 'aYcd')).toBeNull();
    expect(m('abcd', 'acd', 'aYcd')).toBeNull();
    expect(m('ab', 'abX', 'abY')).toBeNull();
    expect(m('abcd', 'aXd', 'abYd')).toBeNull();
  });
  it('can keep what both wrote in the same place', () => {
    const both = (a: string, b: string, c: string) => merge(s(a), s(b), s(c), true)!.join('');
    expect(both('abcd', 'aXcd', 'aYcd')).toBe('aXYcd');
    expect(both('abcd', 'acd', 'aYcd')).toBe('aYcd');
    expect(both('ab', 'abX', 'abY')).toBe('abXY');
    expect(both('abcd', 'aXd', 'abYd')).toBe('aXbYd');
    expect(both('abcdef', 'aXcdeQ', 'aYcdef')).toBe('aXYcdeQ');
  });
  it('agrees with doing one after the other, whatever the changes are', () => {
    let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const edit = (t: string[], from: number, to: number) => { const o = [...t]; for (let i = 0; i < 3; i++) { const at = from + rnd(to - from); if (rnd(2)) o[at] = `<${rnd(99)}>`; } return o; };
    for (let i = 0; i < 300; i++) {
      const base = Array.from({ length: 12 }, (_, k) => `p${k}`), mine = edit(base, 0, 5), theirs = edit(base, 6, 12);
      expect(merge(base, mine, theirs)).toEqual([...mine.slice(0, 6), ...theirs.slice(6)]);
    }
  });
});
