-- Passkeys (WebAuthn): only public keys, so nothing here lets anybody sign in.
CREATE TABLE passkeys (
  id text PRIMARY KEY,  -- the credential ID, base64url
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  public_key bytea NOT NULL,  -- COSE
  counter bigint NOT NULL DEFAULT 0,  -- signatures so far; stays 0 for most passkeys
  transports text NOT NULL DEFAULT '[]',  -- JSON array: how the browser reaches it
  synced integer NOT NULL DEFAULT 0,  -- 1 = kept in a password manager or cloud account
  created_at text NOT NULL,
  last_used_at text
);
CREATE INDEX passkeys_user ON passkeys(user_id);
