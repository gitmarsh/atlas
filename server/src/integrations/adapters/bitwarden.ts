/* Bitwarden and Vaultwarden. Logins become password records directly (../password-sync.ts); they never pass
   through integration_objects, which is stored in clear. */
import type { Adapter } from '../types.js';
import { syncPasswords, testVault } from '../password-sync.js';

const bitwarden: Adapter = {
  test: testVault,
  pull: async () => [],
  sync: syncPasswords,
};
export default bitwarden;
