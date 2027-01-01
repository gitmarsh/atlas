/* The AI library and what belongs to clients. */
import type { AiRow } from '../ai/kinds.js';
import { all, type DB } from '../db.js';
import { mapSeq } from '../lib/seq.js';
import { aiJson } from '../routes/ai.routes.js';
import type { Collections } from './registry.js';

export default async function collect(db: DB): Promise<Collections> {
  return { ai: await mapSeq((await all<AiRow>(db, 'SELECT * FROM ai_assets WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE')), (r) => aiJson(db, r)) };
}
