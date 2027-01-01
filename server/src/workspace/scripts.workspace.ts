/* Scripts of the library and of every client, without their text: a library is easily several MB, and this goes along with every page. */
import { all, type DB } from '../db.js';
import { mapSeq } from '../lib/seq.js';
import { scriptJson, type ScriptRow } from '../routes/scripts.routes.js';
import type { Collections } from './registry.js';

export default async function collect(db: DB): Promise<Collections> {
  return { scripts: await mapSeq((await all<ScriptRow>(db, 'SELECT * FROM scripts WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE')), async (r) => ({ ...await scriptJson(db, r), body: undefined })) };
}
