# Security

## Reporting
Report security issues privately to the repository maintainer. Do not open public issues for credential leaks or exploitable vulnerabilities.

## Supported runtime
- Node.js 24+ (LTS). The server uses `node:sqlite`.

## Security controls (current)
- Input validation: task count/type/size bounds; 64 KiB max request body.
- Local server bind defaults to `127.0.0.1`.
- Bearer auth for `POST /api/run` **and** `GET /api/runs/:id` whenever a key is configured (`API_KEY`, or `API_KEYS` for several callers).
- Per-tenant ownership: a saved run is only readable by the tenant that created it; another tenant receives `404`, so receipts cannot be enumerated or probed.
- Keys are compared in constant time, must be at least 16 characters, and a tenant may not be mapped from two keys; misconfiguration fails at startup.
- In-memory per-tenant, per-IP rate limit for `POST /api/run` (`RATE_LIMIT`, `RATE_WINDOW_MS`).
- Request ids: `X-Request-Id` is echoed or minted, logged, and returned in error bodies for correlation.
- Structured JSON logs contain method, route, status, duration and request id - never request bodies or credentials.
- `GET /metrics` requires the key when one is configured.
- Schema changes go through versioned migrations (`drizzle/*.sql`, `schema_migrations`); the server refuses to start on a pending schema rather than altering tables at boot.
- Graceful shutdown drains in-flight requests before closing the database.
- No secrets in source; model credentials are read from environment only.
- Responses use `no-store`, `nosniff`, basic CSP, and no-referrer.
- UI renders untrusted data with DOM text APIs (no `innerHTML`).
- CI: Dependabot (npm, Actions, Docker), CodeQL (security-extended), Trivy image scan (fails on CRITICAL/HIGH), `npm audit`, container smoke tests including the read-path auth check, and a load test with latency and error-rate thresholds.

## Operational notes
- The in-memory rate limiter is per-process and resets on restart; use a shared limiter at the reverse proxy for multi-instance/public deployments.
- Do not expose the server publicly without TLS, authentication, and upstream rate limiting.
- The hosted Worker trusts platform-injected auth headers only when deployed behind that platform boundary.
- Run `npm audit --omit=dev --audit-level=high` before release.
