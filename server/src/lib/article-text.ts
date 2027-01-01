/* The text of an article over time: every change raises `rev` and keeps what was there before, except that the automatic
   saves of one sitting count as one change. Whoever writes to `articles` calls this first, inside the same transaction. */
import { newId, nowIso, run, type DB } from '../db.js';

export interface ArticleText { id: string; name: string; html: string; rev: number; text_at: string; text_by: string; run_at: string; updated_at: string }

/** A pause of this long ends a sitting, and a long sitting is cut into parts. */
const PAUSE = 10 * 60_000, LONG = 30 * 60_000, KEEP = 100;

/** Returns whether this began a new sitting (true for every change that is not an automatic save). */
export async function changeText(db: DB, row: ArticleText, next: { name: string; html: string }, by: string, auto = false): Promise<boolean> {
  if (next.name === row.name && next.html === row.html) return false;
  const now = nowIso(), ago = (at: string) => Date.parse(now) - (Date.parse(at) || 0);
  const goesOn = auto && row.text_by === by && ago(row.text_at) < PAUSE && ago(row.run_at) < LONG;
  if (!goesOn && row.html.trim()) {
    await run(db, 'INSERT INTO article_versions (id, article_id, name, html, saved_at, saved_by) VALUES (?, ?, ?, ?, ?, ?)', newId('av'), row.id, row.name, row.html, row.text_at || row.updated_at, row.text_by);
    await run(db, 'DELETE FROM article_versions WHERE article_id = ? AND id NOT IN (SELECT id FROM article_versions WHERE article_id = ? ORDER BY saved_at DESC, rowid DESC LIMIT ?)', row.id, row.id, KEEP);
  }
  row.rev += 1; row.text_at = now; row.text_by = by; if (!goesOn) row.run_at = now;
  await run(db, 'UPDATE articles SET rev = ?, text_at = ?, text_by = ?, run_at = ? WHERE id = ?', row.rev, row.text_at, row.text_by, row.run_at, row.id);
  return !goesOn;
}

/** Who has an article open for writing. Kept in memory: after a restart the next sign of life fills it again. */
export function presence(ttl = 45_000) {
  const open = new Map<string, Map<string, { user: string; name: string; at: number }>>();
  return (article: string, tab: string, user: { id: string; name: string }, done: boolean): { name: string; you: boolean }[] => {
    const here = open.get(article) ?? new Map(), now = Date.now();
    if (done) here.delete(tab); else here.set(tab, { user: user.id, name: user.name, at: now });
    for (const [k, v] of here) if (now - v.at > ttl) here.delete(k);
    if (here.size) open.set(article, here); else open.delete(article);
    const others = new Map([...here].filter(([k]) => k !== tab).map(([, v]) => [v.user, { name: v.name, you: v.user === user.id }]));
    return [...others.values()];
  };
}
