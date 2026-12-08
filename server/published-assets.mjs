/** Curated publication assets live separately from personal PDF/AI records. */
const MAX_BYTES=25*1024*1024;
const PREFIX='/assets/papers/';
export const ASSET_STAGING_DIRECTORIES=Object.freeze(['toluene-dehydrogenation','mesopore-fuel-cell','network-ml','alkali-propylene','dynamic-co','clam-mlip']);
const CONTENT_TYPES={pdf:'application/pdf',png:'image/png',webp:'image/webp',jpg:'image/jpeg',jpeg:'image/jpeg',svg:'image/svg+xml',json:'application/json',txt:'text/plain'};
class AssetError extends Error {constructor(status,code,message){super(message);this.status=status;this.code=code;}}
function reply(data,status=200,head=false,extra={}){const text=JSON.stringify(data);return new Response(head?null:text,{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});}
function failure(error,head=false){const safe=error instanceof AssetError?error:new AssetError(503,'ASSET_STORAGE_UNAVAILABLE','论文资源暂时无法读取，请稍后刷新。');return reply({error:{code:safe.code,message:safe.message}},safe.status,head,safe.status===405?{Allow:safe.allowed||'GET, HEAD'}:{});}
function storage(env,write=false){
 const bucket=env.BUCKET;if(!bucket||typeof bucket.get!=='function'||(write&&typeof bucket.put!=='function'))throw new AssetError(503,'ASSET_STORAGE_NOT_CONFIGURED','论文资源存储尚未配置，请稍后重试。');return bucket;
}
async function adminGuard(request,env){
 // PRIVATE_SITE_OWNER_ONLY and service bypass access never grant application administrator rights.
 const token=env.CHEMLENS_ASSET_UPLOAD_TOKEN;
 if(typeof token!=='string'||token.length<32||token.length>512||/[\u0000-\u0020\u007f]/u.test(token))throw new AssetError(403,'ASSET_ADMIN_DISABLED','论文资源发布管理未开放。');
 const supplied=request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
 if(!supplied||supplied.length>512)throw new AssetError(403,'ASSET_ADMIN_UNAUTHORIZED','论文资源发布管理需要专用管理员授权。');
 const encode=new TextEncoder(),[expected,actual]=await Promise.all([crypto.subtle.digest('SHA-256',encode.encode(token)),crypto.subtle.digest('SHA-256',encode.encode(supplied))]);
 const expectedBytes=new Uint8Array(expected),actualBytes=new Uint8Array(actual);let mismatch=0;
 for(let index=0;index<expectedBytes.length;index++)mismatch|=expectedBytes[index]^actualBytes[index];
 if(mismatch)throw new AssetError(403,'ASSET_ADMIN_UNAUTHORIZED','论文资源发布管理需要专用管理员授权。');
 return storage(env,true);
}
function validPath(path){
 if(typeof path!=='string'||path.length>2048||!path.startsWith(PREFIX)||/[\\\u0000-\u001f\u007f?#]/u.test(path))return false;
 const parts=path.split('/').slice(1);return parts.every(part=>part&&part!=='.'&&part!=='..')&&Object.hasOwn(CONTENT_TYPES,path.split('.').at(-1).toLowerCase());
}
function entryFor(manifest,path){
 if(!validPath(path)||!manifest||typeof manifest!=='object'||!Object.hasOwn(manifest,path))return null;
 const item=manifest[path],type=typeof item?.contentType==='string'?item.contentType.split(';',1)[0].trim().toLowerCase():'';
 const ext=path.split('.').at(-1).toLowerCase();
 if(!item||!/^([a-f0-9]{64})$/i.test(item.sha256)||!Number.isSafeInteger(item.size)||item.size<0||item.size>MAX_BYTES||type!==CONTENT_TYPES[ext])throw new AssetError(500,'ASSET_MANIFEST_INVALID','论文资源清单配置无效，请联系网站所有者。');
 return {path,sha256:item.sha256.toLowerCase(),size:item.size,contentType:(['json','txt'].includes(ext)?type+'; charset=utf-8':type)};
}
function manifestEntries(manifest){
 if(!manifest||typeof manifest!=='object'||Array.isArray(manifest))throw new AssetError(500,'ASSET_MANIFEST_INVALID','论文资源清单配置无效，请联系网站所有者。');
 return Object.keys(manifest).map(path=>{const entry=entryFor(manifest,path);if(!entry)throw new AssetError(500,'ASSET_MANIFEST_INVALID','论文资源清单配置无效，请联系网站所有者。');return entry;});
}
function checkOrigin(request){const origin=request.headers.get('Origin');if(origin&&origin!==new URL(request.url).origin)throw new AssetError(403,'ASSET_ORIGIN_REJECTED','资源上传请求并非来自当前网站。');}
const keyFor=sha=>'site-assets/'+sha;
const usable=(object,entry)=>!!object&&(!Number.isFinite(object.size)||object.size===entry.size);
async function readUpload(request,entry){
 const header=request.headers.get('Content-Length');
 if(header!==null){const clean=header.trim();if(!/^\d+$/.test(clean)||!Number.isSafeInteger(Number(clean)))throw new AssetError(400,'ASSET_SIZE_MISMATCH','资源上传字节数与发布清单不一致。');if(Number(clean)>MAX_BYTES)throw new AssetError(413,'ASSET_TOO_LARGE','单个论文资源不能超过25 MiB。');if(Number(clean)!==entry.size)throw new AssetError(400,'ASSET_SIZE_MISMATCH','资源上传字节数与发布清单不一致。');}
 const chunks=[];let size=0;const reader=request.body?.getReader();
 if(reader){try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES||size>entry.size){await reader.cancel();throw new AssetError(size>MAX_BYTES?413:400,size>MAX_BYTES?'ASSET_TOO_LARGE':'ASSET_SIZE_MISMATCH','资源上传字节数与发布清单不一致。');}chunks.push(value);}}finally{reader.releaseLock();}}
 if(size!==entry.size)throw new AssetError(400,'ASSET_SIZE_MISMATCH','资源上传字节数与发布清单不一致。');
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}return bytes;
}
async function checksum(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');}
async function status(bucket,manifest){
 const entries=manifestEntries(manifest),objects=new Map();
 for(let start=0;start<entries.length;start+=12)await Promise.all(entries.slice(start,start+12).map(async entry=>{if(!objects.has(entry.sha256))objects.set(entry.sha256,await (typeof bucket.head==='function'?bucket.head(keyFor(entry.sha256)):bucket.get(keyFor(entry.sha256))));}));
 const pending=[],counted=new Set();let storedBytes=0;
 for(const entry of entries){if(!usable(objects.get(entry.sha256),entry))pending.push({path:entry.path,sha256:entry.sha256,size:entry.size});else if(!counted.has(entry.sha256)){counted.add(entry.sha256);storedBytes+=entry.size;}}
 return reply({ready:pending.length===0,total:entries.length,pending,storedBytes});
}
async function writeAsset(request,bucket,manifest,{immutable=false}={}){
 const path=new URL(request.url).searchParams.get('path');
 if(!path||!validPath(path))throw new AssetError(400,'ASSET_PATH_INVALID','资源路径必须属于论文发布目录。');
 const entry=entryFor(manifest,path);if(!entry)throw new AssetError(404,'ASSET_NOT_IN_MANIFEST','该资源不在当前发布清单中。');
 const bytes=await readUpload(request,entry);if(await checksum(bytes)!==entry.sha256)throw new AssetError(422,'ASSET_HASH_MISMATCH','资源校验失败，原始文件与发布清单不一致。');
 const existing=await bucket.get(keyFor(entry.sha256));
 if(usable(existing,entry))return reply({stored:true,alreadyStored:true,path:entry.path,size:entry.size});
 if(existing&&immutable)throw new AssetError(409,'ASSET_STORED_SIZE_MISMATCH','已有资源与发布清单大小不符，临时迁移接口不会覆盖已有对象。');
 const saved=await bucket.put(keyFor(entry.sha256),bytes,{httpMetadata:{contentType:entry.contentType},...(!existing?{onlyIf:new Headers({'If-None-Match':'*'})}:{})});
 if(saved===null){const concurrent=await bucket.get(keyFor(entry.sha256));if(!usable(concurrent,entry))throw new AssetError(409,'ASSET_UPLOAD_CONFLICT','资源迁移存在冲突，请重新检查发布状态。');}
 return reply({stored:true,alreadyStored:saved===null,path:entry.path,size:entry.size},saved===null?200:201);
}
export async function handlePublishedAssetAdmin(request,env={},manifest={}){
 const url=new URL(request.url);if(!['/api/library-assets/status','/api/library-assets/file'].includes(url.pathname))return null;
 try{
  const bucket=await adminGuard(request,env);
  if(url.pathname.endsWith('/status')){if(request.method!=='GET'){const error=new AssetError(405,'ASSET_METHOD_NOT_ALLOWED','该资源状态接口仅支持GET。');error.allowed='GET';throw error;}return await status(bucket,manifest);}
  if(request.method!=='PUT'){const error=new AssetError(405,'ASSET_METHOD_NOT_ALLOWED','该资源上传接口仅支持PUT。');error.allowed='PUT';throw error;}
  checkOrigin(request);return await writeAsset(request,bucket,manifest);
 }catch(error){return failure(error,request.method==='HEAD');}
}
function stagingManifest(manifest){
 if(!manifest||typeof manifest!=='object'||Array.isArray(manifest))throw new AssetError(500,'ASSET_MANIFEST_INVALID','论文资源清单配置无效，请联系网站所有者。');
 const selected=Object.create(null);
 for(const path of Object.keys(manifest))if(/^\/assets\/papers\/(?:toluene-dehydrogenation|mesopore-fuel-cell|network-ml|alkali-propylene|dynamic-co|clam-mlip)\/(?:(?:paper|supplement)\.pdf|figure-\d+\.webp)$/.test(path)){entryFor(manifest,path);selected[path]=manifest[path];}
 return selected;
}
function stagingTransport(request){
 const url=new URL(request.url),origin=request.headers.get('Origin'),site=request.headers.get('Sec-Fetch-Site');
 if(url.protocol!=='https:'||origin!==null&&origin!==url.origin||site!==null&&site!=='same-origin')throw new AssetError(403,'ASSET_STAGING_ORIGIN_REJECTED','资源迁移仅允许 HTTPS 同源请求。');
 // Same-origin browser GETs normally omit Origin. Fetch Metadata identifies the
 // browser transport used by the existing private-Site asset synchronization.
 if(origin===null&&!(request.method==='GET'&&site==='same-origin'))throw new AssetError(403,'ASSET_STAGING_ORIGIN_REJECTED','资源迁移需要明确的 HTTPS 同源来源。');
}
export async function handlePublishedAssetStaging(request,env={},manifest={},profile={}){
 const url=new URL(request.url);
 if(profile.ownerOnly!==true||profile.assetStaging!==true||!['/api/library-assets/status','/api/library-assets/file'].includes(url.pathname))return null;
 try{
  // Deployment precondition: Sites get_site has confirmed an owner-private
  // audience. Dispatch validates native service access and consumes its token;
  // identity-less shared updates may rely on that boundary only in this build.
  // These flags come from the compiled artifact, never an HTTP header or env.
  stagingTransport(request);
  const selected=stagingManifest(manifest),bucket=storage(env,true);
  if(url.pathname.endsWith('/status')){
   if(request.method!=='GET'){const error=new AssetError(405,'ASSET_METHOD_NOT_ALLOWED','该资源状态接口仅支持GET。');error.allowed='GET';throw error;}
   const data=await(await status(bucket,selected)).json(),directories={};
   for(const directory of ASSET_STAGING_DIRECTORIES){const prefix=PREFIX+directory+'/',total=Object.keys(selected).filter(path=>path.startsWith(prefix)).length,pending=data.pending.filter(entry=>entry.path.startsWith(prefix)).length;directories[directory]={ready:total>0&&pending===0,total,pending};}
   return reply({...data,ready:data.ready&&Object.values(directories).filter(row=>row.total>0).every(row=>row.ready),directories});
  }
  if(request.method!=='PUT'){const error=new AssetError(405,'ASSET_METHOD_NOT_ALLOWED','该资源上传接口仅支持PUT。');error.allowed='PUT';throw error;}
  return await writeAsset(request,bucket,selected,{immutable:true});
 }catch(error){return failure(error,request.method==='HEAD');}
}
export async function servePublishedAsset(request,env={},manifest={}){
 const url=new URL(request.url);let path;try{path=decodeURIComponent(url.pathname);}catch{return null;}
 if(!validPath(path)||!manifest||typeof manifest!=='object'||!Object.hasOwn(manifest,path))return null;
 try{
  // This manifest is an explicit publication allowlist; personal records never enter it.
  const entry=entryFor(manifest,path),bucket=storage(env);
  if(!['GET','HEAD'].includes(request.method))throw new AssetError(405,'ASSET_METHOD_NOT_ALLOWED','论文资源仅支持GET与HEAD。');
  const object=await bucket.get(keyFor(entry.sha256));if(!usable(object,entry))throw new AssetError(503,'ASSET_PENDING','论文资源正在发布，请稍后刷新');
  const headers={'Content-Type':entry.contentType,'Content-Length':String(entry.size),'X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=3600','Accept-Ranges':'none'};
  if(entry.contentType==='application/pdf')headers['Content-Disposition']="inline; filename*=UTF-8''"+encodeURIComponent(path.split('/').at(-1));
  return new Response(request.method==='HEAD'?null:object.body,{headers});
 }catch(error){return failure(error,request.method==='HEAD');}
}
