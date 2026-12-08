import {seed as devSeed} from '../data.js';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir,readdir,stat,rename} from 'node:fs/promises';
import {resolve,extname,sep,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {handleCatalog} from '../server/catalog.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const dataRoot=resolve(root,process.env.CHEMLENS_DEV_DATA_DIR||'.local-data');
const contentEtag=bytes=>createHash('sha256').update(bytes).digest('hex');
const pendingWrites=new Map();
async function writeLocked(key,run){
 const previous=pendingWrites.get(key)||Promise.resolve();
 const current=previous.catch(()=>{}).then(run);
 pendingWrites.set(key,current);
 try{return await current;}finally{if(pendingWrites.get(key)===current)pendingWrites.delete(key);}
}
function localPath(key){const out=resolve(dataRoot,key);if(!out.startsWith(dataRoot+sep))throw new Error('Invalid local storage key');return out;}
const BUCKET={
 async get(key){try{const bytes=await readFile(localPath(key));const etag=contentEtag(bytes);return {key,etag,httpEtag:'\"'+etag+'\"',body:new Response(bytes).body,size:bytes.length,httpMetadata:{contentType:key.endsWith('.pdf')?'application/pdf':'application/json'},arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),text:async()=>bytes.toString('utf8'),json:async()=>JSON.parse(bytes.toString('utf8')),writeHttpMetadata(headers){headers.set('Content-Type',this.httpMetadata.contentType)}};}catch(e){if(e.code==='ENOENT')return null;throw e;}},
 async put(key,value,options={}){
  const file=localPath(key),bytes=typeof value==='string'?Buffer.from(value):Buffer.from(await new Response(value).arrayBuffer());
  const condition=options.onlyIf;
  return writeLocked(key,async()=>{
   const match=condition instanceof Headers?condition.get('If-Match'):condition?.etagMatches;
   const noneMatch=condition instanceof Headers?condition.get('If-None-Match'):condition?.etagDoesNotMatch;
   if(match||noneMatch){
    const current=await BUCKET.get(key);
    if(match&&(!current||!(match==='*'||match===current.etag||match===current.httpEtag)))return null;
    if(noneMatch&&current&&(noneMatch==='*'||noneMatch===current.etag||noneMatch===current.httpEtag))return null;
   }
   await mkdir(dirname(file),{recursive:true});
   const pending=file+'.'+randomUUID()+'.tmp';
   await writeFile(pending,bytes);
   await rename(pending,file);
   const etag=contentEtag(bytes);
   return {key,etag,httpEtag:'"'+etag+'"'};
  });
 },
 async delete(key){const {unlink}=await import('node:fs/promises');try{await unlink(localPath(key))}catch(e){if(e.code!=='ENOENT')throw e;}},
 async list({prefix='',cursor,limit=1000}={}){const objects=[];async function scan(dir){let entries;try{entries=await readdir(dir,{withFileTypes:true})}catch(e){if(e.code==='ENOENT')return;throw e;}for(const entry of entries){const full=resolve(dir,entry.name);if(entry.isDirectory())await scan(full);else{const key=full.slice(dataRoot.length+1).replaceAll('\\','/');if(key.startsWith(prefix))objects.push({key,size:(await stat(full)).size,etag:contentEtag(await readFile(full))})}}}await scan(dataRoot);objects.sort((a,b)=>a.key.localeCompare(b.key));const start=Number(cursor)||0;return {objects:objects.slice(start,start+limit),truncated:start+limit<objects.length,cursor:String(start+limit)};}
};
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.pdf':'application/pdf','.png':'image/png','.webp':'image/webp','.json':'application/json','.bcmap':'application/octet-stream','.ttf':'font/ttf','.wasm':'application/wasm'};
let builtWorker=null,builtBucket=BUCKET;
if(process.env.CHEMLENS_DEV_BUILT==='1'){
 builtWorker=(await import('../dist/server/index.js')).default;
 const manifest=JSON.parse(await readFile(resolve(root,'dist/asset-upload-manifest.json'),'utf8')),byKey=new Map(manifest.assets.map(e=>['site-assets/'+e.sha256,e]));
 builtBucket={...BUCKET,async get(key){const e=byKey.get(key);if(!e)return BUCKET.get(key);const bytes=await readFile(resolve(root,e.sourceFile));return {size:bytes.length,body:new Response(bytes).body,etag:e.sha256,httpEtag:'"'+e.sha256+'"',text:async()=>bytes.toString('utf8'),json:async()=>JSON.parse(bytes.toString('utf8'))};},async head(key){const e=byKey.get(key);if(e)return {size:e.size,etag:e.sha256};const value=await BUCKET.get(key);return value?{size:value.size,etag:value.etag}:null;}};
}
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://'+req.headers.host);
  if(builtWorker||url.pathname.startsWith('/api/')){
   const {handleApi}=await import('../server/api.mjs');
   const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(v!==undefined)headers.set(k,Array.isArray(v)?v.join(','):v);
   headers.delete('oai-authenticated-user-id');
   headers.delete('oai-authenticated-user-email');
   if (process.env.CHEMLENS_DEV_GUEST !== '1') {
    const member=process.env.CHEMLENS_DEV_MEMBER === '1';
    headers.set('oai-authenticated-user-id',member?'local-development-member':'local-development-owner');
    headers.set('oai-authenticated-user-email',member?'member@localhost.invalid':'owner@localhost.invalid');
   }
   let body;if(!['GET','HEAD'].includes(req.method)){const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>40*1024*1024){res.writeHead(413);res.end('Upload too large');return;}chunks.push(chunk)}body=Buffer.concat(chunks);}
   const request=new Request(url,{method:req.method,headers,body});
   const env={...process.env,LIBRARY_IDENTITIES:devSeed.papers,PUBLIC_FIGURES:Object.fromEntries(devSeed.figures.filter(f=>!f.demo).map(f=>[f.id,f.paperId])),BUCKET:builtBucket,CHEMLENS_OWNER_EMAIL:'owner@localhost.invalid'};
   const context={waitUntil(p){p.catch(console.error)}};const response=builtWorker?await builtWorker.fetch(request,env,context):(await handleCatalog(request,env))||(await handleApi(request,env,context));
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
  }
  const name=decodeURIComponent(url.pathname);
  if(name.split('/').some(p=>p.startsWith('.')||p==='node_modules'||p==='server'||p==='worker'||p==='scripts'||p==='tests')){res.writeHead(404);res.end('Not found');return;}
  const target=resolve(root,'.'+(name.endsWith('/')?name+'index.html':name));
  if(!target.startsWith(resolve(root)+sep)){res.writeHead(403);res.end('Forbidden');return;}
  if(!(await stat(target)).isFile())throw new Error('Not a file');
  res.writeHead(200,{'Content-Type':mime[extname(target)]||'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});res.end(await readFile(target));
 }catch(e){res.writeHead(404);res.end('Not found');}
});
const port=Number(process.env.PORT||4173);server.listen(port,'127.0.0.1',()=>console.log(`研图 ChemLens: http://localhost:${port}`));
