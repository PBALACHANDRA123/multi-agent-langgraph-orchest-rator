import {createRunner} from './graph.mjs';
import assert from 'node:assert/strict';
const run=createRunner(),latency=[];
async function client(n){
  for(let j=0;j<2;j++){
    const id=n*2+j,query='release'+id,text='Status update\n'+query+' Friday';
    const start=performance.now();
    const result=await run({tasks:[{kind:'evidence',query,text},{kind:'sum',values:[id,100,-2]},{kind:'words',text}]});
    latency.push(performance.now()-start);
    assert.equal(result.results[0].result[0].quote,query+' Friday');
    assert.equal(result.results[1].result,id+98);
    assert.equal(result.results[2].result,4);
    assert.ok(result.results.every(r=>r.accepted));
  }
}
await Promise.all(Array.from({length:50},(_,i)=>client(i)));
console.log(JSON.stringify({node:process.version,scope:"in process, no model, network or database",clients:50,workflows:latency.length,p95_ms:latency.sort((a,b)=>a-b)[94]}));
