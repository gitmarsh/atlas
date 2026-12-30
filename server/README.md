# atlas-server

REST API for the Atlas prototype. Design and slice ownership: `../docs/BACKEND.md`.

```
npm install
npm run dev          # http://localhost:4000, SQLite in ./data/atlas.db
npm test             # vitest, in-memory database
npm run typecheck
```

Environment: `PORT` (4000), `ATLAS_HOST` (0.0.0.0; use 127.0.0.1 behind a proxy on the same machine), `ATLAS_DB_PATH` (./data/atlas.db), `ATLAS_SECRET` (encryption key for
stored passwords; a fixed dev value is used when unset; required for Bitwarden sync), `ATLAS_BW_PATH` (`bw`: the Bitwarden CLI, for
password sync), `ATLAS_BW_DIR` (its state, `bitwarden/` next to the database).
`ATLAS_TRUST_PROXY` (the reverse proxy's address, so that IP access control sees the real visitor),
`ATLAS_IP_CONTROL=off` (ignore IP access control, to get back in after a mistake),
`ATLAS_PROXY` and `ATLAS_PROXY_HOSTS` (a SOCKS5 proxy for integrations, see `docs/BACKEND.md`).
