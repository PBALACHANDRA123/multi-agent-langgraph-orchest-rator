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
  const rateRows = new Map();
  function stmtFor(sql,args=[]){
    return {
      async first(){
        if(sql.includes('SELECT 1 AS ok')) return {ok:1};
        if(sql.includes('SELECT result, owner FROM runs WHERE receipt=?')){
          const row=rows.find(r=>r.receipt===args[0]);
          return row?{result:row.result, owner:row.owner||'default'}:null;
        }
        if(sql.includes('INSERT INTO rate_limits') && sql.includes('RETURNING count')){
          const [scope, ip, windowStart] = args;
          const k = scope+':'+ip;
          const prev = rateRows.get(k);
          const count = (prev && Number(prev.window_start) === Number(windowStart)) ? Number(prev.count) + 1 : 1;
          rateRows.set(k, {window_start:Number(windowStart), count});
          return {count};
        }
        return null;
      },
      async all(){
        if(sql.includes("pragma_table_info('runs')")) return {results:[{name:'id'},{name:'receipt'},{name:'result'},{name:'owner'},{name:'created_at'}]};
        return {results:[]};
      },
      async run(){
        if(sql.includes('CREATE TABLE IF NOT EXISTS runs')) return {success:true};
        if(sql.includes('CREATE INDEX IF NOT EXISTS runs_owner_id')) return {success:true};
        if(sql.includes('CREATE TABLE IF NOT EXISTS rate_limits')) return {success:true};
        if(sql.includes('INSERT INTO runs')) rows.push({receipt:args[0], result:args[1], owner:args[2]||'default'});
        if(sql.includes('DELETE FROM runs WHERE owner')) {
          const owner=args[0], keep=Number(args[1]);
          const owned=rows.filter(r=>r.owner===owner);
          while(owned.length>keep) { const drop=owned.shift(); rows.splice(rows.indexOf(drop),1); }
        }
        if(sql.includes('INSERT INTO rate_limits') && !sql.includes('RETURNING')){
          rateRows.set(args[0]+':'+args[1], {window_start:args[2], count:args[3]});
        }
        return {success:true};
      }
    };
  }
  const env = {
    DB: {
      prepare(sql){ return { bind(...args){ return stmtFor(sql,args); }, ...stmtFor(sql,[]) }; },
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

  // Public demo path (no auth)
  const demo = await worker.fetch(new Request("http://localhost/api/demo/run", {method:"POST", headers:{"Content-Type":"application/json","cf-connecting-ip":"7.7.7.7"}, body:JSON.stringify({preset:"operations-handoff"})}), {...env, PUBLIC_MODE:"true", DEMO_RATE_LIMIT:"2", DEMO_RATE_WINDOW_MS:"60000"});
  assert.equal(demo.status, 200);
  const demoBody = await demo.json();
  assert.equal(demoBody.demo, true);
  assert.equal(demoBody.results.length, 2);
  assert.equal('receipt' in demoBody, false);
  const badDemo = await worker.fetch(new Request("http://localhost/api/demo/run", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({preset:"nope"})}), env);
  assert.equal(badDemo.status, 400);
  const demo2 = await worker.fetch(new Request("http://localhost/api/demo/run", {method:"POST", headers:{"Content-Type":"application/json","cf-connecting-ip":"7.7.7.7"}, body:JSON.stringify({preset:"calculation-batch"})}), {...env, PUBLIC_MODE:"true", DEMO_RATE_LIMIT:"2", DEMO_RATE_WINDOW_MS:"60000"});
  assert.equal(demo2.status, 200);
  const demoLimited = await worker.fetch(new Request("http://localhost/api/demo/run", {method:"POST", headers:{"Content-Type":"application/json","cf-connecting-ip":"7.7.7.7"}, body:JSON.stringify({preset:"calculation-batch"})}), {...env, PUBLIC_MODE:"true", DEMO_RATE_LIMIT:"2", DEMO_RATE_WINDOW_MS:"60000"});
  assert.equal(demoLimited.status, 429);
  const authEnv = {...env, API_KEY:"test-api-key-0123456789", RATE_LIMIT:"1", RATE_WINDOW_MS:"60000"};
  const ok = await worker.fetch(new Request("http://localhost/api/run", {method:"POST", headers:{"Content-Type":"application/json","Authorization":"Bearer test-api-key-0123456789","cf-connecting-ip":"1.2.3.4"}, body:JSON.stringify({tasks:[{kind:"sum",values:[1]}]})}), authEnv);
  assert.equal(ok.status, 200);
  const limited = await worker.fetch(new Request("http://localhost/api/run", {method:"POST", headers:{"Content-Type":"application/json","Authorization":"Bearer test-api-key-0123456789","cf-connecting-ip":"1.2.3.4"}, body:JSON.stringify({tasks:[{kind:"sum",values:[1]}]})}), authEnv);
  assert.equal(limited.status, 429);
  const unauth = await worker.fetch(new Request("http://localhost/api/run", {method:"POST", headers:{"Content-Type":"application/json","cf-connecting-ip":"2.2.2.2"}, body:JSON.stringify({tasks:[{kind:"sum",values:[1]}]})}), {...env, API_KEY:"test-api-key-0123456789", RATE_LIMIT:"60"});
  assert.equal(unauth.status, 401);

  // Cloudflare Rate Limiting binding path
  const rlEnv = {...env, API_KEY:"test-api-key-0123456789", RATE_LIMITER:{async limit(){ return {success:false}; }}};
  const limitedByBinding = await worker.fetch(new Request("http://localhost/api/run", {method:"POST", headers:{"Content-Type":"application/json","Authorization":"Bearer test-api-key-0123456789","cf-connecting-ip":"9.9.9.9"}, body:JSON.stringify({tasks:[{kind:"sum",values:[1]}]})}), rlEnv);
  assert.equal(limitedByBinding.status, 429);

  // Concurrency: D1 atomic limiter should allow exactly N under parallel load.
  const concRows=[]; const concRate=new Map();
  function concStmt(sql,args=[]){ return { async first(){ if(sql.includes('INSERT INTO rate_limits') && sql.includes('RETURNING count')){ const [scope,ip,windowStart]=args; const k=scope+':'+ip; const prev=concRate.get(k); const count=(prev && Number(prev.window_start)===Number(windowStart))?Number(prev.count)+1:1; concRate.set(k,{window_start:Number(windowStart),count}); return {count}; } if(sql.includes('SELECT result FROM runs WHERE receipt=?')){ const row=concRows.find(r=>r.receipt===args[0]); return row?{result:row.result}:null; } return null; }, async run(){ if(sql.includes('CREATE TABLE IF NOT EXISTS rate_limits')) return {success:true}; if(sql.includes('INSERT INTO runs')) concRows.push({receipt:args[0],result:args[1]}); return {success:true}; } }; }
  const concEnv={ DB:{ prepare(sql){ return { bind(...args){ return concStmt(sql,args); }, ...concStmt(sql,[]) }; }, async batch(stmts){ for(const s of stmts) await s.run?.(); } }, PUBLIC_MODE:"true", DEMO_RATE_LIMIT:"2", DEMO_RATE_WINDOW_MS:"60000" };
  const reqs = Array.from({length:8}, ()=>worker.fetch(new Request("http://localhost/api/demo/run", {method:"POST", headers:{"Content-Type":"application/json","cf-connecting-ip":"3.3.3.3"}, body:JSON.stringify({preset:"operations-handoff"})}), concEnv));
  const statuses = (await Promise.all(reqs)).map(r=>r.status);
  assert.equal(statuses.filter(s=>s===200).length, 2);
  assert.equal(statuses.filter(s=>s===429).length, 6);

  rmSync(dir, {recursive:true, force:true});
});

function pathToFileURL(p){ return new URL(`file://${p}`); }

import {runInNewContext} from 'node:vm';
test('hosted public UI posts preset only and never forwards the private key',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'relay-client-'));
  try {
    const outfile=join(dir,'ui.mjs');
    await build({entryPoints:['hosting/worker.mjs'],bundle:true,format:'esm',platform:'browser',outfile,loader:{'.html':'text','.css':'text','.client':'text'}});
    const worker=(await import(pathToFileURL(outfile).href)).default;
    const js=await (await worker.fetch(new Request('https://example.org/app.js'),{})).text();
    const nodes={};
    const getElementById=id=>nodes[id]??={selectedIndex:0,replaceChildren(){},append(){}};
    getElementById('mode').value='demo';
    getElementById('apikey').value='private-example';
    let request;
    runInNewContext(js,{document:{getElementById},fetch:async(url,init)=>{
      request={url,...init};
      return Response.json({results:[],demo:true});
    }});
    for(const [i,preset] of ['operations-handoff','evidence-missing','calculation-batch'].entries()){
      nodes.preset.selectedIndex=i;
      nodes.preset.onchange();
      await nodes.run.onclick();
      assert.equal(request.url,'./api/demo/run');
      assert.deepEqual(JSON.parse(request.body),{preset});
      assert.equal(request.headers.Authorization,undefined);
    }
    nodes.mode.value='private';
    nodes.mode.onchange();
    await nodes.run.onclick();
    assert.equal(request.url,'./api/run');
    assert.equal(request.headers.Authorization,'Bearer private-example');
  } finally {rmSync(dir,{recursive:true,force:true});}
});
