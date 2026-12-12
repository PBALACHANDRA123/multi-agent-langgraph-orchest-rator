import {createRunner, DEMO_PRESETS} from "../graph.mjs";
const el = id => document.getElementById(id);
const presetIds = Object.keys(DEMO_PRESETS);
const presets = presetIds.map(id => DEMO_PRESETS[id].tasks);
presets.push([{kind:"summary",text:"The build passed all checks. Deployment is scheduled for Friday. Maya will monitor the rollout."}]);
let loading;
async function summarize(text){
  if(text.length>1200)throw Error("Use up to 1,200 characters for a local summary.");
  el("status").textContent="Preparing the local model. The first download can take several minutes…";
  try {
    loading ??= import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2")
      .then(({pipeline})=>pipeline("text2text-generation","Xenova/flan-t5-small",{device:"wasm",dtype:"q8"}));
    const generate=await loading;
    el("status").textContent="Generating locally…";
    const [result]=await generate("Summarize this update in one sentence: "+text,{max_new_tokens:50,do_sample:false});
    if(!result.generated_text?.trim())throw Error("Empty model response");
    return result.generated_text.trim();
  } catch {
    loading=undefined;
    throw Error("The model could not run. Check your connection and available memory, or choose a non-AI workflow.");
  }
}
const local=createRunner(summarize);
function reset(){
  const index=el("preset").selectedIndex;
  el("notice").hidden=index!==3;
  el("payload").value=JSON.stringify({tasks:presets[index]},null,2);
  el("output").replaceChildren();
  el("status").textContent="Ready to run.";
}
el("preset").onchange=reset;
reset();
el("run").onclick=async()=>{
  el("preset").disabled=el("payload").disabled=el("run").disabled=true;el("output").replaceChildren();el("status").textContent="Running…";
  try{
    const payload=JSON.parse(el("payload").value);
    const count=payload.tasks?.filter?.(t=>t.kind==="summary").length;
    if(count>1) throw Error("Run one local summary at a time.");
    if(count && el("preset").selectedIndex!==3)throw Error("Select AI summary to enable the model download.");
    const data=await local(payload);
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
  finally{el("preset").disabled=el("payload").disabled=el("run").disabled=false;}
};
