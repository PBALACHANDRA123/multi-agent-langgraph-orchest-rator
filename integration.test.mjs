import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, rmSync, readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {DatabaseSync} from "node:sqlite";

const sample = JSON.parse(readFileSync(new URL("./public/sample.json", import.meta.url)));
const expected = JSON.parse(readFileSync(new URL("./expected.json", import.meta.url)));

async function startServer(env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "relay-"));
  const db = join(dir, "runs.sqlite3");
  const prev = {...process.env};
  Object.assign(process.env, {HOST:"127.0.0.1", PORT:"0", APP_DB:db, RATE_LIMIT:"1000", RATE_WINDOW_MS:"60000", AUTO_MIGRATE:"1"}, env);
  const {createServer} = await import(`./server.mjs?test=${Date.now()}-${Math.random()}`);
  let server;
  try {
    server = createServer();
  } catch (error) {
    for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
    Object.assign(process.env, prev);
    rmSync(dir, {recursive:true, force:true});
    throw error;
  }
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  return {
    base, db,
    async close() {
      server.close();
      await once(server, "close");
      for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
      Object.assign(process.env, prev);
      rmSync(dir, {recursive:true, force:true});
    }
  };
}

test("health and static/sample routes", async () => {
  const s = await startServer();
  try {
    const health = await fetch(s.base + "/health");
    assert.equal(health.status, 200);
    const h = await health.json();
    assert.equal(h.ok, true);
    assert.equal(h.runtime, "node");
    assert.equal(h.db, true);
    assert.equal(h.modelConfigured, false);

    const sampleRes = await fetch(s.base + "/sample.json");
    assert.equal(sampleRes.status, 200);
    assert.deepEqual(await sampleRes.json(), sample);

    const presets = await fetch(s.base + "/api/demo/presets");
    assert.equal(presets.status, 200);
    const pj = await presets.json();
    assert.ok(Array.isArray(pj.presets));
    assert.ok(pj.presets.find(p=>p.id==="operations-handoff"));

    const bad = await fetch(s.base + "/nope");
    assert.equal(bad.status, 404);
  } finally { await s.close(); }
});

test("POST /api/run validates content type, json, and payload", async () => {
  const s = await startServer();
  try {
    const wrongType = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"text/plain"}, body:"{}"});
    assert.equal(wrongType.status, 415);

    const badJson = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:"{"});
    assert.equal(badJson.status, 400);

    const badPayload = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({tasks:[]})});
    assert.equal(badPayload.status, 400);
    const body = await badPayload.json();
    assert.match(body.error, /1–100 tasks/);

    const tooLarge = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:"x".repeat(70000)});
    assert.equal(tooLarge.status, 413);
  } finally { await s.close(); }
});

test("POST /api/run executes, persists receipt, and GET receipt returns result", async () => {
  const s = await startServer();
  try {
    const res = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(sample)});
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.results, expected.results);
    assert.deepEqual(data.trace, expected.trace);
    assert.match(data.receipt, /^\/api\/runs\/[a-f0-9-]{36}$/);

    const saved = await fetch(s.base + data.receipt);
    assert.equal(saved.status, 200);
    const savedBody = await saved.json();
    assert.deepEqual(savedBody.results, expected.results);

    const missing = await fetch(s.base + "/api/runs/00000000-0000-0000-0000-000000000000");
    assert.equal(missing.status, 404);

    const db = new DatabaseSync(s.db);
    const row = db.prepare("SELECT count(*) as n FROM runs").get();
    assert.equal(row.n, 1);
    db.close();
  } finally { await s.close(); }
});

test("retains only latest 100 runs", async () => {
  const s = await startServer();
  try {
    let lastReceipt;
    for (let i = 0; i < 105; i++) {
      const res = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({tasks:[{kind:"sum", values:[i]}]})});
      assert.equal(res.status, 200);
      lastReceipt = (await res.json()).receipt;
    }
    const db = new DatabaseSync(s.db);
    const row = db.prepare("SELECT count(*) as n FROM runs").get();
    assert.equal(row.n, 100);
    db.close();
    const saved = await fetch(s.base + lastReceipt);
    assert.equal(saved.status, 200);
  } finally { await s.close(); }
});

test("API key auth protects /api/run when configured", async () => {
  const s = await startServer({API_KEY:"integration-test-key-0123456789"});
  try {
    const noAuth = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(sample)});
    assert.equal(noAuth.status, 401);
    const badAuth = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json","Authorization":"Bearer wrong"}, body:JSON.stringify(sample)});
    assert.equal(badAuth.status, 401);
    const ok = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json","Authorization":"Bearer integration-test-key-0123456789"}, body:JSON.stringify(sample)});
    assert.equal(ok.status, 200);
  } finally { await s.close(); }
});

test("public demo endpoint runs isolated presets without auth and enforces quota", async () => {
  const s = await startServer({PUBLIC_MODE:"true", DEMO_RATE_LIMIT:"2", DEMO_RATE_WINDOW_MS:"60000"});
  try {
    const noAuth = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(sample)});
    assert.equal(noAuth.status, 503);

    const demo = await fetch(s.base + "/api/demo/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({preset:"operations-handoff"})});
    assert.equal(demo.status, 200);
    const d = await demo.json();
    assert.equal(d.demo, true);
    assert.equal(d.preset, "operations-handoff");
    assert.equal(d.results.length, 2);
    assert.equal(Object.prototype.hasOwnProperty.call(d,'receipt'), false);

    const badPreset = await fetch(s.base + "/api/demo/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({preset:"../../secret"})});
    assert.equal(badPreset.status, 400);

    // quota: limit 2 total for this server (demo + badPreset consumed quota)
    const limited = await fetch(s.base + "/api/demo/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({preset:"calculation-batch"})});
    assert.equal(limited.status, 429);
  } finally { await s.close(); }
});

test("public demo rejects oversized payload", async () => {
  const s = await startServer({PUBLIC_MODE:"true", DEMO_RATE_LIMIT:"10", DEMO_RATE_WINDOW_MS:"60000"});
  try {
    const oversized = await fetch(s.base + "/api/demo/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({preset:"operations-handoff", pad:"x".repeat(500)})});
    assert.equal(oversized.status, 413);
  } finally { await s.close(); }
});

test("rate limit returns 429", async () => {
  const s = await startServer({RATE_LIMIT:"2", RATE_WINDOW_MS:"60000"});
  try {
    for (let i = 0; i < 2; i++) {
      const res = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(sample)});
      assert.equal(res.status, 200);
    }
    const limited = await fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(sample)});
    assert.equal(limited.status, 429);
    const body = await limited.json();
    assert.match(body.error, /rate limit/i);
  } finally { await s.close(); }
});

test("rate limit enforces under concurrent requests", async () => {
  const s = await startServer({RATE_LIMIT:"2", RATE_WINDOW_MS:"60000"});
  try {
    const reqs = Array.from({length:8}, () => fetch(s.base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(sample)}));
    const results = await Promise.all(reqs);
    const statuses = results.map(r => r.status);
    assert.equal(statuses.filter(s => s === 200).length, 2);
    assert.equal(statuses.filter(s => s === 429).length, 6);
  } finally { await s.close(); }
});

test("public deployment mode requires API key", async () => {
  const dir = mkdtempSync(join(tmpdir(), "relay-"));
  const db = join(dir, "runs.sqlite3");
  const prev = {...process.env};
  Object.assign(process.env, {HOST:"127.0.0.1", PORT:"0", APP_DB:db, RATE_LIMIT:"1000", RATE_WINDOW_MS:"60000", PUBLIC_MODE:"true", AUTO_MIGRATE:"1"});
  delete process.env.API_KEY;
  const {createServer} = await import(`./server.mjs?test=${Date.now()}-${Math.random()}`);
  let server;
  try {
    server = createServer();
  } catch (error) {
    for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
    Object.assign(process.env, prev);
    rmSync(dir, {recursive:true, force:true});
    throw error;
  }
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(base + "/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(sample)});
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.match(body.error, /API key required/i);
  } finally {
    server.close();
    await once(server, "close");
    for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
    Object.assign(process.env, prev);
    rmSync(dir, {recursive:true, force:true});
  }
});
