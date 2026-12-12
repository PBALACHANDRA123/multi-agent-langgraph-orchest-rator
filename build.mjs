import {build} from "esbuild";
import {mkdir,copyFile} from "node:fs/promises";
await mkdir("dist",{recursive:true});
for(const file of ["index.html","style.css"])await copyFile("web/"+file,"dist/"+file);
await build({entryPoints:["web/client.mjs"],bundle:true,minify:true,format:"esm",platform:"browser",outfile:"dist/app.js",legalComments:"eof"});
await mkdir("dist/relay",{recursive:true});
await copyFile("web/browser.html","dist/relay/index.html");
await copyFile("web/style.css","dist/relay/style.css");
await build({entryPoints:["web/browser.mjs"],bundle:true,minify:true,format:"esm",platform:"browser",outfile:"dist/relay/app.js",legalComments:"eof"});
