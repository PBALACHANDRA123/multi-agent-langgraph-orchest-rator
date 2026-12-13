# Relay · Multi-Agent LangGraph Orchestrator

[Run Relay in your browser](https://pbalachandra123.github.io/relay/) · [Watch four workflows](https://pbalachandra123.github.io/clips/multi-agent-langgraph-orchest-rator.mp4) · [Live Relay server](https://balu-relay-langgraph.zestyburr128.chatgpt.site/) · [Run the API](https://balu-relay-langgraph.zestyburr128.chatgpt.site/projects/relay) · [Health](https://balu-relay-langgraph.zestyburr128.chatgpt.site/health)

## Browser inference

Select **AI summary · local model** and click **Run workflow**. The first run downloads Transformers.js and quantized [FLAN-T5 Small](https://huggingface.co/Xenova/flan-t5-small). Inference runs locally using WebAssembly. No provider key is required. Use short non-sensitive English samples. The browser limits each workflow to one summary of up to 1,200 characters.

Changed summaries require human review. Only a trimmed exact copy under the length limit passes automatically. This conservative rule cannot validate facts. In a Chromium run the model retained the owner but omitted the Friday deadline. Check the original before relying on any generated result. Other workflows run without model downloads.

Rebuild with `npm ci && npm run build`, serve `dist` as static files and open `/relay/`. The hosted workflow server provides preset execution, and the browser app provides optional model inference. The original workers.dev deployment is separate and may run older code.

Routes a task queue through a compiled LangGraph `StateGraph` and returns worker outputs plus review decisions. The public page includes a **no-key demo mode** (isolated preset workflows only). Private `/api/run` remains API-key protected.

## What is verified (code-level)
- **LangGraph used:** `graph.mjs` imports `StateGraph`/`Annotation`/`START`/`END` from `@langchain/langgraph/web` and compiles a real graph (`plan` -> specialist node -> `review` -> loop/end).
- **Multi-agent scope (accurate):** planner/worker/reviewer roles are explicit graph nodes with deterministic routing/state. Not autonomous agent-to-agent chat/delegation.

## Architecture (actual)
```mermaid
flowchart LR
  U[Browser UI] -->|POST /api/demo/run<br/>no key, preset-only| D[Public demo endpoint]
  U -->|POST /api/run<br/>Bearer API key| A[Private API]
  D --> G[LangGraph StateGraph]
  A --> G
  G --> P[plan]
  P --> S[sum worker]
  P --> W[words worker]
  P --> E[evidence worker]
  P --> M[summary worker<br/>only when model configured]
  S --> R[review]
  W --> R
  E --> R
  M --> R
  R -->|more tasks| P
  R -->|done| O[JSON result + trace]
  A --> DB[(SQLite/D1 receipts)]
```

## Public demo (no private key)
- UI: select **Public demo (no key, sample presets)** and click Run workflow.
- API: `POST /api/demo/run` with `{"preset":"operations-handoff"|"evidence-missing"|"calculation-batch"}`.
- Demo is isolated: preset-only inputs, no arbitrary payload execution, no DB receipt storage, no private data, strict body/rate quotas.
- Private API remains protected: `POST /api/run` requires `Authorization: Bearer <API_KEY>` when configured/public mode.

```sh
curl -sS https://balu-relay-langgraph.zestyburr128.chatgpt.site/api/demo/presets
curl -sS -X POST https://balu-relay-langgraph.zestyburr128.chatgpt.site/api/demo/run \
  -H 'content-type: application/json' \
  -d '{"preset":"operations-handoff"}'
```

## Screenshots (captured by Playwright)
| Public demo | Demo result | Private mode (auth) |
|---|---|---|
| ![Demo home](docs/demo-home.png) | ![Demo run](docs/demo-run.png) | ![Private run](docs/private-run.png) |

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

## Worker configuration
The Worker health endpoint reported modelConfigured false. Its public preset API and the browser-only summary are separate. Private summaries require a configured provider.

## LLM integration (verified local path)
- Verified against a local OpenAI-compatible endpoint using env credentials (not printed): model listing succeeded, chat completion succeeded (`model=auto`), and this repo's server returned an accepted summary run (`/health` modelConfigured=true, `POST /api/run` summary task accepted with receipt). Summary text is sent only to the configured provider.

## Tests / checks (actual)
Run on 2026-12-10 in this environment (Node v24.24.0, Linux aarch64):
- `npm run check`: PASS
- `npm test` (unit + worker build/import test): PASS (6/6) (includes worker demo/quota/429 path and concurrent D1-limiter simulation)
- `node --test integration.test.mjs`: PASS (9/9) (includes auth, DB persistence/receipt, validation/413, demo no-key isolation, 429, and concurrent 429 enforcement)
- `npm run build`: PASS
- `npm run build:hosting`: PASS
- `npm audit --omit=dev --audit-level=high`: PASS (0 vulnerabilities)
- `npm run bench` (sample payload, 10 warmups + 100 runs): run1 `mean_ms=6.7022 p50=6.0730 p95=10.7530 min=4.0441 max=25.1354`; run2 `mean_ms=6.3977 p50=5.7365 p95=10.5579 min=3.9958 max=17.7903`
- Playwright E2E (`e2e/app.spec.mjs`, desktop + mobile): PASS (8/8) including private-mode auth flow (local test secret via Playwright webServer env).

## Docker / CI
- Dockerfile: Node 24 multi-stage, non-root, `/data` volume, healthcheck. **Not executed locally** (Docker unavailable in this environment).
- CI (`.github/workflows/ci.yml`) runs checks, unit/integration tests, builds, npm audit, benchmark, Playwright install+E2E, Docker build and container smoke test (including receipt retrieval).

## Cloudflare Worker / D1 (deployed)
- Worker source: `hosting/worker.mjs`; build: `npm run build:hosting` (PASS). D1 schema: `drizzle/0000_runs.sql`; binding config: `.openai/hosting.json`. Worker unit/build smoke: `worker.test.mjs` PASS.
- `wrangler.toml` configured for workers.dev (free-plan-compatible: Worker + D1 + rate-limit binding). `API_KEY` stored as Worker secret (not in repo). Do not commit secrets.

## Security notes / known limitations
- No secrets committed; local key-value scan found no env secret in repo files. Use env vars only.
- Rate limiting: Worker uses Cloudflare Rate Limiting binding (`RATE_LIMITER`) when available plus a D1-backed counter (`rate_limits` table, per scope/IP/window) as distributed fallback, and in-isolate fallback for local/dev. The D1 counter uses an atomic single-statement `INSERT ... ON CONFLICT ... RETURNING count` upsert (no read-then-write race). `/api/run` and `/api/demo/run` have separate quotas. Controlled live verification (spaced 2s): temporary `DEMO_RATE_LIMIT=2` deploy returned `200,200,429,429` on `POST /api/demo/run` (actual HTTP 429). Limit restored to 10.
- `PUBLIC_MODE=true` refuses `/api/run` unless `API_KEY` is configured; enable API key + TLS + upstream limits for any public exposure.
- Browser E2E required approved system libs on this host; CI uses `playwright install --with-deps`.

## License
MIT (`LICENSE`).

## Browser chat

[Open chat](https://pbalachandra123.github.io/relay/chat.html) or build with `npm ci && npm run build` and serve dist/ on localhost. The chat page is separate from the graph API. SmolLM2 135M Instruct Q4 runs in a web worker using Transformers.js. The first request downloads a large model. Responses stream for up to 96 generated tokens. Stop terminates the worker. Retry starts a new worker. The last two exchanges can be included in the next prompt.

Optional history stores up to ten exchanges in plaintext localStorage on this origin until cleared. Other scripts on this origin can access this data. Use sample text only. TXT mode quotes matching lines, never passes the file to the model and skips history. Chat cannot run tools. This public browser preview has no authenticated cloud accounts.

Run `node load.mjs` for 50 concurrent in-process clients with 100 deterministic workflows. This does not measure LLM service capacity. Playwright uses fixtures for worker tests. A separate manual Chromium smoke test using the downloaded model answered the capital-of-France prompt with Paris and restored and cleared the opted-in history.
