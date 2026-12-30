/* Two versions of a document: what changed on which side, and what has to happen. No database and no network in here. */
import { fingerprint } from '../slices/crypto.js';

/** in: the provider is right. out: Atlas is right. both: whoever changed it, and a person when both did. */
export type Mode = 'in' | 'out' | 'both';
export type Values = Record<string, string>;
/** Per value [hash here, hash there] from when both sides last agreed. */
export type Base = Record<string, [string, string]>;

/** Links to pictures are signed anew with every answer, so what follows the "?" does not count. */
const steady = (v: string) => v.replace(/(\bsrc="[^"?]*)\?[^"]*"/g, '$1"').replace(/\r\n/g, '\n');
export const hash = (v: string) => (v === '' ? '' : fingerprint(steady(v)));
/** Names of values: "s:…" is a secret, "f:…" a field of a template, the rest belongs to the document itself. */
export const isSecret = (k: string) => k.startsWith('s:');
/** The same words and tags, however they are spaced. */
export const alike = (a: string, b: string) => { const flat = (v: string) => steady(v).replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').replace(/> /g, '>').replace(/ </g, '<').replace(/<br ?\/>/g, '<br>').trim(); return a === b || flat(a) === flat(b); };

export interface Decision { take: string[]; send: string[]; clash: string[]; agree: string[] }

/** `theirs` may lack a value that was not read again because nothing changed there. `fixed`: the provider does not let us write these. */
export function decide(mode: Mode, base: Base, mine: Values, theirs: Values, fixed: ReadonlySet<string>): Decision {
  const d: Decision = { take: [], send: [], clash: [], agree: [] };
  const known = Object.keys(base).length > 0;
  for (const k of Object.keys(mine)) {
    const b = base[k], there = theirs[k];
    if (there === undefined) { if (b && hash(mine[k]!) !== b[0]) (mode === 'in' || fixed.has(k) ? d.take : d.send).push(k); continue; }
    const here = !b || hash(mine[k]!) !== b[0], away = !b || hash(there) !== b[1];
    if (!here && !away) continue;
    if (isSecret(k) ? mine[k] === there : alike(mine[k]!, there)) d.agree.push(k);
    else if (fixed.has(k)) { if (mode !== 'out') d.take.push(k); }
    // Compared for the first time: what only one of them has goes to the other, the rest is for a person.
    else if (!b) (mode === 'in' || mine[k] === '' ? d.take : there === '' || (mode === 'out' && known) ? d.send : d.clash).push(k);
    else if (mode === 'in') d.take.push(k);
    else if (mode === 'out') d.send.push(k);
    else (here && away ? d.clash : here ? d.send : d.take).push(k);
  }
  return d;
}
