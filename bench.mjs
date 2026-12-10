import {readFileSync} from "node:fs";
import {createRunner} from "./graph.mjs";
const payload=JSON.parse(readFileSync("public/sample.json"));
const run=createRunner();
for(let i=0;i<10;i++)await run(payload);
const samples=[];
for(let i=0;i<100;i++){
  const start=performance.now();
  await run(payload);
  samples.push(performance.now()-start);
}
samples.sort((a,b)=>a-b);
console.log(JSON.stringify({node:process.version,runs:100,warmups:10,p50_ms:samples[49],p95_ms:samples[94]}));
