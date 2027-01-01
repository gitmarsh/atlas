/* What happens to a record when it goes to another client, by hand or because a connection was mapped anew. */
import { one, run, type DB } from '../db.js';
import { loosen, paramsOf } from '../lib/sources.js';
import { RECORD_TABLES, type RecordType } from '../records.js';

/** Cuts what ties a record to its old client, and everything that shares it: the new client's records are shared on purpose or not at all. */
export async function leaveClient(db: DB, type: RecordType, id: string): Promise<void> {
  await run(db, 'DELETE FROM portal_records WHERE record_type = ? AND record_id = ?', type, id);
  if (type === 'asset') {
    await run(db, 'UPDATE passwords SET asset_id = NULL WHERE asset_id = ?', id);
    await run(db, 'UPDATE ip_addresses SET asset_id = NULL WHERE asset_id = ?', id);
    await run(db, 'DELETE FROM rack_units WHERE asset_id = ?', id);
    // Fields that link to an asset hold its id: those pointing here, and those pointing from here to what stays behind.
    await run(db, "UPDATE asset_fields SET value = '' WHERE value = ?", id);
    await run(db, "UPDATE asset_fields SET value = '' WHERE asset_id = ? AND value IN (SELECT id FROM assets)", id);
  }
  if (type === 'password') {
    await run(db, 'UPDATE passwords SET asset_id = NULL WHERE id = ?', id);
    await run(db, 'DELETE FROM password_shares WHERE password_id = ?', id);
    await run(db, 'DELETE FROM password_fields WHERE password_id = ?', id);
  }
  if (type === 'script' || type === 'ai') {
    const table = RECORD_TABLES[type];
    await run(db, `UPDATE ${table} SET params = ? WHERE id = ?`, JSON.stringify(await loosen(db, paramsOf((await one<{ params: string }>(db, `SELECT params FROM ${table} WHERE id = ?`, id))!.params))), id);
  }
  if (type === 'article') await run(db, 'UPDATE articles SET "public" = 0, share_token = NULL WHERE id = ?', id);
}

/** Whether an asset holds the value of a secret field, which only people with access to the client's passwords may see. */
export const holdsSecrets = async (db: DB, assetId: string): Promise<boolean> => await one(db, "SELECT 1 AS x FROM asset_fields WHERE asset_id = ? AND value ILIKE 'v1:%' LIMIT 1", assetId) !== null;
