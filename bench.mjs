import {readFileSync} from "node:fs";
import {createRunner} from "./graph.mjs";

const payload = JSON.parse(readFileSync(new URL("./public/sample.json", import.meta.url)));
const run = createRunner();
const warmups = 10;
const runs = 100;
for (let i = 0; i < warmups; i++) await run(payload);
const samples = [];
for (let i = 0; i < runs; i++) {
  const start = performance.now();
  await run(payload);
  samples.push(performance.now() - start);
}
samples.sort((a,b) => a-b);
const sum = samples.reduce((a,b)=>a+b,0);
const result = {
  node: process.version,
  runs,
  warmups,
  mean_ms: Number((sum / runs).toFixed(4)),
  p50_ms: Number(samples[49].toFixed(4)),
  p95_ms: Number(samples[94].toFixed(4)),
  min_ms: Number(samples[0].toFixed(4)),
  max_ms: Number(samples[runs-1].toFixed(4))
};
console.log(JSON.stringify(result));
