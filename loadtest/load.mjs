// HTTP load test with pass/fail thresholds, meant to run against a real server
// (the container in CI, or a deployed instance) rather than in-process.
//
//   LOAD_BASE_URL=http://127.0.0.1:8000 LOAD_API_KEY=... node loadtest/load.mjs
//
// Exit code 0 means every threshold held; 1 means the run failed.

import {readFileSync} from "node:fs";

const BASE = (process.env.LOAD_BASE_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const API_KEY = process.env.LOAD_API_KEY || process.env.API_KEY || "";
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY || 10);
const REQUESTS = Number(process.env.LOAD_REQUESTS || 200);
const MAX_P95_MS = Number(process.env.LOAD_MAX_P95_MS || 400);
const MAX_ERROR_RATE = Number(process.env.LOAD_MAX_ERROR_RATE || 0);
const TIMEOUT_MS = Number(process.env.LOAD_TIMEOUT_MS || 10000);

const sample = JSON.parse(readFileSync(new URL("../public/sample.json", import.meta.url), "utf8"));
const body = JSON.stringify(sample);
const auth = API_KEY ? {Authorization: `Bearer ${API_KEY}`} : {};

const latencies = [];
const statuses = new Map();
const failures = [];

function record(status, milliseconds) {
  latencies.push(milliseconds);
  statuses.set(status, (statuses.get(status) || 0) + 1);
}

async function once(index) {
  const started = performance.now();
  const kind = index % 10;
  try {
    let response;
    if (kind < 7) {
      response = await fetch(`${BASE}/api/run`, {
        method: "POST",
        headers: {"Content-Type": "application/json", ...auth},
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
    } else if (kind < 9) {
      response = await fetch(`${BASE}/health`, {signal: AbortSignal.timeout(TIMEOUT_MS)});
    } else {
      response = await fetch(`${BASE}/api/demo/presets`, {signal: AbortSignal.timeout(TIMEOUT_MS)});
    }
    const expected = kind < 7 ? 200 : 200;
    await response.arrayBuffer();
    record(response.status, performance.now() - started);
    if (response.status !== expected) failures.push({kind, status: response.status});
  } catch (error) {
    record(0, performance.now() - started);
    failures.push({kind, error: error.message});
  }
}

const queue = Array.from({length: REQUESTS}, (_, index) => index);
const startedAll = performance.now();
await Promise.all(
  Array.from({length: Math.min(CONCURRENCY, REQUESTS)}, async () => {
    for (;;) {
      const index = queue.pop();
      if (index === undefined) return;
      await once(index);
    }
  })
);
const wallMs = performance.now() - startedAll;

latencies.sort((a, b) => a - b);
const percentile = p => latencies[Math.min(latencies.length - 1, Math.ceil((p / 100) * latencies.length) - 1)];
const errorRate = failures.length / REQUESTS;

const report = {
  base: BASE,
  requests: REQUESTS,
  concurrency: CONCURRENCY,
  wall_ms: Number(wallMs.toFixed(1)),
  throughput_rps: Number((REQUESTS / (wallMs / 1000)).toFixed(1)),
  p50_ms: Number(percentile(50).toFixed(1)),
  p95_ms: Number(percentile(95).toFixed(1)),
  p99_ms: Number(percentile(99).toFixed(1)),
  max_ms: Number(latencies[latencies.length - 1].toFixed(1)),
  error_rate: Number(errorRate.toFixed(4)),
  statuses: Object.fromEntries([...statuses.entries()].sort()),
  failures: failures.slice(0, 5),
  thresholds: {max_p95_ms: MAX_P95_MS, max_error_rate: MAX_ERROR_RATE}
};

console.log(JSON.stringify(report, null, 2));

const problems = [];
if (report.p95_ms > MAX_P95_MS) problems.push(`p95 ${report.p95_ms}ms exceeds ${MAX_P95_MS}ms`);
if (errorRate > MAX_ERROR_RATE) problems.push(`error rate ${errorRate} exceeds ${MAX_ERROR_RATE}`);
if (problems.length) {
  console.error(`LOAD TEST FAILED: ${problems.join("; ")}`);
  process.exit(1);
}
console.error("LOAD TEST PASSED");
