import forest from './forest.json' with {type:'json'};
import {createRunner} from '../graph.mjs';
const check=(ok,message='Invalid input. Check the example format.')=>{if(!ok)throw Error(message)};
function list(x,max=500){check(Array.isArray(x)&&x.length<=max);return x}
function num(x,min=0,max=1e9){check(Number.isSafeInteger(x)&&x>=min&&x<=max);return x}
function str(x,max=100){check(typeof x==='string'&&x.length&&x.length<=max);return x}
const sum=a=>a.reduce((x,y)=>x+y,0);
const round=x=>Math.round(x*1e6)/1e6;
function fraudscape({transactions}){
 const ledger=new Map();let last=0;
 return {transactions:list(transactions,1000).map(({account,time,cents})=>{
  str(account,64);last=num(time,last,Number.MAX_SAFE_INTEGER);num(cents,1,1e8);
  const w=ledger.get(account)??{rows:[],head:0,total:0};ledger.set(account,w);
  while(w.head<w.rows.length&&w.rows[w.head].time<=time-600)w.total-=w.rows[w.head++].cents;
  w.rows.push({time,cents});w.total+=cents;
  const signals=[];
  if(cents>=50000)signals.push('large_payment');
  if(w.rows.length-w.head>=4)signals.push('payment_burst');
  if(w.total>=100000)signals.push('high_window_spend');
  return {score:signals.length*30,signals};
 })};
}
function navigation({roads,start,goal}){
 str(start);str(goal);
 const edges=new Map(),cost=new Map([[start,0]]),prev=new Map(),queue=[[0,start]];
 for(const row of list(roads,2000)){
  check(list(row,3).length===3);
  const [a,b,t]=row;
  if(!edges.has(str(a)))edges.set(a,[]);
  edges.get(a).push([str(b),num(t,0,86400)]);
 }
 const earlier=([a,x],[b,y])=>a<b||a===b&&x<y;
 while(queue.length){
  const [seconds,node]=queue[0],tail=queue.pop();
  if(queue.length){
   let i=0;
   while(i*2+1<queue.length){
    let j=i*2+1;
    if(j+1<queue.length&&earlier(queue[j+1],queue[j]))j++;
    if(!earlier(queue[j],tail))break;
    queue[i]=queue[j];i=j;
   }
   queue[i]=tail;
  }
  if(seconds!==cost.get(node))continue;
  if(node===goal){
   const route=[node];while(route.at(-1)!==start)route.push(prev.get(route.at(-1)));
   return {seconds,route:route.reverse()};
  }
  for(const [b,t] of edges.get(node)??[]){
   const next=seconds+t;
   if(next>=(cost.get(b)??Infinity))continue;
   cost.set(b,next);prev.set(b,node);
   let i=queue.length,entry=[next,b];
   while(i&&earlier(entry,queue[(i-1)>>1])){queue[i]=queue[(i-1)>>1];i=(i-1)>>1}
   queue[i]=entry;
  }
 }
 return {seconds:null,route:[]};
}
function pcdoctor({cpu_c,gpu_c,disk_ms}){
 const x=[cpu_c,gpu_c,disk_ms].map(v=>{check(Number.isFinite(v)&&v>=0&&v<1e6);return Math.fround(v)});
 if(!forest.trees?.length)throw Object.assign(Error('PC Doctor model is not installed on this deployment.'),{status:503});
 const lengths=forest.trees.map(n=>{while(Array.isArray(n))n=x[n[0]]<=n[1]?n[2]:n[3];return n});
 const score=-(2**(-sum(lengths)/lengths.length/forest.scale))-forest.offset;
 return {synthetic_baseline:true,unusual:score<0,decision_score:Number(score.toFixed(4))};
}
function gpuflow({gpus,jobs}){
 check(list(gpus,64).length);gpus.forEach(g=>num(g,1));
 const ids=new Set();
 for(const {id,memory,duration} of list(jobs)){
  check(!ids.has(str(id)));ids.add(id);num(memory,1,1e6);num(duration,1,1e6);
 }
 function run(order){
  const free=gpus.map(()=>0);
  const timeline=order.map(({id,memory,duration})=>{
   const gpu=free.map((_,i)=>i).filter(i=>gpus[i]>=memory).sort((a,b)=>free[a]-free[b]||gpus[a]-gpus[b]||a-b)[0];
   check(gpu!==undefined,'No GPU has enough memory.');
   const start=free[gpu];free[gpu]+=duration;
   return {job:id,gpu,start,end:free[gpu]};
  });
  return {timeline,makespan:Math.max(...free),mean_wait:sum(timeline.map(r=>r.start))/Math.max(1,timeline.length)};
 }
 return {fifo:run(jobs),shortest_first:run([...jobs].sort((a,b)=>a.duration-b.duration))};
}
function localmind({question,documents}){
 const tokens=s=>s.toLowerCase().match(/[a-z0-9]+/g)??[];
 const terms=[...new Set(tokens(str(question,500)))].filter(t=>!['a','is','our','the','what'].includes(t)).sort();
 const ids=new Set();
 const docs=list(documents,100).map(({id,text})=>{
  check(!ids.has(str(id)));ids.add(id);
  const words=tokens(str(text,10000)),freq=new Map();
  for(const w of words)freq.set(w,(freq.get(w)??0)+1);
  return {id,text,freq,n:words.length,score:0};
 });
 check(docs.length);const avg=sum(docs.map(d=>d.n))/docs.length;
 if(!avg)return {evidence:[]};
 for(const t of terms){
  const n=docs.filter(d=>d.freq.has(t)).length,idf=Math.log1p((docs.length-n+.5)/(n+.5));
  for(const d of docs){const f=d.freq.get(t)??0;d.score+=idf*f*2.2/(f+1.2*(.25+.75*d.n/avg))}
 }
 return {evidence:docs.filter(d=>d.score>0).sort((a,b)=>b.score-a.score||(a.id<b.id?-1:1)).slice(0,3).map(d=>({source:d.id,passage:d.text}))};
}
function churnguard({train,holdout}){
 for(const set of [train,holdout]){
  check(list(set).length);
  for(const r of set)check(list(r,4).length===4&&r.every(v=>v===0||v===1));
 }
 const classes=[0,1].map(label=>{
  const rows=train.filter(r=>r[3]===label);check(rows.length,'Training requires both labels.');
  return {prior:rows.length/train.length,p:[0,1,2].map(i=>(1+sum(rows.map(r=>r[i])))/(rows.length+2))};
 });
 const confusion_matrix=[[0,0],[0,0]];
 const predictions=holdout.map(r=>{
  const [a,b]=classes.map(({prior,p})=>Math.log(prior)+sum(p.map((v,i)=>Math.log(r[i]?v:1-v))));
  const prob=1/(1+Math.exp(a-b)),label=Number(prob>=.5);
  confusion_matrix[r[3]][label]++;return {label,probability:round(prob)};
 });
 return {confusion_matrix,predictions};
}
function docuextract({text}){
 const fields=new Map(),items=[];
 function cents(s){check(/^[0-9]{1,9}\.[0-9]{2}$/.test(s));return Number(s.replace('.',''))}
 for(const line of str(text,50000).split(/\r?\n/)){
  if(!line.trim())continue;
  const i=line.indexOf(':');check(i>0);
  const key=line.slice(0,i).trim(),v=line.slice(i+1).trim();
  if(key==='Item'){
   const parts=v.split('|').map(x=>x.trim()),[name,q,price]=parts;
   check(parts.length===3&&name&&/^[1-9]\d{0,5}$/.test(q));items.push({name,quantity:Number(q),unit_cents:cents(price)});
  }else{
   check(['Invoice','Date','Currency','Total'].includes(key)&&!fields.has(key));fields.set(key,v);
  }
 }
 const {Invoice:invoice,Date:date,Currency:currency,Total}=Object.fromEntries(fields);
 check(items.length&&invoice&&/^[A-Z]{3}$/.test(currency)&&/^\d{4}-\d\d-\d\d$/.test(date)&&!date.startsWith('0000')&&new Date(date).toISOString().slice(0,10)===date);
 const total_cents=cents(Total);
 check(sum(items.map(i=>i.quantity*i.unit_cents))===total_cents,'Invoice total does not match line items.');
 return {invoice,date,currency,items,total_cents};
}
function knowledge({entity,edges,depth}){
 str(entity);num(depth,0,5);
 const graph=new Map(),seen=new Set([entity]),queue=[[entity,0]],evidence=[];
 for(const edge of list(edges)){
  check(list(edge,4).length===4);edge.forEach(v=>str(v));const [subject,relation,target,source]=edge;
  if(!graph.has(subject))graph.set(subject,[]);
  graph.get(subject).push({subject,relation,target,source});
 }
 for(const [node,level] of queue){
  if(level>=depth)continue;
  for(const edge of graph.get(node)??[]){
   evidence.push(edge);
   if(!seen.has(edge.target)){seen.add(edge.target);queue.push([edge.target,level+1])}
  }
 }
 return {evidence};
}
function usage({tenants,requests,input_rate,output_rate}){
 check(tenants&&typeof tenants==='object'&&!Array.isArray(tenants));
 const left=new Map(Object.entries(tenants)),seen=new Set();
 num(left.size,1,100);for(const n of left.values())num(n);
 num(input_rate);num(output_rate);
 const rows=list(requests).map(({id,tenant,input_tokens,output_tokens})=>{
  check(!seen.has(str(id))&&left.has(tenant));seen.add(id);
  const total=num(input_tokens)+num(output_tokens),accepted=total<=left.get(tenant);
  if(accepted)left.set(tenant,left.get(tenant)-total);
  const charge_microunits=accepted?input_tokens*input_rate+output_tokens*output_rate:0;
  check(Number.isSafeInteger(charge_microunits),'Charge exceeds safe integer precision.');
  return {id,accepted,charge_microunits};
 });
 return {requests:rows,remaining_tokens:Object.fromEntries(left)};
}
async function audit({events,head=null}){
 check(head===null||typeof head==='string'&&/^[a-f0-9]{64}$/.test(head));
 let digest=new Uint8Array(32),hex='0'.repeat(64);const rows=[];
 for(const {request_id,tool,outcome} of list(events)){
  check([request_id,tool,outcome].every(s=>typeof s==='string'&&/^[\w.-]{1,80}$/.test(s))&&['ok','error','denied'].includes(outcome));
  const bytes=new TextEncoder().encode(JSON.stringify({outcome,request_id,tool}));
  digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array([...digest,...bytes])));
  hex=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
  rows.push({request_id,tool,outcome,sha256:hex});
 }
 return {events:rows,head:hex,verified:head===null?null:head===hex};
}
async function sales({question},db){
 const m=/^(total sales|order count)(?: for ([a-z]{1,30}))?\??$/.exec(str(question).trim().toLowerCase());
 check(m,'Use total sales or order count, optionally for a region.');
 const total=m[1]==='total sales',parameters=m[2]?[m[2]]:[];
 const query='SELECT '+(total?'COALESCE(SUM(cents), 0)':'COUNT(*)')+' FROM sales'+(m[2]?' WHERE region = ?':'');
 const prefix="WITH sales(region,cents) AS (VALUES ('south',1500),('north',2900),('south',8170)) ";
 const stmt=db.prepare(prefix+query);
 const row=await (parameters.length?stmt.bind(...parameters):stmt).first();
 return {query,parameters,value:Object.values(row)[0],unit:total?'cents':'orders'};
}
function messages({text}){
 check(typeof text==='string');
 function contains(pattern){
  const lps=Array(pattern.length).fill(0);
  for(let i=1,j=0;i<pattern.length;i++){
   while(j&&pattern[i]!==pattern[j])j=lps[j-1];
   if(pattern[i]===pattern[j])lps[i]=++j;
  }
  let j=0;
  for(const c of text.toLowerCase()){
   while(j&&c!==pattern[j])j=lps[j-1];
   if(c===pattern[j]&&++j===pattern.length)return true;
  }
  return false;
 }
 return {keyword_match:['need help','emergency','call for help'].some(contains),alert_sent:false};
}
function dab({degrees}){
 return list(degrees).map(d=>{
  check(Number.isFinite(d)&&d>=0&&d<=90,'Phase must be between 0 and 90 degrees.');
  return {degrees:d,normalized_power:round(4*(d/180)*(1-d/180))};
 });
}
const run=createRunner();
function relay({tasks}){
 check(list(tasks,12).every(t=>['sum','words','evidence'].includes(t.kind)),'Use 1–12 sum, words or evidence tasks.');
 return run({tasks});
}
export const engines={relay,fraudscape,navigation,messages,dab,pcdoctor,localmind,gpuflow,churnguard,docuextract,audit,sales,knowledge,usage};
