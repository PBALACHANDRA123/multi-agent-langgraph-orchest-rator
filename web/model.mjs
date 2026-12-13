let model;
self.onmessage=async ({data})=>{
  try {
    const {pipeline,TextStreamer,env}=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2');
    env.allowLocalModels=false;
    model ??= await pipeline('text-generation','onnx-community/SmolLM2-135M-Instruct-ONNX',{
      device:'wasm',dtype:'q4',revision:'b8a5c0f183b78c55955a5364f610c36668b5e681',
      progress_callback:e=>{if(e.status==='progress' && e.file.endsWith('.onnx') && Number.isFinite(e.progress))postMessage({progress:Math.round(e.progress)})}
    });
    const streamer=new TextStreamer(model.tokenizer,{skip_prompt:true,skip_special_tokens:true,callback_function:chunk=>postMessage({chunk})});
    await model(data,{max_new_tokens:96,do_sample:false,return_full_text:false,streamer});
    postMessage({done:true});
  } catch (err) {
    console.warn('Model unavailable',err.name);
    postMessage({error:true});
  }
};
