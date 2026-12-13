const el=id=>document.getElementById(id), key='relay-local-v1';
const state=el('state'),remember=el('remember'),feed=el('feed'),file=el('file'),input=el('question');
let history=[],worker,watchdog,epoch=0;
function line(role,text){
  const node=document.createElement('article');
  node.className=role;
  node.textContent=(role==='user'?'You':'Relay')+'\n'+text;
  feed.append(node);
  return node;
}
try{
  const saved=JSON.parse(localStorage.getItem(key));
  if(Array.isArray(saved)&&saved.length<=20&&saved.length%2===0&&saved.every((x,i)=>x.role===(i%2?'assistant':'user')&&typeof x.content==='string'&&x.content.length<5000)){
    history=saved;
    remember.checked=true;
    history.forEach(m=>line(m.role,m.content));
  }
}catch{state.textContent='Browser history unavailable.'}
function save(){
  try{
    if(remember.checked)localStorage.setItem(key,JSON.stringify(history));
    else localStorage.removeItem(key);
  }catch{state.textContent='Browser storage unavailable. Check site data settings.'}
}
remember.onchange=save;
function busy(active){
  el('stop').disabled=!active;
  for(const node of [input,file,el('send')])node.disabled=active;
  el('retry').hidden=true;
}
function stop(message){
  epoch++;
  clearTimeout(watchdog);
  worker?.terminate();worker=null;
  busy(false);state.textContent=message;
  el('retry').hidden=!input.value.trim();
}
el('clear').onclick=()=>{
  input.value='';file.value='';stop('Cleared.');history=[];feed.replaceChildren();remember.checked=false;save();
};
el('stop').onclick=()=>stop('Stopped. Partial output was discarded from history.');
el('retry').onclick=()=>document.querySelector('form').requestSubmit();
document.querySelector('form').onsubmit=async event=>{
  event.preventDefault();
  const text=input.value.trim();
  if(!text||input.disabled)return;
  const current=++epoch;
  busy(true);
  line('user',text);
  const out=line('assistant','');
  if(file.files.length){
    try{
      const f=file.files[0];
      if(f.size>32768||!f.name.toLowerCase().endsWith('.txt'))throw Error();
      const source=await f.text();
      if(epoch!==current)return;
      const words=s=>new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]);
      const terms=words(text);
      const hits=source.split(/\r?\n/).map((s,i)=>({s,i,score:[...words(s)].filter(w=>terms.has(w)).length}))
        .filter(h=>h.score).sort((a,b)=>b.score-a.score).slice(0,3);
      out.textContent+=hits.map(h=>'Line '+(h.i+1)+' · '+h.s).join('\n')||'No matching lines.';
      state.textContent='Local quotes only. No model used.';
      input.value='';busy(false);
    }catch{if(epoch===current)stop('Select a readable TXT file up to 32 KB.')}
    return;
  }
  state.textContent='Preparing local model…';
  const prompt={role:'user',content:text};
  const context=history.slice(-4);
  while(context.length&&new TextEncoder().encode(context.map(x=>x.content).join('')).length>1600)context.splice(0,2);
  let reply='';
  const fail=()=>{if(current===epoch)stop('Model unavailable. Check connectivity or device memory, then retry.')};
  try{
    worker??=new Worker('./model.mjs',{type:'module'});
    watchdog=setTimeout(fail,240000);
    worker.onerror=fail;
    worker.onmessage=({data})=>{
      if(current!==epoch)return;
      if(data.error)return fail();
      if(data.progress!=null)state.textContent='Downloading weights · '+data.progress+'%';
      if(data.chunk){state.textContent='Writing…';reply+=data.chunk;out.append(data.chunk)}
      if(data.done){
        if(!reply.trim())return fail();
        clearTimeout(watchdog);history=[...history,prompt,{role:'assistant',content:reply}].slice(-20);
        input.value='';busy(false);state.textContent='Generated locally · check the answer.';save();
      }
    };
    worker.postMessage([...context,prompt]);
  }catch{fail()}
};
