import {build} from 'esbuild';
import {relative,join} from 'node:path';
export async function clientBundle(root,{loadJS}={}){
 const result=await build({entryPoints:[join(root,'app.js')],outdir:root,bundle:true,splitting:true,write:false,format:'esm',platform:'browser',target:'es2022',minify:true,entryNames:'app-[hash]',chunkNames:'chunk-[hash]',external:['./vendor/*','./assets/*'],metafile:true,plugins:loadJS?[{name:'public-client-source',setup(b){b.onLoad({filter:/\.[cm]?js$/},async args=>{const value=await loadJS(relative(root,args.path).replaceAll('\\','/'),args.path);return value===null?undefined:{contents:value.toString(),loader:'js'};});}}]:[]});
 const files=result.outputFiles.map(f=>({path:relative(root,f.path).replaceAll('\\','/'),contents:f.contents})),entry=Object.entries(result.metafile.outputs).find(([,v])=>v.entryPoint?.endsWith('app.js'))?.[0];
 if(!entry)throw Error('Missing client entry');return {files,entry:files.find(f=>entry.replaceAll('\\','/').endsWith(f.path)).path};
}
