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
/** Names of values: "f:…" is a field of a template, "s:…" a password, "p:…" a password that the provider keeps as ordinary
    text and Atlas encrypts, the rest belongs to the document itself. */
export const isSecret = (k: string) => k.startsWith('s:') || k.startsWith('p:');
/** The same words and tags, however they are spaced. */
export const alike = (a: string, b: string) => { const flat = (v: string) => steady(v).replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').replace(/> /g, '>').replace(/ </g, '<').replace(/<br ?\/>/g, '<br>').trim(); return a === b || flat(a) === flat(b); };

export interface Decision { take: string[]; send: string[]; clash: string[]; agree: string[]; /** Changed here, and the provider did not say what it has. */ unread: string[] }
/** Instead of a hash: nothing is agreed on any more, and only a person may say which one stays. */
export const HELD = 'held';

/** `theirs` lacks what the provider did not tell: a list without the texts, a password shown as dots. That is not the same
    as unchanged, so nothing is sent over it unless Atlas is right anyway. `fixed`: the provider does not let us write these. */
export function decide(mode: Mode, base: Base, mine: Values, theirs: Values, fixed: ReadonlySet<string>): Decision {
  const d: Decision = { take: [], send: [], clash: [], agree: [], unread: [] };
  const known = Object.keys(base).length > 0;
  for (const k of Object.keys(mine)) {
    const b = base[k], there = theirs[k], held = b?.[0] === HELD;
    if (there === undefined) {
      if (b ? hash(mine[k]!) !== b[0] : mine[k] !== '') (mode === 'out' && b && !held && !fixed.has(k) ? d.send : d.unread).push(k);
      continue;
    }
    const here = !b || hash(mine[k]!) !== b[0], away = !b || hash(there) !== b[1];
    if (!here && !away) continue;
    if (isSecret(k) ? mine[k] === there : alike(mine[k]!, there)) d.agree.push(k);
    else if (fixed.has(k)) { if (mode !== 'out') d.take.push(k); }
    else if (held && mode !== 'in') d.clash.push(k);
    // Where Atlas is right, an empty field waits to be filled in: nothing comes from there, and nothing is emptied there.
    else if (!b && mode === 'out' && mine[k] === '') continue;
    // Compared for the first time: what only one of them has goes to the other, the rest is for a person.
    else if (!b) (mode === 'in' || mine[k] === '' ? d.take : there === '' || (mode === 'out' && known) ? d.send : d.clash).push(k);
    else if (mode === 'in') d.take.push(k);
    else if (mode === 'out') d.send.push(k);
    // A password that is gone there may only be out of sight for the person who signed in.
    else ((here && away) || (isSecret(k) && away && there === '') ? d.clash : here ? d.send : d.take).push(k);
  }
  return d;
}
