import test from "node:test";
import assert from "node:assert/strict";
import {build} from "esbuild";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import path from "node:path";
import catalog from "./hosting/catalog.json" with {type: "json"};

const KEY = "hosting-test-key-0123456789";
const ORIGIN = "https://relay.example";

function fakeDb() {
  const runs = [];
  const saved = new Map();
  const limits = new Map();
  const prepare = sql => {
    const make = args => ({
      async first() {
        if (sql.includes("SELECT 1 AS ok")) return {ok: 1};
        if (sql.includes("SELECT result, owner FROM runs WHERE receipt=?")) {
          const row = runs.find(r => r.receipt === args[0]);
          return row ? {result: row.result, owner: row.owner} : null;
        }
        if (sql.includes("SELECT result,updated_at FROM saved_results")) {
          const row = saved.get(args[0] + "|" + args[1]);
          return row ? {result: row.result, updated_at: row.updated_at} : null;
        }
        if (sql.includes("INSERT INTO rate_limits") && sql.includes("RETURNING count")) {
          const k = args[0] + ":" + args[1];
          const prev = limits.get(k);
          const count = prev && Number(prev.window_start) === Number(args[2]) ? Number(prev.count) + 1 : 1;
          limits.set(k, {window_start: Number(args[2]), count});
          return {count};
        }
        return null;
      },
      async all() {
        if (sql.includes("pragma_table_info('runs')")) return {results: [{name: "id"}, {name: "receipt"}, {name: "result"}, {name: "owner"}]};
        return {results: []};
      },
      async run() {
        if (sql.includes("INSERT INTO runs")) runs.push({receipt: args[0], result: args[1], owner: args[2] || "default"});
        if (sql.includes("DELETE FROM runs WHERE owner")) {
          const owned = runs.filter(r => r.owner === args[0]);
          while (owned.length > Number(args[1])) { const drop = owned.shift(); runs.splice(runs.indexOf(drop), 1); }
        }
        if (sql.includes("INSERT INTO saved_results")) saved.set(args[0] + "|" + args[1], {result: args[2], updated_at: args[3]});
        if (sql.includes("DELETE FROM saved_results")) saved.delete(args[0] + "|" + args[1]);
        return {success: true};
      }
    });
    return {bind: (...args) => make(args), ...make([])};
  };
  return {prepare, async batch(statements) { for (const s of statements) await s.run?.(); }, runs, saved};
}

async function loadWorker() {
  const dir = mkdtempSync(join(tmpdir(), "relay-hosting-"));
  const outfile = join(dir, "worker.mjs");
  await build({entryPoints: ["hosting/worker.mjs"], bundle: true, format: "esm", platform: "browser", outfile, loader: {".html": "text", ".css": "text", ".client": "text"}});
  const mod = await import(new URL(`file://${outfile}`).href + "?t=" + Date.now());
  return {worker: mod.default, cleanup: () => rmSync(dir, {recursive: true, force: true})};
}

test("project consoles, catalog and saved results stay public-safe and per-user", async () => {
  const {worker, cleanup} = await loadWorker();
  const env = {DB: fakeDb()};
  try {
    const list = await worker.fetch(new Request(`${ORIGIN}/api/projects`), env);
    assert.equal(list.status, 200);
    const body = await list.json();
    assert.equal(Object.keys(body).length, 14);
    assert.equal(body.fraudscape.repo, "FraudScape-Risk-Engine");

    const page = await worker.fetch(new Request(`${ORIGIN}/projects`), env);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type"), /text\/html/);
    assert.match(await page.text(), /Engineering APIs/);

    for (const asset of ["/console.js", "/console.css"]) {
      const response = await worker.fetch(new Request(ORIGIN + asset), env);
      assert.equal(response.status, 200, asset);
    }

    const run = await worker.fetch(new Request(`${ORIGIN}/api/projects/fraudscape/run`, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(catalog.fraudscape.sample)
    }), env);
    assert.equal(run.status, 200);
    const result = await run.json();
    assert.equal(result.transactions.length, catalog.fraudscape.sample.transactions.length);
    assert.ok(Array.isArray(result.transactions[0].signals));

    const unknown = await worker.fetch(new Request(`${ORIGIN}/api/projects/nope/run`, {
      method: "POST", headers: {"Content-Type": "application/json"}, body: "{}"
    }), env);
    assert.equal(unknown.status, 404);

    const pcdoctor = await worker.fetch(new Request(`${ORIGIN}/api/projects/pcdoctor/run`, {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(catalog.pcdoctor.sample)
    }), env);
    assert.equal(pcdoctor.status, 200);
    const score = await pcdoctor.json();
    assert.equal(score.synthetic_baseline, true);
    assert.equal(typeof score.decision_score, "number");

    const session = await worker.fetch(new Request(`${ORIGIN}/api/session`), env);
    assert.deepEqual(await session.json(), {signedIn: false});

    const anonymous = await worker.fetch(new Request(`${ORIGIN}/api/saved/relay`), env);
    assert.equal(anonymous.status, 401);

    const headers = {"oai-authenticated-user-id": "user-1", origin: ORIGIN, "x-result-action": "save-or-clear", "Content-Type": "application/json"};
    const put = await worker.fetch(new Request(`${ORIGIN}/api/saved/relay`, {method: "PUT", headers, body: JSON.stringify({result: {results: [], trace: []}})}), env);
    assert.equal(put.status, 200);
    const read = await worker.fetch(new Request(`${ORIGIN}/api/saved/relay`, {headers}), env);
    assert.deepEqual((await read.json()).result, {results: [], trace: []});
    const other = await worker.fetch(new Request(`${ORIGIN}/api/saved/relay`, {headers: {...headers, "oai-authenticated-user-id": "user-2"}}), env);
    assert.equal((await other.json()).result, null);
    const drop = await worker.fetch(new Request(`${ORIGIN}/api/saved/relay`, {method: "DELETE", headers}), env);
    assert.deepEqual(await drop.json(), {deleted: true});

    const session2 = await worker.fetch(new Request(`${ORIGIN}/api/session`, {headers}), env);
    assert.deepEqual(await session2.json(), {signedIn: true});
  } finally {
    cleanup();
  }
});

test("hosted read path requires the key and stays inside the tenant", async () => {
  const {worker, cleanup} = await loadWorker();
  const db = fakeDb();
  const env = {DB: db, API_KEY: KEY, API_KEYS: JSON.stringify({[KEY]: "alpha", "other-tenant-key-0123456789": "beta"})};
  try {
    const created = await worker.fetch(new Request(`${ORIGIN}/api/run`, {
      method: "POST",
      headers: {"Content-Type": "application/json", Authorization: `Bearer ${KEY}`},
      body: JSON.stringify({tasks: [{kind: "sum", values: [1, 2]}]})
    }), env);
    assert.equal(created.status, 200);
    const {receipt} = await created.json();
    assert.match(receipt, /^\/api\/runs\//);

    const anonymous = await worker.fetch(new Request(ORIGIN + receipt), env);
    assert.equal(anonymous.status, 401);

    const foreign = await worker.fetch(new Request(ORIGIN + receipt, {headers: {Authorization: "Bearer other-tenant-key-0123456789"}}), env);
    assert.equal(foreign.status, 404);

    const owner = await worker.fetch(new Request(ORIGIN + receipt, {headers: {Authorization: `Bearer ${KEY}`}}), env);
    assert.equal(owner.status, 200);
    assert.equal((await owner.json()).results.length, 1);

    const health = await worker.fetch(new Request(`${ORIGIN}/health`), env);
    assert.equal(health.status, 200);
    const h = await health.json();
    assert.equal(h.db, true);
    assert.equal(h.authRequired, true);
    assert.equal(h.projectCount, 14);

    const metrics = await worker.fetch(new Request(`${ORIGIN}/metrics`, {headers: {Authorization: `Bearer ${KEY}`}}), env);
    assert.equal(metrics.status, 200);
    assert.match(await metrics.text(), /relay_http_requests_total/);
  } finally {
    cleanup();
  }
});
