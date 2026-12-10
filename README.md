# Relay · Multi-Agent LangGraph Orchestrator

[Run on the public LangGraph server](https://balu-relay-langgraph.zestyburr128.chatgpt.site/) · [Open the browser-only workflow console](https://pbalachandra123.github.io/relay/)

Edit a queue, route each task through a compiled LangGraph StateGraph, and inspect the worker output and review decision. The browser-only console executes in the browser. It sends no task data to a model. The Node server uses the same graph and can enable a model-backed summary worker.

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
| evidence | Query and newline-delimited source | Checks returned quotations against numbered nonempty source lines. Zero matches require review. Ranking uses distinct shared terms. |
| summary | Text, configured server only | Checks output presence and length. Factual accuracy needs human review. |

## Run

Use Node 24. From this directory run:

```sh
npm ci
npm test
npm run build
npm start
```

Open http://127.0.0.1:8000. POST JSON to /api/run using the checked-in fixture:

```sh
curl -sS -H 'Content-Type: application/json' --data-binary @public/sample.json http://127.0.0.1:8000/api/run
node bench.mjs
```

The API retains the latest 100 completed runs in SQLite. APP_DB selects the database file. Requests are capped at 64 KiB and 100 tasks. Keep the API on loopback or authenticate upstream before sharing it. The static demo keeps results only in the current page.

For an OpenAI-compatible local model, set MODEL_BASE_URL (default http://127.0.0.1:11434/v1), MODEL_NAME and optionally MODEL_API_KEY before starting the server. Submit {"tasks":[{"kind":"summary","text":"The build passed. The release is queued for Friday."}]}. This sends the supplied text to the configured provider. Credentials stay on the server.

## Deployment

```sh
docker build -t relay .
docker run --rm -p 127.0.0.1:8000:8000 -v relay-data:/data relay
```

The public GitHub Pages deployment serves the contents of dist/ under relay/ in the portfolio repository. Rebuild with npm ci and npm run build, then copy the three generated files into that directory to publish an update. CI tests the graph, builds the browser bundle and smoke-tests the container. The benchmark measures the sample graph in process, excluding HTTP, SQLite and model latency.

## Public API

The hosted Worker runs the same LangGraph graph server-side. POST JSON to `/api/run`. Its response includes a receipt URL that retrieves the saved result from D1 (SQLite). Anyone with that receipt can view the result until it ages out of the most recent 100 runs. Use sample data for demos. Check `/health` for model configuration. Hosted summary calls require sign-in and a configured model provider.

Build the hosted entry point with `npm ci && node hosting/build.mjs`. The D1 schema is in `drizzle/`.
