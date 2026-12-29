/* Encryption at rest for password records and vault entries (slice C).
   AES-256-GCM with a 32-byte key derived from $ATLAS_SECRET (HKDF-SHA256). Stored format:
   "v1:<iv base64url>:<auth tag base64url>:<ciphertext base64url>". An empty secret stays empty (no value set). */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/** Used when $ATLAS_SECRET is unset: fine for local development, never for production. */
export const DEV_SECRET = 'atlas-dev-secret-change-me';

let cached: Buffer | null = null;

function key(): Buffer {
  if (cached) return cached;
  const secret = process.env.ATLAS_SECRET || DEV_SECRET;
  cached = Buffer.from(hkdfSync('sha256', secret, 'atlas-server', 'secrets-v1', 32));
  return cached;
}

/** Forgets the derived key; tests change ATLAS_SECRET and call this. */
export function resetSecretKey(): void {
  cached = null;
}

export function encryptSecret(plain: string): string {
  if (plain === '') return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
}

/** Decrypts a stored secret. Unknown or corrupt values come back as an empty string. */
export function decryptSecret(stored: string): string {
  if (!stored) return '';
  const parts = stored.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return '';
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(parts[1]!, 'base64url'));
    decipher.setAuthTag(Buffer.from(parts[2]!, 'base64url'));
    const dec = Buffer.concat([decipher.update(Buffer.from(parts[3]!, 'base64url')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}
