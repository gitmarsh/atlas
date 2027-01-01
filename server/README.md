# atlas-server

REST API for the Atlas prototype. Design and slice ownership: `../docs/BACKEND.md`.

```
docker run -d --name atlas-postgres -p 127.0.0.1:5432:5432 -e POSTGRES_USER=atlas -e POSTGRES_PASSWORD=atlas \
  -e POSTGRES_INITDB_ARGS='--locale-provider=builtin --builtin-locale=C.UTF-8 --encoding=UTF8' postgres:18-alpine
npm install
npm run dev          # http://localhost:4000, with sample data
npm test             # vitest; makes a database per test in the Postgres at ATLAS_TEST_DATABASE_URL (a superuser)
npm run typecheck
npm run restore -- <backup>             # into an empty database, see docs/BACKEND.md
npm run copy-from-sqlite -- <atlas.db>  # from an Atlas that still had one SQLite file
```

Environment: `PORT` (4000), `ATLAS_HOST` (127.0.0.1), `ATLAS_DATABASE_URL` (`postgres://user:password@host:5432/atlas`; `npm run dev` uses the
container above), `ATLAS_DATA_DIR` (./data: uploaded files, state of the Bitwarden CLI), `ATLAS_SECRET` (encryption key for stored passwords; a fixed
dev value is used with `ATLAS_DEMO=1`), `ATLAS_BW_PATH` (`bw`: the Bitwarden CLI, for password sync), `ATLAS_BW_DIR` (its state),
`ATLAS_TRUST_PROXY` (the reverse proxy's address, so that IP access control sees the real visitor),
`ATLAS_IP_CONTROL=off` (ignore IP access control, to get back in after a mistake),
`ATLAS_PROXY` and `ATLAS_PROXY_HOSTS` (a SOCKS5 proxy for integrations, see `docs/BACKEND.md`).
