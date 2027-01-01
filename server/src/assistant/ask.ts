/* One question at a time per person, with errors people can read. */
import type { SessionUser } from '../auth.js';
import type { DB } from '../db.js';
import { ApiError } from '../http.js';
import { aiSettings, answer, type Turn } from './chat.js';
import type { Proposal } from './mapping.js';
import { Lookup, type Extra, type Source } from './tools.js';

const busy = new Set<string>();

export async function ask(db: DB, user: SessionUser, turns: Turn[], prompt?: string, model?: string, extra: (Extra & { proposals: Proposal[] }) | null = null): Promise<{ text: string; sources: Source[]; proposals?: Proposal[] }> {
  if ((await aiSettings(db)).provider === 'off') throw ApiError.badRequest('The assistant is off. An administrator can set it up under Admin › AI');
  if (busy.has(user.id)) throw new ApiError(429, 'busy', 'Your last question is still being answered');
  busy.add(user.id);
  try { const lookup = await Lookup.open(db, user, extra), text = await answer(db, user.name, turns, lookup, prompt, model); return { text, sources: lookup.sources.slice(0, 12), ...(extra?.proposals.length ? { proposals: extra.proposals } : {}) }; } catch (e) { throw new ApiError(502, 'provider', (e as Error).message); } finally { busy.delete(user.id); }
}
