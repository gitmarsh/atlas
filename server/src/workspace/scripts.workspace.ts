/* Scripts of the library and of every client, without their text: a library is easily several MB, and this goes along with every page. */
import { all, type DB } from '../db.js';
import { scriptJson, type ScriptRow } from '../routes/scripts.routes.js';
import type { Collections } from './registry.js';

export default function collect(db: DB): Collections {
  return { scripts: all<ScriptRow>(db, 'SELECT * FROM scripts WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE').map((r) => ({ ...scriptJson(db, r), body: undefined })) };
}
