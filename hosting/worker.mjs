import {createRunner} from '../graph.mjs';
import html from '../web/index.html';
import css from '../web/style.css';
import js from './ui.client';
import sample from '../public/sample.json';
const assets=new Map([['/',[html,'text/html']],['/app.js',[js,'text/javascript']],['/style.css',[css,'text/css']]]);
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json=(value,status=200)=>Response.json(value,{status,headers});
async function readPayload(request){
 const reader=request.body?.getReader(),parts=[];let size=0;
 if(!reader)throw Error('Empty request');
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;
 if(size>65536){await reader.cancel();throw RangeError('Maximum payload is 64 KiB');}parts.push(value);}
 return JSON.parse(await new Blob(parts).text());
}
async function modelSummary(text,env){
 const response=await fetch(new URL('chat/completions',env.MODEL_BASE_URL.replace(/\/?$/,'/')),{
 method:'POST',signal:AbortSignal.timeout(30000),headers:{'Content-Type':'application/json',...(env.MODEL_API_KEY?{Authorization:'Bearer '+env.MODEL_API_KEY}:{})},
 body:JSON.stringify({model:env.MODEL_NAME,max_tokens:250,messages:[{role:'system',content:'Summarize the source in three sentences or fewer.'},{role:'user',content:text}]})});
 if(!response.ok)throw Error('Summary provider unavailable.');
 const answer=(await response.json()).choices?.[0]?.message?.content;
 if(typeof answer!=='string'||!answer.trim())throw Error('Empty model response.');
 return answer.trim();
}
export default {async fetch(request,env){
 const {pathname}=new URL(request.url);
 if(request.method==='GET'){
  if(assets.has(pathname)){const [body,type]=assets.get(pathname);return new Response(body,{headers:{...headers,'Content-Type':type+'; charset=utf-8'}});}
  if(pathname==='/sample.json')return json(sample);
  if(pathname==='/health')return json({ok:true,runtime:'server',modelConfigured:Boolean(env.MODEL_NAME&&env.MODEL_BASE_URL)});
  if(/^\/api\/runs\/[a-f0-9-]{36}$/.test(pathname)){
   const record=await env.DB.prepare('SELECT result FROM runs WHERE receipt=?').bind(pathname.split('/').pop()).first();
   return record?json(JSON.parse(record.result)):json({error:'Run expired or unknown.'},404);
  }
 }
 if(request.method!=='POST'||pathname!=='/api/run')return json({error:'Unknown route'},404);
 if(request.headers.get('Content-Type')?.split(';')[0]!=='application/json')return json({error:'Use application/json'},415);
 let result;
 try{const payload=await readPayload(request);
 if(payload?.tasks?.some?.(t=>t?.kind==='summary')&&!request.headers.get('oai-authenticated-user-id'))return json({error:'Model summaries require sign-in and a configured provider.'},403);
 result=await createRunner(env.MODEL_NAME&&env.MODEL_BASE_URL?t=>modelSummary(t,env):undefined)(payload);
 }catch(e){return json({error:e.message},e instanceof RangeError?413:400);}
 const receipt=crypto.randomUUID();
 try{await env.DB.batch([env.DB.prepare('INSERT INTO runs(receipt,result) VALUES (?,?)').bind(receipt,JSON.stringify(result)),
 env.DB.prepare('DELETE FROM runs WHERE id <= (SELECT MAX(id)-100 FROM runs)')]);}
 catch{return json({error:'Run storage is unavailable.'},503);}
 return json({...result,receipt:'/api/runs/'+receipt});
}};
