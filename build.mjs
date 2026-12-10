import {build} from "esbuild";
import {mkdir,copyFile} from "node:fs/promises";
await mkdir("dist",{recursive:true});
for(const file of ["index.html","style.css"])await copyFile("web/"+file,"dist/"+file);
await build({entryPoints:["web/client.mjs"],bundle:true,minify:true,format:"esm",platform:"browser",outfile:"dist/app.js",legalComments:"eof"});
