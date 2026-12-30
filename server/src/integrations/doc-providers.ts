/* The documentation behind a connection. */
import type { DB } from '../db.js';
import { ninjaDocs } from './adapters/ninjaone-docs.js';
import { userToken } from './adapters/ninjaone-user.js';
import { wantsSecrets } from './doc-links.js';
import type { Provider } from './doc-sync.js';
import { contextFor, type IntegrationRow } from './runner.js';
import { ConnectError } from './types.js';

export function docsProvider(db: DB, row: IntegrationRow): Provider {
  if (row.provider !== 'ninjaone') throw new ConnectError('This provider has no documentation to sync');
  return ninjaDocs(contextFor(row), wantsSecrets(row) ? (fresh) => userToken(db, row.id, fresh) : null);
}
