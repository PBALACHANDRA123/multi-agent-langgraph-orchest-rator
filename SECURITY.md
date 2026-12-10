# Security

## Reporting
Report security issues privately to the repository maintainer. Do not open public issues for credential leaks or exploitable vulnerabilities.

## Supported runtime
- Node.js 24+ (LTS). The server uses `node:sqlite`.

## Security controls (current)
- Input validation: task count/type/size bounds; 64 KiB max request body.
- Local server bind defaults to `127.0.0.1`.
- Optional bearer auth for `POST /api/run` via `API_KEY`.
- In-memory per-IP rate limit for `POST /api/run` (`RATE_LIMIT`, `RATE_WINDOW_MS`).
- No secrets in source; model credentials are read from environment only.
- Responses use `no-store`, `nosniff`, basic CSP, and no-referrer.
- UI renders untrusted data with DOM text APIs (no `innerHTML`).

## Operational notes
- The in-memory rate limiter is per-process and resets on restart; use a shared limiter at the reverse proxy for multi-instance/public deployments.
- Do not expose the server publicly without TLS, authentication, and upstream rate limiting.
- The hosted Worker trusts platform-injected auth headers only when deployed behind that platform boundary.
- Run `npm audit --omit=dev --audit-level=high` before release.
