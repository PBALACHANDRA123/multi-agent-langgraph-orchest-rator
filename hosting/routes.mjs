import {saved} from './saved.mjs';
import {engines} from './services.mjs';
import catalog from './catalog.json' with {type:'json'};
import page from './console.html';
import css from './console.css';
import script from './console.client';
const files=new Map([['/console.css',[css,'text/css']],['/console.js',[script,'text/javascript']]]);
const buckets=new Map();
export async function dispatch(path,request,env,json,headers,readPayload,rateLimit){
 if(buckets.size>5000)buckets.clear();
 const personal=await saved(path,request,env,json,readPayload,owner=>rateLimit('saved:'+owner,60,60000,buckets));
 if(personal)return personal;
 const get=request.method==='GET';
 if(get&&files.has(path)){
  const [asset,type]=files.get(path);
  return new Response(asset,{headers:{...headers,'Content-Type':type+'; charset=utf-8'}});
 }
 if(get&&path==='/api/projects')return json(catalog);
 const match=/^\/(api\/)?projects(?:\/([a-z]+))?(?:\/(run|health))?\/?$/.exec(path);
 if(!match)return;
 const [,api,id,action]=match;
 if(id&&!Object.hasOwn(engines,id))return json({error:'Unknown project.'},404);
 if(get&&!api&&!action)return new Response(page,{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
 if(!api||!id)return json({error:'Unknown route.'},404);
 if(get&&!action)return json(catalog[id]);
 if(get&&action==='health')return json({id,ok:true});
 if(request.method!=='POST'||action!=='run')return json({error:'Method not allowed.'},405);
 if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return json({error:'Use application/json.'},415);
 if(buckets.size>5000)buckets.clear();
 if(rateLimit(request.headers.get('cf-connecting-ip')||'local',120,60000,buckets))return json({error:'Try again in a minute.'},429);
 try{
  const body=await readPayload(request);
  if(!body||Array.isArray(body)||typeof body!=='object')return json({error:'Send a JSON object.'},400);
  return json(await engines[id](body,env.DB));
 }catch(e){
  if(e.status===413)return json({error:'Maximum body size is 64 KiB.'},413);
  if(Number.isInteger(e.status)&&e.status>=500)return json({error:e.message||'Unavailable.'},e.status);
  if(id==='sales'&&e.message?.includes('D1'))return json({error:'Database unavailable.'},503);
  return json({error:'Invalid request. Check the sample fields, values and limits.'},400);
 }
}
