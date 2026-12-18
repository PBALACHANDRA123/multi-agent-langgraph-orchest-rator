# Relay runbook

Operational guide for the Relay service. Two runtimes share one codebase:

| Runtime | Entry point | Storage | Notes |
| --- | --- | --- | --- |
| Node (Docker or bare) | `server.mjs` | SQLite (`APP_DB`) | Migrations run at container start |
| Cloudflare Worker | `hosting/worker.mjs` | D1 (`DB` binding) | Migrations via `wrangler d1 migrations apply` |

## 1. Deploy

### Node / Docker

```bash
docker build -t relay .
docker run -d --name relay -p 8000:8000 \
  -e API_KEY="$(openssl rand -hex 24)" \
  -e APP_DB=/data/runs.sqlite3 \
  -v relay-data:/data \
  relay
```

The container runs `node migrate.mjs` before `node server.mjs`, so a fresh volume is migrated on first start and an existing one is upgraded in place. Startup fails loudly if migrations cannot be applied.

Verify:

```bash
curl -fsS localhost:8000/health | jq -e '.ok==true and .db==true'
```

### Cloudflare Worker / D1

```bash
npm run build:hosting
npx wrangler d1 migrations apply relay-db --remote
npx wrangler deploy
```

`wrangler.toml` keeps `PUBLIC_MODE`, rate limits and the `RATE_LIMITER` binding. `API_KEY` / `API_KEYS` are secrets:

```bash
npx wrangler secret put API_KEY
```

## 2. Rollback

**Application.** Every deploy should be an immutable artifact. Roll back by starting the previous image (or `wrangler rollback` for the Worker). The database is not touched by a rollback because migrations are additive.

**Database.** Migrations are forward-only and additive (new column with a default, new index). There is no down-migration by design: restoring is a snapshot restore.

```bash
# SQLite
sqlite3 /data/runs.sqlite3 ".backup '/backups/runs-$(date +%F-%H%M).sqlite3'"
# restore (service stopped)
cp /backups/runs-YYYY-MM-DD-HHMM.sqlite3 /data/runs.sqlite3
```

**When to roll back:** `/health` returns 503 with `db:false` after a deploy, 5xx rate climbs above 1%, or the read path returns 401/404 for runs that were just created. Take the snapshot first if the database is still readable, then roll back the app.

## 3. Migrations

- SQL files live in `drizzle/` and are the single source of truth for both runtimes.
- The Node runner (`migrate.mjs`) records each applied file in `schema_migrations` inside a transaction.
- A database created before migration tracking is adopted: the runner detects the existing schema and records the baseline instead of failing.
- Adding a migration: add `drizzle/000N_name.sql`, then `npm run migrate`. Keep statements additive (add column with default, add index). Never rewrite an applied file.
- The server refuses to start when migrations are pending unless `AUTO_MIGRATE=1` is set explicitly.

## 4. Keys and tenants

- `API_KEY` is one key mapped to tenant `default` (override with `API_KEY_TENANT`).
- `API_KEYS` is a JSON object of `{"<key>": "<tenant>"}` for several callers. Each tenant's runs are private to that tenant, and pruning is per tenant.
- Keys must be at least 16 characters; startup fails on short keys, duplicate tenants or malformed JSON.
- Comparison is constant-time. Unauthenticated reads return 401, and a run owned by another tenant returns 404 so receipts cannot be probed.

Rotation:

1. Add the new key to `API_KEYS` next to the old one (same tenant) and restart.
2. Move callers to the new key.
3. Remove the old key and restart.

## 4b. Project console data

- `saved_results(owner_id, project, result, updated_at)` holds one row per user per project for the six projects that offer saving. It is keyed by the platform's authenticated user id, so a user only ever reads their own row.
- `runs` holds Relay receipts with an `owner` column; reads are tenant-scoped.
- `hosting/forest.json` is the PC Doctor model. An empty `trees` array means the endpoint returns 503 by design; regenerate it with `PCDoctor-AI-Diagnostics/app.py` and the export described in the README.

## 5. Health, metrics, logs

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | `200` when the process is up **and** `SELECT 1` against the database succeeds; `503` otherwise |
| `GET /metrics` | Prometheus text. Requires the key when one is configured |

Alert on:

- `/health` not 200 for 2 minutes
- `relay_http_requests_total{status=~"5.."}` rate > 1% of total for 5 minutes
- `relay_http_request_duration_ms` p95 > 500ms for 10 minutes
- `relay_auth_failures_total` spike (credential stuffing or a misconfigured caller)
- `relay_rate_limited_total` sustained (real demand above the configured limit)

Logs are single-line JSON with `ts`, `level`, `event`, `requestId`, `method`, `route`, `status`, `durationMs`. `X-Request-Id` is echoed on every response and is safe to quote to a caller. Never log request bodies or credentials.

The Worker's counters are per isolate; treat `/metrics` there as a sample, not a total.

## 6. Load test

```bash
LOAD_BASE_URL=http://127.0.0.1:8020 \
LOAD_API_KEY="$KEY" \
LOAD_REQUESTS=300 LOAD_CONCURRENCY=12 LOAD_MAX_P95_MS=500 \
  node loadtest/load.mjs
```

CI runs this against the built container. A failure exits non-zero with the measured p95 and error rate. Raise `RATE_LIMIT` on the target when the point is capacity rather than throttling.

## 7. Common incidents

| Symptom | Likely cause | Action |
| --- | --- | --- |
| `startup_failed` + "missing migrations" | image deployed without its migration step | run `node migrate.mjs`, then restart |
| `/health` 503, `db:false` | volume full, permissions, or locked DB | check disk and `/data` ownership; `PRAGMA busy_timeout` is 5s |
| Every `POST /api/run` 401 | `API_KEY` changed but callers were not updated | rotate with overlap (section 4) |
| Every `POST /api/run` 503 | `PUBLIC_MODE=true` with no key | set `API_KEY` |
| Reads 404 for a fresh receipt | receipt belongs to another tenant | confirm the caller's key maps to the expected tenant |
| 429 under normal traffic | per-tenant per-IP limit | raise `RATE_LIMIT` / `RATE_WINDOW_MS`, or add a shared limiter in front |
