/* One question at a time per person, with errors people can read. */
import type { SessionUser } from '../auth.js';
import type { DB } from '../db.js';
import { ApiError } from '../http.js';
import { aiSettings, answer, type Turn } from './chat.js';
import type { Done, Download, Proposal } from './hands.js';
import { Lookup, type Extra, type Source } from './tools.js';

const busy = new Set<string>();
/** What may come back besides the text: proposals to click, what was done, links to it, and the secrets behind the stand-ins in the text. */
export interface Helper extends Extra { proposals: Proposal[]; done?: Done[]; downloads?: Download[]; sources?: Source[]; secretsIn?(text: string): Record<string, string> }
export interface Answer { text: string; sources: Source[]; proposals?: Proposal[]; done?: Done[]; downloads?: Download[]; secrets?: Record<string, string> }

export async function ask(db: DB, user: SessionUser, turns: Turn[], prompt?: string, model?: string, extra: Helper | null = null): Promise<Answer> {
  if ((await aiSettings(db)).provider === 'off') throw ApiError.badRequest('The assistant is off. An administrator can set it up under Admin › AI');
  if (busy.has(user.id)) throw new ApiError(429, 'busy', 'Your last question is still being answered');
  busy.add(user.id);
  try {
    const lookup = await Lookup.open(db, user, extra);
    let text: string;
    // What was changed before the provider failed is changed: the person has to hear of it.
    try { text = await answer(db, user.name, turns, lookup, prompt, model); } catch (e) { if (!extra?.done?.length && !extra?.proposals.length) throw e; text = `The AI provider stopped in the middle of this: ${(e as Error).message}\n\nWhat was done until then, and what is ready for your click, is listed below.`; }
    const made = extra?.sources ?? [], secrets = extra?.secretsIn?.(text) ?? {};
    return { text, sources: [...made, ...lookup.sources.filter((s) => !made.some((m) => m.id === s.id))].slice(0, 12), ...(extra?.proposals.length ? { proposals: extra.proposals } : {}), ...(extra?.done?.length ? { done: extra.done } : {}), ...(extra?.downloads?.length ? { downloads: extra.downloads } : {}), ...(Object.keys(secrets).length ? { secrets } : {}) };
  } catch (e) { throw new ApiError(502, 'provider', (e as Error).message); } finally { busy.delete(user.id); }
}
