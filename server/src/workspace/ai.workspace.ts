/* The AI library and what belongs to clients. */
import type { AiRow } from '../ai/kinds.js';
import { all, type DB } from '../db.js';
import { aiJson } from '../routes/ai.routes.js';
import type { Collections } from './registry.js';

export default function collect(db: DB): Collections {
  return { ai: all<AiRow>(db, 'SELECT * FROM ai_assets WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE').map((r) => aiJson(db, r)) };
}
