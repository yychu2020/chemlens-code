import {getDocumentProxy} from 'unpdf';
import {pdfUploadLimit,pdfUploadLabel} from '../pdf-upload-limits.js';
import {backupSHA256,safeBackupPath,validateBackupState,validateBackupObject,BACKUP_BATCH_COUNT,BACKUP_BATCH_BYTES} from '../workspace-backup.js';
import {validateReadingLists} from '../reading-lists.js';
import {READING_LISTS_KEY} from './reading-lists.mjs';
import {checkBackupPapers,guardBackupPaper} from './backup-dedup.mjs';
const reply=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const tag=value=>!value?'':String(value).startsWith('"')?String(value):'"'+String(value)+'"';
export function backupAllowedKey(key){return safeBackupPath(key)&&/^(?:papers|pdfs|paper-identities|bibliography|paper-titles|paper-publications|paper-affiliations|screening-samples|screening-feedback|figure-purposes|palette-ratings|figure-ratings|figure-qa-usage|discovery-usage|discovery-entries|discovery-assessments|discovery-reports|deleted-paper-tasks|figure-visibility|workspace-state|reading-lists|daily-discovery|oa-pipeline|wechat\/drafts)\/[a-zA-Z0-9._/-]+\.(?:json|pdf|png|jpg|webp)$/.test(key)&&!/(?:^|\/)(?:lock|token|secret|account)\./i.test(key);}
export function backupRestorableKey(key){return backupAllowedKey(key)&&!key.startsWith('paper-identities/')&&!key.startsWith('wechat/')&&!key.startsWith('oa-pipeline/')&&(!key.startsWith('daily-discovery/')||key==='daily-discovery/settings.json');}
export function pauseBackupTasks(record){const r=structuredClone(record);if(['queued','processing','uploading'].includes(r.status)){r.backupOriginalStatus=r.status;r.status=r.analysis?'completed':'failed';r.phase='backup-restored';r.submissionState='not-sent';r.responseId=null;r.error=r.analysis?null:{code:'BACKUP_TASK_PAUSED',message:'已从备份恢复原文；原运行任务未重新提交。需要时可手动开始解读。'};}for(const key of ['figureRepairs','captionTranslations'])for(const t of r[key]||[])if(t.status==='processing'){t.status='needs_review';t.responseId=null;t.error='备份恢复后任务已暂停，未重新提交。';}return r;}
export async function handleWorkspaceBackup(request,bucket,scope,env={}){
 const url=new URL(request.url),root=`private/${scope}/`;
 if(url.pathname==='/api/workspace-backup/check-papers')return checkBackupPapers(request,bucket,scope,env);
 if(url.pathname==='/api/workspace-backup/records'){
  if(request.method!=='POST')return reply({error:{message:'请使用POST读取合并记录。'}},405);
  try{
   const raw=await request.text();if(raw.length>40000)throw Error('批量备份请求过大。');const {files}=JSON.parse(raw);
   if(!Array.isArray(files)||!files.length||files.length>BACKUP_BATCH_COUNT||new Set(files.map(f=>f?.key)).size!==files.length||files.some(f=>!backupAllowedKey(f?.key)||!f.key.endsWith('.json')||typeof f.etag!=='string'||!f.etag||f.etag.length>200))throw Error('批量备份清单无效。');
   const records=[];let bytes=0;
   for(let i=0;i<files.length;i+=5){
    const group=await Promise.all(files.slice(i,i+5).map(async f=>{
     const object=await bucket.get(root+f.key);if(!object||tag(object.httpEtag||object.etag)!==f.etag)throw Error('记录已更新或移除，请重新备份。');
     if(object.size>BACKUP_BATCH_BYTES)throw Error('记录过大，请改用单文件备份。');const data=await object.text();bytes+=new TextEncoder().encode(data).length;if(bytes>BACKUP_BATCH_BYTES)throw Error('合并记录超过批次限制，请重新备份。');return {key:f.key,restorable:backupRestorableKey(f.key),data};
    }));records.push(...group);
   }
   return reply({records});
  }catch(e){return reply({error:{message:e.message||'合并记录读取失败。'}},409);}
 }
 if(url.pathname==='/api/workspace-snapshot'){
  if(request.method!=='GET')return reply({error:{message:'不支持此操作。'}},405);const o=await bucket.get(root+'workspace-state/snapshot.json');return reply({snapshot:o?await o.json():null});
 }
 if(url.pathname==='/api/workspace-backup'){
  if(request.method!=='GET')return reply({error:{message:'请使用GET读取备份清单。'}},405);const cursor=url.searchParams.get('cursor');if(cursor?.length>6000)return reply({error:{message:'分页标识无效。'}},400);const page=await bucket.list({prefix:root,limit:300,...(cursor?{cursor}:{})});return reply({scope,files:page.objects.map(o=>({key:o.key.slice(root.length),size:o.size||0,etag:tag(o.httpEtag||o.etag),updatedAt:o.uploaded||null})).filter(o=>backupAllowedKey(o.key)).map(o=>({...o,restorable:backupRestorableKey(o.key)})),nextCursor:page.truncated?page.cursor:null});
 }
 if(url.pathname!=='/api/workspace-backup/file')return null;
 const key=url.searchParams.get('key');if(!backupAllowedKey(key))return reply({error:{message:'备份路径不受支持。'}},400);const full=root+key,old=await bucket.get(full),etag=tag(old?.httpEtag||old?.etag);
 const contentType=key.endsWith('.pdf')?'application/pdf':key.endsWith('.png')?'image/png':key.endsWith('.jpg')?'image/jpeg':key.endsWith('.webp')?'image/webp':'application/json';
 if(request.method==='GET'){if(!old)return reply({error:{message:'文件不存在，可能已在其他页面更新。'}},404);const expected=url.searchParams.get('etag');if(expected&&expected!==etag)return reply({error:{message:'文件已更新，请重新备份。'}},409);const h=new Headers({'Cache-Control':'no-store','Content-Type':contentType,'ETag':etag,'X-Content-Type-Options':'nosniff'});return new Response(old.body||await old.arrayBuffer(),{headers:h});}
 if(request.method!=='PUT')return reply({error:{message:'此接口仅用于导出和恢复备份。'}},405);
 if(!backupRestorableKey(key))return reply({skipped:true,reason:'原运行任务和公众号导入回执只归档，不重新运行。'});
 try{
  if(request.headers.get('X-Backup-Scope')!==scope)return reply({error:{message:'请登录生成这份备份的同一账号后恢复。'}},403);
  const overwrite=request.headers.get('X-Backup-Overwrite')==='true',expected=tag(request.headers.get('X-Backup-Expected-ETag'));if(old&&!overwrite)return reply({skipped:true,reason:'网站已有此记录，已保留。'});
  if(overwrite&&expected!==etag)return reply({error:{message:'网站记录在核对后发生变化，请重新检查备份冲突。'}},409);
  const maxBytes=key.endsWith('.pdf')?pdfUploadLimit(env):40*1024*1024;
  if(Number(request.headers.get('Content-Length'))>maxBytes)throw Error('单个备份文件上限为 '+pdfUploadLabel(maxBytes)+'。');
  let data=new Uint8Array(await request.arrayBuffer());if(data.length>maxBytes||await backupSHA256(data)!==request.headers.get('X-Backup-SHA256'))throw Error('文件校验失败。');
  if(key.endsWith('.pdf')){if(!new TextDecoder().decode(data.subarray(0,1024)).includes('%PDF-'))throw Error('PDF内容无效。');}
  else if(contentType.startsWith('image/')){if(!key.startsWith('workspace-state/images/')||data.length>8*1024*1024||!(contentType==='image/png'&&data[0]===137&&data[1]===80||contentType==='image/jpeg'&&data[0]===255&&data[1]===216||contentType==='image/webp'&&new TextDecoder().decode(data.slice(0,4))==='RIFF'&&new TextDecoder().decode(data.slice(8,12))==='WEBP'))throw Error('备份图片无效。');}
  else{let value=validateBackupObject(JSON.parse(new TextDecoder().decode(data)));if(!value||typeof value!=='object'||Array.isArray(value))throw Error('备份记录格式无效。');if(key.startsWith('papers/')){if(value.id!==key.slice(7,-5)||value.tags!=null&&!Array.isArray(value.tags)||
    value.pages!=null&&(!Number.isInteger(value.pages)||value.pages<1||value.pages>100))throw Error('文献记录不匹配。');
   value.tags??=[];
   if(value.pages==null){
    const original=await bucket.get(root+'pdfs/'+value.id+'.pdf');
    let pdf;
    try{if(original)pdf=await getDocumentProxy(new Uint8Array(await original.arrayBuffer()),{verbosity:0,isEvalSupported:false});if(pdf?.numPages>=1&&pdf.numPages<=100)value.pages=pdf.numPages;}
    catch{/* A missing page count may remain unknown for an older record. */}
    finally{await pdf?.loadingTask.destroy();}
   }
   value=pauseBackupTasks(value);}if(key==='workspace-state/snapshot.json'){validateBackupState(value.state);if(typeof value.id!=='string')throw Error('快照标识无效。');}if(key===READING_LISTS_KEY)value={revision:crypto.randomUUID(),lists:validateReadingLists(value.lists)};if(key==='daily-discovery/settings.json')value={...value,enabled:false};data=new TextEncoder().encode(JSON.stringify(value));}
  if(key.startsWith('pdfs/'))await guardBackupPaper(bucket,scope,env,{id:key.slice(5,-4),sourceSha256:await backupSHA256(data)});
  if(key.startsWith('papers/'))await guardBackupPaper(bucket,scope,env,JSON.parse(new TextDecoder().decode(data)));
  const onlyIf=old?new Headers({'If-Match':etag}):new Headers({'If-None-Match':'*'});if(await bucket.put(full,data,{httpMetadata:{contentType},onlyIf})===null)return reply({error:{message:'此记录被其他页面更新，请重新核对。'}},409);return reply({restored:true,key});
 }catch(e){return reply({error:{message:e.message||'备份文件未恢复。',...(e.code?{code:e.code}:{})}},e.status||400);}
}
