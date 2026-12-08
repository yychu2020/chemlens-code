import {wechatImportDiagnostics} from './wechat-import.mjs';
import {deletedTasks} from './task-deletion.mjs';
export async function workspaceHealth(bucket,scope){
 const papers=[];let cursor;const seen=new Set();do{const page=await bucket.list({prefix:`private/${scope}/papers/`,limit:1000,...(cursor?{cursor}:{})});
  for(let i=0;i<page.objects.length;i+=10)papers.push(...(await Promise.all(page.objects.slice(i,i+10).map(async x=>{const o=await bucket.get(x.key);return o?await o.json():null;}))).filter(Boolean));
  cursor=page.truncated?page.cursor:null;if(cursor&&seen.has(cursor))throw Error('后台诊断分页异常。');if(cursor)seen.add(cursor);
 }while(cursor);
 const removed=await deletedTasks(bucket,scope);const stalled=papers.filter(p=>!removed.has(p.id)&&(p.status==='failed'||['queued','processing','uploading'].includes(p.status)&&Date.now()-Date.parse(p.updatedAt)>180000)),rows=[];
 for(const p of stalled){const pdf=bucket.head?await bucket.head(`private/${scope}/pdfs/${p.id}.pdf`):await bucket.get(`private/${scope}/pdfs/${p.id}.pdf`);rows.push({id:p.id,title:p.title,filename:p.filename,status:p.status,phase:p.phase,pdfSaved:!!pdf,pdfBytes:pdf?.size||null,hasTaskId:!!p.responseId,submissionState:p.submissionState||'legacy-unknown',error:p.error||null,updatedAt:p.updatedAt});}
 return {wechatImports:await wechatImportDiagnostics(bucket,scope),total:papers.length,deletedTasks:removed.size,completed:papers.filter(p=>p.status==='completed').length,stalled:rows};
}
