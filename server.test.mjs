import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {DatabaseSync} from "node:sqlite";
import {createServer} from "./server.mjs";
import {migrate, pendingMigrations, tableColumns} from "./migrate.mjs";

const KEY_A = "tenant-a-key-0123456789";
const KEY_B = "tenant-b-key-0123456789";

async function start(env = {}, {dbPath} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "relay-server-"));
  const path = dbPath || join(dir, "runs.sqlite3");
  const server = createServer({
    env: {HOST: "127.0.0.1", PORT: "0", RATE_LIMIT: "1000", RATE_WINDOW_MS: "60000", AUTO_MIGRATE: "1", ...env},
    dbPath: path
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    path,
    server,
    async close() {
      await server.shutdown({timeoutMs: 2000});
      rmSync(dir, {recursive: true, force: true});
    }
  };
}

const runBody = tasks => JSON.stringify({tasks: tasks || [{kind: "sum", values: [1, 2]}]});
const post = (base, headers = {}) => fetch(`${base}/api/run`, {
  method: "POST",
  headers: {"Content-Type": "application/json", ...headers},
  body: runBody()
});

test("migrations create the tenancy schema and are idempotent", () => {
  const dir = mkdtempSync(join(tmpdir(), "relay-migrate-"));
  const path = join(dir, "runs.sqlite3");
  try {
    const db = new DatabaseSync(path);
    assert.deepEqual(pendingMigrations(db).length, 3);
    const first = migrate(db);
    assert.deepEqual(first, ["0000_runs.sql", "0001_runs_owner.sql", "0002_saved_results.sql"]);
    assert.deepEqual(migrate(db), []);
    assert.deepEqual(pendingMigrations(db), []);
    assert.ok(tableColumns(db, "runs").includes("owner"));
    db.close();
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test("a database created before migration tracking is adopted, not rebuilt", () => {
  const dir = mkdtempSync(join(tmpdir(), "relay-legacy-"));
  const path = join(dir, "runs.sqlite3");
  try {
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, receipt TEXT NOT NULL UNIQUE, result TEXT NOT NULL)");
    db.prepare("INSERT INTO runs(receipt,result) VALUES (?,?)").run("legacy-receipt", "{\"results\":[]}");
    assert.deepEqual(migrate(db), ["0001_runs_owner.sql", "0002_saved_results.sql"]);
    assert.ok(tableColumns(db, "runs").includes("owner"));
    const row = db.prepare("SELECT owner FROM runs WHERE receipt=?").get("legacy-receipt");
    assert.equal(row.owner, "default");
    db.close();
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test("a stale schema refuses to start", () => {
  const dir = mkdtempSync(join(tmpdir(), "relay-stale-"));
  const path = join(dir, "runs.sqlite3");
  try {
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, receipt TEXT NOT NULL UNIQUE, result TEXT NOT NULL)");
    db.close();
    assert.throws(() => createServer({env: {APP_DB: path}, dbPath: path}), /missing migrations/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test("read path requires the key once one is configured", async () => {
  const s = await start({API_KEY: KEY_A});
  try {
    const created = await post(s.base, {Authorization: `Bearer ${KEY_A}`});
    assert.equal(created.status, 200);
    const {receipt} = await created.json();

    const anonymous = await fetch(s.base + receipt);
    assert.equal(anonymous.status, 401);

    const wrong = await fetch(s.base + receipt, {headers: {Authorization: "Bearer not-the-key-000000000000"}});
    assert.equal(wrong.status, 401);

    const owner = await fetch(s.base + receipt, {headers: {Authorization: `Bearer ${KEY_A}`}});
    assert.equal(owner.status, 200);
    assert.equal((await owner.json()).results.length, 1);

    const unknown = await fetch(`${s.base}/api/runs/00000000-0000-0000-0000-000000000000`, {headers: {Authorization: `Bearer ${KEY_A}`}});
    assert.equal(unknown.status, 404);
  } finally {
    await s.close();
  }
});

test("one tenant can never read another tenant's run", async () => {
  const s = await start({API_KEYS: JSON.stringify({[KEY_A]: "alpha", [KEY_B]: "beta"})});
  try {
    const created = await post(s.base, {Authorization: `Bearer ${KEY_A}`});
    const {receipt} = await created.json();

    const crossRead = await fetch(s.base + receipt, {headers: {Authorization: `Bearer ${KEY_B}`}});
    assert.equal(crossRead.status, 404);

    const ownRead = await fetch(s.base + receipt, {headers: {Authorization: `Bearer ${KEY_A}`}});
    assert.equal(ownRead.status, 200);
  } finally {
    await s.close();
  }
});

test("pruning is per tenant, not global", async () => {
  const s = await start({API_KEYS: JSON.stringify({[KEY_A]: "alpha", [KEY_B]: "beta"}), MAX_RUNS_PER_TENANT: "2"});
  try {
    for (let i = 0; i < 3; i += 1) {
      assert.equal((await post(s.base, {Authorization: `Bearer ${KEY_A}`})).status, 200);
    }
    for (let i = 0; i < 2; i += 1) {
      assert.equal((await post(s.base, {Authorization: `Bearer ${KEY_B}`})).status, 200);
    }
    const db = new DatabaseSync(s.path);
    const rows = db.prepare("SELECT owner, count(*) AS n FROM runs GROUP BY owner ORDER BY owner").all();
    db.close();
    assert.deepEqual(rows.map(row => [row.owner, row.n]), [["alpha", 2], ["beta", 2]]);
  } finally {
    await s.close();
  }
});

test("public mode without a key refuses execution but keeps the demo", async () => {
  const s = await start({PUBLIC_MODE: "true"});
  try {
    assert.equal((await post(s.base)).status, 503);
    const demo = await fetch(`${s.base}/api/demo/run`, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({preset: "operations-handoff"})
    });
    assert.equal(demo.status, 200);
    assert.equal((await demo.json()).demo, true);
  } finally {
    await s.close();
  }
});

test("health checks the database, carries a request id, and metrics need the key", async () => {
  const s = await start({API_KEY: KEY_A});
  try {
    const health = await fetch(s.base + "/health");
    assert.equal(health.status, 200);
    const body = await health.json();
    assert.equal(body.ok, true);
    assert.equal(body.db, true);
    assert.equal(body.authRequired, true);
    assert.equal(body.authMode, "key");
    assert.match(health.headers.get("x-request-id") || "", /^[A-Za-z0-9-]{8,}$/);

    const metricsAnonymous = await fetch(s.base + "/metrics");
    assert.equal(metricsAnonymous.status, 401);

    await post(s.base, {Authorization: `Bearer ${KEY_A}`});
    const metrics = await fetch(s.base + "/metrics", {headers: {Authorization: `Bearer ${KEY_A}`}});
    assert.equal(metrics.status, 200);
    const text = await metrics.text();
    assert.match(text, /relay_http_requests_total\{method="POST",route="POST \/api\/run",status="200"\} 1/);
    assert.match(text, /relay_runs_persisted_total\{tenant="default"\} 1/);
    assert.match(text, /relay_http_request_duration_ms_count\{route="POST \/api\/run"\} 1/);

    const inbound = await fetch(s.base + "/health", {headers: {"x-request-id": "trace-0123456789"}});
    assert.equal(inbound.headers.get("x-request-id"), "trace-0123456789");
  } finally {
    await s.close();
  }
});

test("graceful shutdown drains and closes the database", async () => {
  const s = await start({});
  const db = s.server.database;
  assert.equal((await fetch(s.base + "/health")).status, 200);
  await s.server.shutdown({timeoutMs: 2000});
  assert.throws(() => db.prepare("SELECT 1 AS ok").get(), /database is not open|closed/i);
  rmSync(join(s.path, ".."), {recursive: true, force: true});
});

test("invalid key configuration fails fast", () => {
  assert.throws(() => createServer({env: {API_KEY: "short"}}), /at least 16 characters/);
  assert.throws(() => createServer({env: {API_KEYS: "not json"}}), /API_KEYS must be JSON/);
  assert.throws(
    () => createServer({env: {API_KEYS: JSON.stringify({[KEY_A]: "same", [KEY_B]: "same"})}}),
    /mapped from more than one key/
  );
});
