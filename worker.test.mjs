import test from "node:test";
import assert from "node:assert/strict";

// Worker imports .html/.css/.client as bundled text assets; validate the source logic via direct handler logic by
// importing the module after providing minimal globals? Not possible in Node ESM loader.
// Instead validate the worker contract with a lightweight local reimplementation check against built output expectations
// and run a syntax-level smoke by bundling+importing the built worker.
import {build} from "esbuild";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import path from "node:path";

test("hosted worker build is importable and serves core routes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "relay-worker-"));
  const outfile = join(dir, "worker.mjs");
  await build({entryPoints:["hosting/worker.mjs"],bundle:true,format:"esm",platform:"browser",outfile,loader:{".html":"text",".css":"text",".client":"text"}});
  const mod = await import(pathToFileURL(outfile).href + '?t=' + Date.now());
  const worker = mod.default;

  const rows = [];
  const env = {
    DB: {
      prepare(sql){
        return {bind(...args){
          return {
            async first(){ if(sql.includes('SELECT result FROM runs WHERE receipt=?')){ const row=rows.find(r=>r.receipt===args[0]); return row?{result:row.result}:null;} return null; },
            async run(){ if(sql.includes('INSERT INTO runs')) rows.push({receipt:args[0], result:args[1]}); return {success:true}; }
          };
        }};
      },
      async batch(stmts){ for(const s of stmts) await s.run?.(); }
    },
    MODEL_NAME:"",
    MODEL_BASE_URL:""
  };

  const health = await worker.fetch(new Request("http://localhost/health"), env);
  assert.equal(health.status, 200);
  const runRes = await worker.fetch(new Request("http://localhost/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({tasks:[{kind:"sum",values:[1,2]}]})}), env);
  assert.equal(runRes.status, 200);
  const data = await runRes.json();
  assert.match(data.receipt, /^\/api\/runs\//);
  const saved = await worker.fetch(new Request("http://localhost"+data.receipt), env);
  assert.equal(saved.status, 200);
  const bad = await worker.fetch(new Request("http://localhost/api/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({tasks:[]})}), env);
  assert.equal(bad.status, 400);
  const authEnv = {...env, API_KEY:"secret", RATE_LIMIT:"1", RATE_WINDOW_MS:"60000"};
  const ok = await worker.fetch(new Request("http://localhost/api/run", {method:"POST", headers:{"Content-Type":"application/json","Authorization":"Bearer secret","cf-connecting-ip":"1.2.3.4"}, body:JSON.stringify({tasks:[{kind:"sum",values:[1]}]})}), authEnv);
  assert.equal(ok.status, 200);
  const limited = await worker.fetch(new Request("http://localhost/api/run", {method:"POST", headers:{"Content-Type":"application/json","Authorization":"Bearer secret","cf-connecting-ip":"1.2.3.4"}, body:JSON.stringify({tasks:[{kind:"sum",values:[1]}]})}), authEnv);
  assert.equal(limited.status, 429);
  const unauth = await worker.fetch(new Request("http://localhost/api/run", {method:"POST", headers:{"Content-Type":"application/json","cf-connecting-ip":"2.2.2.2"}, body:JSON.stringify({tasks:[{kind:"sum",values:[1]}]})}), {...env, API_KEY:"secret", RATE_LIMIT:"60"});
  assert.equal(unauth.status, 401);

  // Cloudflare Rate Limiting binding path
  const rlEnv = {...env, API_KEY:"secret", RATE_LIMITER:{async limit(){ return {success:false}; }}};
  const limitedByBinding = await worker.fetch(new Request("http://localhost/api/run", {method:"POST", headers:{"Content-Type":"application/json","Authorization":"Bearer secret","cf-connecting-ip":"9.9.9.9"}, body:JSON.stringify({tasks:[{kind:"sum",values:[1]}]})}), rlEnv);
  assert.equal(limitedByBinding.status, 429);

  rmSync(dir, {recursive:true, force:true});
});

function pathToFileURL(p){ return new URL(`file://${p}`); }
