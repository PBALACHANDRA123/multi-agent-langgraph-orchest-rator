# Relay · Multi-Agent LangGraph Orchestrator

[Run on the public LangGraph server](https://balu-relay-langgraph.zestyburr128.chatgpt.site/) · [Open the browser-only workflow console](https://pbalachandra123.github.io/relay/)

Routes a task queue through a compiled LangGraph `StateGraph` and returns worker outputs plus review decisions. Browser-only mode runs locally in the page (no model). The Node server and hosted Worker run the same graph server-side; summary tasks can use an OpenAI-compatible model when configured.

```mermaid
flowchart TD
  Start --> Planner
  Planner --> Arithmetic
  Planner --> Words
  Planner --> Evidence
  Planner --> Summary
  Arithmetic --> Reviewer
  Words --> Reviewer
  Evidence --> Reviewer
  Summary --> Reviewer
  Reviewer -->|next task| Planner
  Reviewer -->|queue complete| End
```

| Worker | Input | Review |
|---|---|---|
| sum | Bounded integer array | Recomputes using integer arithmetic |
| words | Text | Checks whitespace-delimited token count |
| evidence | Query + newline-delimited source | Checks returned quotations against numbered nonempty source lines; zero matches require review |
| summary | Text (model-enabled runtime) | Checks output presence/length; factual accuracy still needs human review |

## Requirements
- Node.js **24+** (Node server uses `node:sqlite`). Verified locally with Node v24.24.0 on Linux ARM64.
- npm.

## Setup / Run (Node server)

```sh
npm ci
npm run check
npm test
node --test integration.test.mjs
npm run build
npm start
```

Open http://127.0.0.1:8000.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | `{ok,runtime,modelConfigured,db,authRequired,publicMode}` |
| GET | `/sample.json` | Sample payload |
| POST | `/api/run` | JSON `{tasks:[...]}` -> `{results,trace,receipt}` |
| GET | `/api/runs/:uuid` | Saved run JSON (404 if unknown/expired) |

Status codes: `400` invalid input/JSON, `401` unauthorized (`API_KEY` set), `405` wrong method, `413` body > 64 KiB, `415` wrong content type, `429` rate limited, `500` internal, `502` model provider failure.

Limits: 1–100 tasks, 64 KiB body, sum up to 1000 integers (`-1000000..1000000`), text <= 10000 chars, evidence query <= 240 chars.

## Configuration
See `.env.example`. Key vars:
- `HOST` / `PORT` / `APP_DB` (SQLite path; retains latest 100 runs)
- `API_KEY` (bearer auth for `POST /api/run`; required when `PUBLIC_MODE=true`)
- `RATE_LIMIT` / `RATE_WINDOW_MS` (per-process in-memory limiter)
- `MODEL_BASE_URL`, `MODEL_NAME`, `MODEL_API_KEY` or `FREELLMAPI_API_KEY` (OpenAI-compatible summary endpoint). Credentials must stay in env; never commit them.

## Live deployment (verified)
- Live demo (Cloudflare Workers + D1, workers.dev, HTTPS): https://relay-langgraph-orchestrator.pbalachandrap001.workers.dev
- Verified live: `/health` returned `ok:true`, `runtime:worker`, `modelConfigured:false`, `authRequired:true`, `publicMode:true`; unauthenticated `/api/run` returned 401; authenticated sample run returned accepted results + receipt; receipt retrieval matched stored result; browser smoke (Playwright) passed against live URL.
- LLM summaries are disabled on the public Worker (no legitimate remotely accessible free provider configured/verified for this runtime). Local OpenAI-compatible summary path was verified in development with env credentials (not printed).

## LLM integration (verified local path)
- Verified against a local OpenAI-compatible endpoint using env credentials (not printed): model listing succeeded, chat completion succeeded (`model=auto`), and this repo's server returned an accepted summary run (`/health` modelConfigured=true, `POST /api/run` summary task accepted with receipt). Summary text is sent only to the configured provider.

## Tests / checks (actual)
Run on 2026-12-10 in this environment (Node v24.24.0):
- `npm run check`: PASS
- `npm test` (unit + worker build/import test): PASS (6/6 total across `test.mjs`, `worker.test.mjs`)
- `node --test integration.test.mjs`: PASS (7/7) (includes explicit 429 rate-limit rejection + `PUBLIC_MODE` auth-required check)
- `npm run build`: PASS
- `npm run build:hosting`: PASS
- `npm audit --omit=dev --audit-level=high`: PASS (0 vulnerabilities)
- `npm run bench` (2 runs): `mean_ms=6.3258 p50=5.9866 p95=9.6233 min=3.6336 max=21.8455`; `mean_ms=6.0561 p50=5.2181 p95=10.9503 min=3.074 max=17.5234`
- Playwright E2E (`e2e/app.spec.mjs`, desktop + mobile): PASS (6/6) after installing approved browser libs.

## Docker / CI
- Dockerfile: Node 24 multi-stage, non-root, `/data` volume, healthcheck. **Not executed locally** (Docker unavailable in this environment).
- CI (`.github/workflows/ci.yml`) runs checks, unit/integration tests, builds, npm audit, benchmark, Playwright install+E2E, Docker build and container smoke test (including receipt retrieval).

## Cloudflare Worker / D1 (deployed)
- Worker source: `hosting/worker.mjs`; build: `npm run build:hosting` (PASS). D1 schema: `drizzle/0000_runs.sql`; binding config: `.openai/hosting.json`. Worker unit/build smoke: `worker.test.mjs` PASS.
- `wrangler.toml` configured for workers.dev (free-plan-compatible: Worker + D1 + rate-limit binding). `API_KEY` stored as Worker secret (not in repo). Do not commit secrets.
- Deployed and smoke-verified: https://relay-langgraph-orchestrator.pbalachandrap001.workers.dev (health/auth/run/receipt/browser).

## Security notes / known limitations
- No secrets committed; local key-value scan found no env secret in repo files. Use env vars only.
- Recruiter-friendly demo access: the live deployment requires an API key (by design, to avoid public abuse/cost). Do not expose the key in client code/URLs/logs. Safe options: share the key privately with trusted reviewers, or deploy a separate no-secret public demo with strict edge rate limiting/WAF, no LLM, and low quotas (not enabled here to avoid abuse/cost risk).
- Rate limiting: Cloudflare Worker is configured with a free Workers Rate Limiting binding (`RATE_LIMITER`, 30/60s) for distributed per-location limiting when available, with in-isolate fallback for local/dev. Binding config was validated by `wrangler deploy --dry-run` and deployed. A controlled live probe (4 requests, 2s apart, temp limit=2) returned `200,200,200,200` (no 429 observed) and a faster probe triggered Cloudflare edge 1010 bot protection; distributed 429 enforcement is **not proven** from this environment. Treat as best-effort; use Cloudflare/WAF rules or external state for strong enforcement.
- `PUBLIC_MODE=true` refuses `/api/run` unless `API_KEY` is configured; enable API key + TLS + upstream limits for any public exposure.
- Summary worker sends supplied text to configured model provider; factual correctness is not guaranteed. Public deployment keeps LLM summaries disabled (no verified remotely accessible free provider). Legitimate free remote LLM options investigated (not configured): Cloudflare Workers AI has a free allocation but requires Workers AI binding + account enablement and may incur charges beyond free limits; OpenRouter has free-tier models but requires account/API key/terms acceptance. Neither was enabled to avoid secrets/charges.
- Browser E2E required approved system libs on this host; CI uses `playwright install --with-deps`.
- Real Docker runtime not executed locally in this session (CI configured). Cloudflare Worker deployed/verified on workers.dev (see Live deployment).

## License
MIT (`LICENSE`).
