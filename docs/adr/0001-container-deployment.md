# ADR 0001 — Container deployment topology

## Context

Kintsugi v2 is a Postgres-backed API, a durable pg-boss worker, and a static
Next.js export. The legacy v1 single-image demo (`Dockerfile`) must keep
working for the `kintsugi` CLI, the mock upstream, and existing contract tests.
Operators need a reproducible `docker compose up --build` stack on a VPS or
laptop without committed secrets or hand-built images.

## Decision

- `apps/server/Dockerfile` is a multi-stage build with one shared builder and
  runtime plus two targets, `api` and `worker`. The runtime installs only the
  `@kintsugi/server` production workspace dependencies, copies the built
  server/shared/core dist trees and `apps/server/migrations`, runs as `node`,
  and differs between targets only by `CMD`:
  - `api`: `node apps/server/dist/main.js`
  - `worker`: `node apps/server/dist/worker/main.js`
- `apps/web/Dockerfile` builds the static export and serves it from
  `node:22.23.4-slim` with `apps/web/scripts/serve-export.mjs`, copying the
  `packages/shared/src` files that script imports directly. It runs as `node`
  and exposes port 3000.
- `docker-compose.yml` defines the unprofiled core stack: `db` (Postgres 16),
  one-shot `migrate` (`depends_on db: service_healthy`), `api` and `worker`
  (`depends_on migrate: service_completed_successfully`), and `web`
  (`depends_on api: service_healthy`). Migrations are a dedicated service
  instead of running inside API/worker so replicas never race and restarts do
  not re-run schema work.
- The standalone web export host (`serve-export.mjs` via `api-proxy.mjs`)
  streams `/api` and `/hooks` requests to `KINTSUGI_API_URL`, preserving the
  inbound `Host` header and request/response bodies, and maps unreachable
  upstreams to `502 {"error":"bad_gateway"}`. Compose sets
  `KINTSUGI_API_URL=http://api:8080` on `web`; `/healthz` stays local so the
  static readiness contract and page guards are unchanged.
- All published host ports bind to `127.0.0.1`: API `${PORT:-8080}:8080`,
  web `${WEB_PORT:-3000}:3000`, Postgres `${POSTGRES_PORT:-5432}:5432`, and
  dev-profile extras. No external Docker network is required.
- Database wiring sets `POSTGRES_HOST=db`, `DATABASE_URL=""`, and the required
  `${POSTGRES_PASSWORD:?...}` interpolation so passwords containing `@`, `/`,
  or `:` are URL-encoded by `resolveDatabaseUrl` instead of interpolated into
  a connection string. No default password or secret value is embedded.
- Artifacts bind-mount `./data/artifacts` into API and worker so host-side
  backup tooling snapshots the same files the containers write.
- Optional services live behind profiles: `dev` runs legacy `mock-upstream`
  and `n8n`; `ops` runs the uptime sidecar. The root `Dockerfile` remains the
  legacy v1/runner-facing image.

## Consequences

- `docker compose up --build` starts a working stack after
  `POSTGRES_PASSWORD` is set in `.env` or the environment; `GET /healthz`
  returns `{"ok":true}` on the API and `GET /` serves the web export.
- The browser can fetch same-origin API URLs from the web origin: `GET
  http://127.0.0.1:3000/api/demo` reaches the API through the web proxy, so
  `/demo` loads the seeded demo workspace without a separate gateway or
  reverse-proxy container.
- Server and web images share Node 22.23.4 tags at or above the security
  advisory baseline and run as non-root.
- Operators must ensure the host `data/artifacts` directory is writable by
  the container `node` user (uid 1000) and run `npm run demo:seed` separately
  when they want demo data for restore-drill verification.
- The legacy v1 compose profiles (`deploy` and the `web_gateway` network) are
  retired; v2 uses its own compose stack.
