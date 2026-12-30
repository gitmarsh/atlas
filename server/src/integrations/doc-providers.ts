/* The documentation behind a connection. */
import { ninjaDocs } from './adapters/ninjaone-docs.js';
import type { Provider } from './doc-sync.js';
import { contextFor, type IntegrationRow } from './runner.js';
import { ConnectError } from './types.js';

export function docsProvider(row: IntegrationRow): Provider {
  if (row.provider !== 'ninjaone') throw new ConnectError('This provider has no documentation to sync');
  return ninjaDocs(contextFor(row));
}
