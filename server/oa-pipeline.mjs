import {deletedTask} from './task-deletion.mjs';
import {referenceAccess} from './reference-import.mjs';
import {saveBibliography} from './bibliography.mjs';
const digest=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');
const read=async(b,k)=>{const o=await b.get(k);return o?{value:await o.json(),etag:o.httpEtag||o.etag}:null;};
const put=(b,k,v,onlyIf)=>b.put(k,JSON.stringify(v),{httpMetadata:{contentType:'application/json'},...(onlyIf?{onlyIf}:{})});
const active=p=>['queued','ready','stored','analyze-sending','analyzing'].includes(p.status);
export async function enqueueOAPapers(bucket,scope,entries){for(const p of entries.filter(p=>p.score>8)){const key=`private/${scope}/oa-pipeline/${await digest(p.doi)}.json`;await put(bucket,key,{doi:p.doi,title:p.titleZh||p.titleEn,publishedDate:p.publishedDate||'',requestId:crypto.randomUUID(),status:'queued',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()},new Headers({'If-None-Match':'*'}));}}
export async function oaPipelineRows(bucket,scope){const rows=[];let cursor;do{const list=await bucket.list({prefix:`private/${scope}/oa-pipeline/`,limit:1000,...(cursor?{cursor}:{})});for(let i=0;i<list.objects.length;i+=10)rows.push(...(await Promise.all(list.objects.slice(i,i+10).map(async o=>{const r=await read(bucket,o.key);return r?{...r.value,key:o.key,etag:r.etag}:null;}))).filter(Boolean));cursor=list.truncated?list.cursor:null;}while(cursor);return rows;}
export function oaPipelineSummary(rows){return {total:rows.length,pending:rows.filter(active).length,imported:rows.filter(p=>['completed','collected'].includes(p.status)).length,needsAttention:rows.filter(p=>['failed','needs-review','unavailable'].includes(p.status)).length};}
export async function stepOAPipeline(bucket,scope,env,{invoke,fetcher=fetch,now=Date.now()}={}){
 let rows=await oaPipelineRows(bucket,scope),p=rows.find(p=>active(p)&&(!p.nextCheckAt||p.nextCheckAt<=now));if(!p)return {...oaPipelineSummary(rows),waiting:rows.some(active),retryAfterMs:5000};
 const lockKey=p.key.replace('/oa-pipeline/','/oa-pipeline-locks/'),old=await read(bucket,lockKey);if(old?.value.expires>now)return {...oaPipelineSummary(rows),busy:true,retryAfterMs:5000};const token=crypto.randomUUID(),condition=old?.etag?new Headers({'If-Match':old.etag}):!old?new Headers({'If-None-Match':'*'}):null;if(old&&!condition)return {...oaPipelineSummary(rows),busy:true};
 if(await put(bucket,lockKey,{token,expires:now+180000},condition)===null)return {...oaPipelineSummary(rows),busy:true};
 delete p.etag;const key=p.key;delete p.key;const save=async()=>{p.updatedAt=new Date().toISOString();await put(bucket,key,p);};
 try{
  if(await deletedTask(bucket,scope,p.paperId||p.requestId)){p.status='deleted';p.error='用户已删除此任务，自动流程已停止。';await save();}
  else if(p.status==='queued'){const a=await referenceAccess(p.doi,env,{fetcher});await saveBibliography(bucket,scope,p.requestId,p.doi,{isOA:a.isOA,oaStatus:a.isOA?'oa':'closed',pdfURLs:a.pdfURLs,checkedAt:new Date().toISOString(),...(a.publicationDate?{publicationDate:a.publicationDate,dateKind:'published',dateSource:'index'}:{})});p.status=!a.isOA?'not-oa':!a.canImport?'unavailable':'ready';if(p.status==='unavailable')p.error='OA索引未提供可直取的PDF，可使用浏览器转存。';await save();}
  else if(p.status==='ready'){
   const stored=await read(bucket,`private/${scope}/papers/${p.requestId}.json`),pdf=stored&&(bucket.head?await bucket.head(`private/${scope}/pdfs/${p.requestId}.pdf`):await bucket.get(`private/${scope}/pdfs/${p.requestId}.pdf`));
   if(pdf){p.paperId=p.requestId;p.status='stored';await save();}
   else{const r=await invoke('/api/reference-import',{doi:p.doi,title:p.title,requestId:p.requestId,analyze:false}),d=await r.json();if(!r.ok){if(d.error?.code==='DUPLICATE_PAPER'){p.status='collected';p.paperId=d.error.details?.existing?.paperId||'';await save();}else throw Error(d.error?.message||'OA原文转存暂未完成。');}else{p.paperId=d.paper.id;p.status=d.paper.status==='completed'?'completed':'stored';await save();}}
  }else{
   const r=await invoke('/api/papers/'+encodeURIComponent(p.paperId||p.requestId),null),d=await r.json();if(!r.ok)throw Error(d.error?.message||'已转存PDF的状态暂不可用。');
   if(d.paper.status==='completed'){p.status='completed';await save();}
   else if(d.paper.status==='pending'||d.paper.error?.code==='AI_PREPARATION_INTERRUPTED'){
    p.status='analyze-sending';await save();const start=await invoke('/api/papers/'+encodeURIComponent(p.paperId||p.requestId)+'/analyze',{}),result=await start.json();if(!start.ok)throw Error(result.error?.message||'PDF已保存，解读启动未确认。');p.status=result.paper.status==='completed'?'completed':result.paper.status==='failed'?'needs-review':'analyzing';p.error=result.paper.error?.message||'';p.nextCheckAt=now+5000;await save();
   }else if(d.paper.status==='failed'){p.status='needs-review';p.error=d.paper.error?.message||'PDF已保存，解读需要手动处理。';await save();}
   else{p.status='analyzing';p.nextCheckAt=now+5000;await save();}
  }
 }catch(e){p.status='failed';p.error=e.message||'OA流程暂未完成，请在原文入口重试。';await save();}
 finally{const lock=await read(bucket,lockKey);if(lock?.value.token===token){if(bucket.delete)await bucket.delete(lockKey);else await put(bucket,lockKey,{expires:0});}}
 rows=await oaPipelineRows(bucket,scope);return {...oaPipelineSummary(rows),last:{doi:p.doi,status:p.status,error:p.error||''},retryAfterMs:5000};
}
