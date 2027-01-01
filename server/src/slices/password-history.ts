/* What a password was before it was changed. Kept so that one wrong save does not lose a working login. */
import { all, newId, nowIso, run, type DB } from '../db.js';
import { encryptSecret } from './crypto.js';

const KEEP = 10;
export interface HistoryRow { id: string; password_id: string; secret: string; until: string; changed_by: string }

export async function rememberPassword(db: DB, passwordId: string, value: string, by: string): Promise<void> {
  if (!value) return;
  await run(db, 'INSERT INTO password_history (id, password_id, secret, until, changed_by) VALUES (?, ?, ?, ?, ?)', newId('ph'), passwordId, encryptSecret(value), nowIso(), by);
  await run(db, 'DELETE FROM password_history WHERE password_id = ? AND id NOT IN (SELECT id FROM password_history WHERE password_id = ? ORDER BY until DESC, rowid DESC LIMIT ?)', passwordId, passwordId, KEEP);
}
export const passwordHistory = (db: DB, passwordId: string) => all<HistoryRow>(db, 'SELECT * FROM password_history WHERE password_id = ? ORDER BY until DESC, rowid DESC', passwordId);
