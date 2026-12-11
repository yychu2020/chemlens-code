export const BACKUP_FORMAT='chemlens-folder-backup',BACKUP_VERSION=2;
import {LOCAL_PDF_UPLOAD_BYTES} from './pdf-upload-limits.js';
const maxBackupEntryBytes=path=>path.endsWith('.pdf')?LOCAL_PDF_UPLOAD_BYTES:40*1024*1024;
export const BACKUP_BATCH_COUNT=50,BACKUP_BATCH_BYTES=4*1024*1024,BACKUP_BUNDLE_COUNT=1000;
export function planBackupBatches(entries){
 const batches=[];let batch=[],bytes=0;
 for(const item of entries){if(!item.key.endsWith('.json')||item.size>BACKUP_BATCH_BYTES)continue;if(batch.length&&(batch.length>=BACKUP_BATCH_COUNT||bytes+item.size>BACKUP_BATCH_BYTES)){batches.push(batch);batch=[];bytes=0;}batch.push(item);bytes+=item.size;}if(batch.length)batches.push(batch);return batches;
}
// Keep pause separate from abort: an in-flight request/write finishes, then waits.
export function createBackupControl(signal,onChange=()=>{}){
 let paused=false,waiting=false,wake;
 const control={get paused(){return paused;},get waiting(){return waiting;},pause(){paused=true;onChange();},resume(){paused=false;wake?.();onChange();},async checkpoint(){
  signal.throwIfAborted();if(!paused)return;waiting=true;onChange();
  try{await new Promise((resolve,reject)=>{const abort=()=>done(signal.reason,true),done=(value,failed=false)=>{signal.removeEventListener('abort',abort);wake=null;failed?reject(value):resolve();};wake=()=>done();signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();else if(!paused)wake();});}finally{waiting=false;onChange();}signal.throwIfAborted();
 }};return control;
}
export function cloudBackupBundle(records){return new Blob([JSON.stringify({format:'chemlens-cloud-records',version:1,records})],{type:'application/json'});}
export function createCloudBackupPacker(write){
 let records=[],bytes=100,files=0;
 const flush=async()=>{if(!records.length)return;await write('records/batch-'+String(++files).padStart(5,'0')+'.json',cloudBackupBundle(records));records=[];bytes=100;};
 return {async add(batch){for(const record of batch){const size=new Blob([JSON.stringify(record)]).size+1;if(records.length&&(records.length>=BACKUP_BUNDLE_COUNT||bytes+size>BACKUP_BATCH_BYTES))await flush();records.push(record);bytes+=size;}},finish:flush};
}
export async function expandBackupBundles(manifest,input){
 const map=new Map(input),files=manifest.files.filter(f=>f.kind!=='cloud-bundle'),keys=new Set(files.filter(f=>f.kind==='cloud').map(f=>f.key)),paths=new Set(files.map(f=>f.path));let count=files.length;
 for(const file of manifest.files.filter(f=>f.kind==='cloud-bundle')){
  const bundle=validateBackupObject(JSON.parse(await(await map.get(file.path)()).text()));
  if(bundle.format!=='chemlens-cloud-records'||bundle.version!==1||!Array.isArray(bundle.records)||!bundle.records.length||bundle.records.length>BACKUP_BUNDLE_COUNT)throw Error('合并记录文件格式无效。');
  for(const r of bundle.records){const path='cloud/'+r.key;if(!safeBackupPath(r.key)||!r.key.endsWith('.json')||typeof r.data!=='string'||typeof r.restorable!=='boolean'||keys.has(r.key)||paths.has(path)||++count>30000)throw Error('合并记录包含无效或重复路径。');validateBackupObject(JSON.parse(r.data));const blob=new Blob([r.data],{type:'application/json'});if(blob.size>40*1024*1024)throw Error('合并记录超出大小限制。');keys.add(r.key);paths.add(path);map.set(path,()=>Promise.resolve(blob));files.push({path,kind:'cloud',key:r.key,restorable:r.restorable,size:blob.size});}
 }
 return {manifest:{...manifest,files},map};
}
export const backupSHA256=async value=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',value instanceof Blob?await value.arrayBuffer():typeof value==='string'?new TextEncoder().encode(value):value))].map(x=>x.toString(16).padStart(2,'0')).join('');
export function safeBackupPath(path){return typeof path==='string'&&path.length<=500&&!/[\\\u0000-\u001f\u007f:]/.test(path)&&path.split('/').every(p=>p&&p!=='.'&&p!=='..'&&!/[. ]$/.test(p)&&! /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p));}
export function validateBackupManifest(v){
 if(v?.format!==BACKUP_FORMAT||![1,BACKUP_VERSION].includes(v.version)||!Array.isArray(v.files)||v.files.length>30000||!/^[a-f0-9]{40}$/.test(v.scope||''))throw Error('这不是受支持的研图完整备份。');
 const papers=v.papers??[],warnings=v.warnings??[];
 if(!Array.isArray(papers)||papers.length>10000||!Array.isArray(warnings))throw Error('备份文献索引无效。');
 const seen=new Set();for(const f of v.files){if(!safeBackupPath(f.path)||seen.has(f.path)||!['cloud','cloud-bundle','workspace','document','image','browser','info'].includes(f.kind)||!Number.isSafeInteger(f.size)||f.size<0||f.size>maxBackupEntryBytes(f.path)||!/^[a-f0-9]{64}$/.test(f.sha256))throw Error('备份文件清单无效或包含重复路径。');seen.add(f.path);if(f.kind==='cloud-bundle'&&(v.version!==2||!/^records\/batch-\d+\.json$/.test(f.path)))throw Error('合并记录路径无效。');if(f.kind==='cloud'&&(!safeBackupPath(f.key)||f.path!=='cloud/'+f.key&&!(f.key.startsWith('pdfs/')&&f.path.startsWith('documents/')&&f.path.endsWith('.pdf'))))throw Error('云端文件路径无效。');}
 if(!seen.has('workspace.json'))throw Error('备份缺少工作区数据。');for(const p of papers)if(typeof p?.id!=='string'||p.pdfPath&&!seen.has(p.pdfPath))throw Error('备份的PDF索引无效。');return v.papers? v : {...v,papers};
}
export function validateBackupObject(value){const queue=[value];let visited=0;while(queue.length){const item=queue.pop();if(!item||typeof item!=='object')continue;if(++visited>250000)throw Error('备份记录过于复杂。');for(const [key,v]of Object.entries(item)){if(['__proto__','constructor','prototype'].includes(key))throw Error('备份包含不安全的对象字段。');if(v&&typeof v==='object')queue.push(v);}}return value;}
export function validateBackupState(s){
 validateBackupObject(s);
 if(!s||typeof s!=='object'||Array.isArray(s))throw Error('工作区记录无效。');
 const state={...s};
 for(const key of ['papers','figures','methods','notes']){
  const records=Object.hasOwn(s,key)?s[key]:[];
  if(!Array.isArray(records)||records.length>30000||records.some(r=>!r||typeof r.id!=='string'||!r.id||
   r.id.length>160||['__proto__','constructor','prototype'].includes(r.id))||new Set(records.map(r=>r.id)).size!==records.length){
   throw Error('工作区记录无效。');
  }
  state[key]=records;
 }
 return state;
}
export function mergeBackupState(current,incoming,{overwrite=false,seed={}}={}){incoming=validateBackupState(incoming);const out=structuredClone(current);for(const key of ['papers','figures','methods','notes']){const map=new Map((out[key]||[]).map(r=>[r.id,r])),original=new Map((seed[key]||[]).map(r=>[r.id,JSON.stringify(r)]));for(const r of incoming[key])if(!map.has(r.id)||overwrite||JSON.stringify(map.get(r.id))===original.get(r.id))map.set(r.id,structuredClone(r));out[key]=[...map.values()];}const backedIds=new Set(incoming.papers.map(p=>p.id));out.removedPaperIds=[...new Set([...(current.removedPaperIds||[]).filter(id=>!overwrite||!backedIds.has(id)),...(incoming.removedPaperIds||[])])];out.removedPaperMetadata=overwrite?{...current.removedPaperMetadata,...incoming.removedPaperMetadata}:{...incoming.removedPaperMetadata,...current.removedPaperMetadata};out.figureVisibility=overwrite?{...current.figureVisibility,...incoming.figureVisibility}:{...incoming.figureVisibility,...current.figureVisibility};out.backupMyRatings=overwrite?{...current.backupMyRatings,...incoming.backupMyRatings}:{...incoming.backupMyRatings,...current.backupMyRatings};out.backupUsageEvents=[...new Map([...(incoming.backupUsageEvents||[]),...(current.backupUsageEvents||[])].map(v=>[v.id,v])).values()];return out;}

export function normalizeBackupRoot(map){
 if(map.has('manifest.json'))return map;
 const roots=[...map.keys()].filter(path=>path.endsWith('/manifest.json')&&map.has(path.slice(0,-13)+'workspace.json'));
 if(roots.length!==1)return map;
 const root=roots[0].slice(0,-13);
 return new Map([...map].filter(([path])=>path.startsWith(root)).map(([path,read])=>[path.slice(root.length),read]));
}

export const LEGACY_BACKUP_FILE_LIMIT=40*1024*1024;
export function legacyBackupRestorable(key) {
 return /^(?:papers|pdfs|bibliography|paper-titles|paper-publications|figure-qa-usage|discovery-usage|discovery-entries|discovery-assessments|deleted-paper-tasks|figure-visibility|workspace-state)\//u.test(key)
  || key==='daily-discovery/settings.json';
}
const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
const crc32=b=>{let c=0xffffffff;for(const v of b)c=crcTable[(c^v)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
// ZIP fallback is deliberately uncompressed: PDFs/images already use compression.
export function createBackupZIP(){const chunks=[],central=[];let offset=0,count=0;return {async add(path,blob){if(!safeBackupPath(path)||count>=30000)throw Error('备份路径或文件数量无效。');const data=new Uint8Array(await blob.arrayBuffer());if(offset+data.length>512*1024*1024)throw Error('ZIP备份超过512MiB，请用Chrome或Edge的文件夹备份。');const name=new TextEncoder().encode(path),crc=crc32(data),local=new Uint8Array(30+name.length),v=new DataView(local.buffer);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint32(14,crc,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,name.length,true);local.set(name,30);chunks.push(local,blob);const c=new Uint8Array(46+name.length),w=new DataView(c.buffer);w.setUint32(0,0x02014b50,true);w.setUint16(4,20,true);w.setUint16(6,20,true);w.setUint16(8,0x800,true);w.setUint32(16,crc,true);w.setUint32(20,data.length,true);w.setUint32(24,data.length,true);w.setUint16(28,name.length,true);w.setUint32(42,offset,true);c.set(name,46);central.push(c);offset+=local.length+data.length;count++;},finish(){const end=new Uint8Array(22),v=new DataView(end.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,count,true);v.setUint16(10,count,true);v.setUint32(12,central.reduce((n,c)=>n+c.length,0),true);v.setUint32(16,offset,true);return new Blob([...chunks,...central,end],{type:'application/zip'});}};}
async function inflateBackupEntry(file,expected){
 const reader=file.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
 const chunks=[];let size=0;
 try {
  for(;;){
   const {value,done}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>expected){await reader.cancel();throw Error('ZIP 解压大小超过文件清单。');}
   chunks.push(value);
  }
 } finally {reader.releaseLock();}
 if(size!==expected)throw Error('ZIP 解压大小与文件清单不一致。');
 return new Blob(chunks);
}

export async function readBackupZIP(file){
 const end=await file.slice(Math.max(0,file.size-65557)).arrayBuffer(),v=new DataView(end);
 let pos=v.byteLength-22;
 for(;pos>=0;pos--){
  if(v.getUint32(pos,true)===0x06054b50&&pos+22+v.getUint16(pos+20,true)===v.byteLength)break;
 }
 if(pos<0)throw Error('ZIP备份末尾不完整。');
 const count=v.getUint16(pos+10,true),start=v.getUint32(pos+16,true),size=v.getUint32(pos+12,true);
 if(v.getUint16(pos+4,true)||v.getUint16(pos+6,true)||v.getUint16(pos+8,true)!==count||
  count>30000||size>20*1024*1024||start+size>file.size-end.byteLength+pos)throw Error('ZIP文件目录无效。');
 const bytes=await file.slice(start,start+size).arrayBuffer(),d=new DataView(bytes),out=new Map();
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let i=0,totalPlain=0;
 for(let n=0;n<count;n++){
  if(i+46>d.byteLength||d.getUint32(i,true)!==0x02014b50)throw Error('ZIP目录损坏。');
  const length=d.getUint16(i+28,true),extra=d.getUint16(i+30,true),comment=d.getUint16(i+32,true);
  const method=d.getUint16(i+10,true),flags=d.getUint16(i+8,true),offset=d.getUint32(i+42,true);
  const packed=d.getUint32(i+20,true),plain=d.getUint32(i+24,true);
  if(i+46+length+extra+comment>d.byteLength)throw Error('ZIP目录不完整。');
  const path=decoder.decode(new Uint8Array(bytes,i+46,length));
  i+=46+length+extra+comment;
  if(path.endsWith('/')&&!plain&&safeBackupPath(path.slice(0,-1)))continue;
  if(!safeBackupPath(path)||out.has(path)||![0,8].includes(method)||method===0&&packed!==plain||
   plain>maxBackupEntryBytes(path)||(flags&1))throw Error('ZIP 文件路径、压缩方式或大小不受支持。');
  totalPlain+=plain;
  if(totalPlain>512*1024*1024)throw Error('ZIP 解压超过 512 MiB，请解压到本地后选择备份文件夹。');
  if(offset+30>start)throw Error('ZIP文件头损坏。');
  const h=await file.slice(offset,offset+30).arrayBuffer(),header=new DataView(h);
  if(h.byteLength!==30||header.getUint32(0,true)!==0x04034b50||header.getUint16(8,true)!==method||
   header.getUint16(26,true)!==length||header.getUint16(6,true)&1)throw Error('ZIP文件头损坏。');
  const data=offset+30+length+header.getUint16(28,true);
  if(data+packed>start||decoder.decode(await file.slice(offset+30,offset+30+length).arrayBuffer())!==path)throw Error('ZIP文件范围无效。');
  out.set(path,()=>method===0?Promise.resolve(file.slice(data,data+packed)):inflateBackupEntry(file.slice(data,data+packed),plain));
 }
 return normalizeBackupRoot(out);
}
