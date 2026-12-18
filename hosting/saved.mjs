// Only mount behind Sites dispatch, which supplies the authenticated identity.
const supported=new Set(['relay','fraudscape','navigation','localmind','docuextract','pcdoctor']);
export async function saved(path,request,env,json,readPayload,limited){
  if(path!=='/api/session'&&!path.startsWith('/api/saved/'))return;
  const owner=request.headers.get('oai-authenticated-user-id');
  const method=request.method;
  if(path==='/api/session'&&method==='GET')return json({signedIn:!!owner});
  if(!owner)return json({error:'Sign in to use saved results.'},401);
  const project=path.slice('/api/saved/'.length);
  if(!supported.has(project))return json({error:'Unknown project.'},404);
  if(!['GET','PUT','DELETE'].includes(method))return json({error:'Method not allowed.'},405);
  if(method!=='GET'&&(request.headers.get('origin')!==new URL(request.url).origin||
     request.headers.get('x-result-action')!=='save-or-clear'))return json({error:'Use the project console.'},403);
  if(limited(owner))return json({error:'Please wait a minute.'},429);
  try{
    const db=env.DB;
    if(method==='GET'){
      const row=await db.prepare('SELECT result,updated_at FROM saved_results WHERE owner_id=? AND project=?').bind(owner,project).first();
      return json(row?{result:JSON.parse(row.result),updatedAt:row.updated_at}:{result:null});
    }
    if(method==='DELETE'){
      await db.prepare('DELETE FROM saved_results WHERE owner_id=? AND project=?').bind(owner,project).run();
      return json({deleted:true});
    }
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return json({error:'Use JSON.'},415);
    let data;
    try{data=await readPayload(request,32768)}catch(e){return json({error:'Send up to 32 KiB of JSON.'},e.status===413?413:400)}
    if(!data||Object.keys(data).length!==1||!data.result||typeof data.result!=='object'||Array.isArray(data.result))return json({error:'Expected one result object.'},400);
    const updatedAt=new Date().toISOString();
    await db.prepare('INSERT INTO saved_results(owner_id,project,result,updated_at) VALUES (?,?,?,?) ON CONFLICT(owner_id,project) DO UPDATE SET result=excluded.result,updated_at=excluded.updated_at').bind(owner,project,JSON.stringify(data.result),updatedAt).run();
    return json({updatedAt});
  }catch{
    console.error(JSON.stringify({event:'saved_result_unavailable',project,method}));
    return json({error:'Storage unavailable. Try again later.'},503);
  }
}
