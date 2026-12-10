import {createRunner, ValidationError} from "../graph.mjs";
const el = id => document.getElementById(id);
const presets = [
  [{kind:"evidence",query:"deployment",text:"Build passed all checks.\nDeployment is scheduled for Friday.\nOwner is Maya."},{kind:"sum",values:[12,7,4]}],
  [{kind:"evidence",query:"budget",text:"The release is ready.\nThe owner signed off."}],
  [{kind:"sum",values:[18,24,-5]},{kind:"words",text:"Review the release notes"}]
];
const local = createRunner();
function reset(){el("payload").value=JSON.stringify({tasks:presets[el("preset").selectedIndex]},null,2);el("output").replaceChildren();el("status").textContent="Ready to run.";}
el("preset").onchange=reset;
reset();
el("run").onclick=async()=>{
  el("run").disabled=true;el("output").replaceChildren();el("status").textContent="Running…";
  try{
    const payload=JSON.parse(el("payload").value);
    let data;
    if(document.body.dataset.server){
      const key = el("apikey")?.value?.trim();
      const headers = {"Content-Type":"application/json"};
      if (key) headers.Authorization = "Bearer " + key;
      const response=await fetch("./api/run",{method:"POST",headers,body:JSON.stringify(payload)});
      data=await response.json().catch(()=>({error:"Invalid server response."}));
      if(!response.ok)throw new Error(data.error || "Request failed.");
    }else data=await local(payload);
    el("status").textContent=data.results.filter(r=>r.accepted).length+" of "+data.results.length+" tasks accepted";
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
