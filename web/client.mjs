import {createRunner, DEMO_PRESETS} from "../graph.mjs";
const el = id => document.getElementById(id);
const presetIds = Object.keys(DEMO_PRESETS);
const presets = presetIds.map(id => DEMO_PRESETS[id].tasks);
const local = createRunner();
function isDemoMode(){ return (el("mode")?.value || "demo") === "demo"; }
function syncMode(){
  const demo = isDemoMode();
  el("payload").disabled = demo;
  el("apikey").disabled = demo;
  el("apikey").placeholder = demo ? "Not needed for public demo" : "Bearer token";
  el("mode-note").textContent = demo ? "Public demo runs isolated sample presets only (no private data, no API key)." : "Private mode uses /api/run and requires an API key on protected deployments.";
  reset();
}
function reset(){el("payload").value=JSON.stringify({tasks:presets[el("preset").selectedIndex]},null,2);el("output").replaceChildren();el("status").textContent="Ready to run.";}
el("preset").onchange=reset;
if(el("mode")) el("mode").onchange=syncMode;
syncMode();
el("run").onclick=async()=>{
  el("run").disabled=true;el("output").replaceChildren();el("status").textContent="Running…";
  try{
    const payload=JSON.parse(el("payload").value);
    let data;
    if(document.body.dataset.server){
      const demo = isDemoMode();
      const endpoint = demo ? "./api/demo/run" : "./api/run";
      const body = demo ? JSON.stringify({preset: presetIds[el("preset").selectedIndex]}) : JSON.stringify(payload);
      const headers = {"Content-Type":"application/json"};
      if (!demo) {
        const key = el("apikey")?.value?.trim();
        if (key) headers.Authorization = "Bearer " + key;
      }
      const response=await fetch(endpoint,{method:"POST",headers,body});
      data=await response.json().catch(()=>({error:"Invalid server response."}));
      if(!response.ok)throw new Error(data.error || "Request failed.");
    }else data=await local(payload);
    el("status").textContent=data.results.filter(r=>r.accepted).length+" of "+data.results.length+" tasks accepted" + (data.demo ? " · public demo (isolated sample)" : "");
    for(const result of data.results){
      const row=document.createElement("article"), title=document.createElement("strong"), route=document.createElement("div"), output=document.createElement("pre");
      title.textContent="Task "+result.task+" · "+(result.accepted?"Accepted":"Needs review");
      route.textContent=data.trace.filter(step=>step.task===result.task).map(step=>step.stage).join(" → ");
      output.textContent=Array.isArray(result.result)?result.result.map(hit=>"Line "+hit.line+" · "+hit.quote).join("\n")||"No matching evidence.":String(result.result);
      row.append(title,route,output);el("output").append(row);
    }
    if(data.receipt){
      const link=document.createElement("a");
      link.href=data.receipt; link.textContent="Open saved run (JSON)"; link.style.color="inherit";
      el("output").append(link);
      el("status").textContent+=" · saved on server";
    }
  }catch(error){el("status").textContent=error instanceof Error ? error.message : String(error);}
  finally{el("run").disabled=false;}
};
