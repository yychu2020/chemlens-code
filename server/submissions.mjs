import {isCatalogAdmin,isCatalogOwner,handleCatalog} from './catalog.mjs';
const prefix='moderation/v1/submissions/',valid=/^[a-f0-9]{40}$/;
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const hash=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('').slice(0,40);
const read=async(bucket,key)=>{const v=await bucket.get(key);return v?JSON.parse(await v.text()):null;};
export async function registerSubmission(bucket,scope,record,request,env){
 if(isCatalogOwner(request,env)||env.CHEMLENS_PRIVATE_LIBRARY==='1'||record.syncState==='uploading')return null;
 const id=await hash(scope+':'+record.id),key=prefix+id+'.json',old=await read(bucket,key);
 if(old?.sourceUpdatedAt===record.updatedAt)return old;
 const item={...old,id,scope,paperId:record.id,submitter:request.headers.get('oai-authenticated-user-email')||'注册用户',status:old?.status||'pending',createdAt:old?.createdAt||record.createdAt,sourceUpdatedAt:record.updatedAt};
 await bucket.put(key,JSON.stringify(item),{httpMetadata:{contentType:'application/json'}});return item;
}
export async function handleSubmissions(request,env,{publicPaper}){
 const url=new URL(request.url);if(!url.pathname.startsWith('/api/admin/submissions'))return null;
 if(!isCatalogAdmin(request,env))return json({error:{code:'ADMIN_REQUIRED',message:'仅管理员可审核其他账号的文献。'}},request.headers.get('oai-authenticated-user-id')?403:401);
 if(!env.BUCKET)return json({error:{message:'审核存储未配置。'}},503);
 if(!['GET','HEAD'].includes(request.method)&&request.headers.get('Origin')!==url.origin)return json({error:{message:'请从当前网站提交审核。'}},403);
 const bucket=env.BUCKET,parts=url.pathname.slice('/api/admin/submissions'.length).split('/').filter(Boolean);
 const source=async item=>read(bucket,`private/${item.scope}/papers/${item.paperId}.json`);
 const summary=(item,record)=>({id:item.id,status:item.status,submitter:item.submitter,createdAt:item.createdAt,sourceUpdatedAt:record.updatedAt,reviewedAt:item.reviewedAt||'',reason:item.reason||'',catalogId:item.catalogId||'',paper:{id:record.id,title:record.analysis?.metadata?.titleZh||record.title,filename:record.filename,status:record.status,pages:record.pages},changedSinceReview:!!item.reviewedUpdatedAt&&item.reviewedUpdatedAt!==record.updatedAt});
 if(!parts.length&&request.method==='GET'){const cursor=url.searchParams.get('cursor');if(cursor?.length>2048)return json({error:{message:'分页标识无效。'}},400);const page=await bucket.list({prefix,limit:20,...(cursor?{cursor}:{})});const entries=(await Promise.all(page.objects.map(async row=>{const item=await read(bucket,row.key),record=item&&await source(item);return record?summary(item,record):null;}))).filter(Boolean).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));return json({entries,nextCursor:page.truncated?page.cursor:null});}
 if(parts[0]==='backfill'&&parts.length===1&&request.method==='POST'){const v=await request.json().catch(()=>({}));if(v.cursor&&(!/^[\s\S]{1,2048}$/.test(v.cursor)))return json({error:{message:'历史扫描分页无效。'}},400);const ownerScope=env.CHEMLENS_MODERATION_OWNER_SCOPE||await hash('chemlens-owner:'+request.headers.get('oai-authenticated-user-id')),page=await bucket.list({prefix:'private/',limit:200,...(v.cursor?{cursor:v.cursor}:{})});let indexed=0;for(const row of page.objects){const m=/^private\/([a-f0-9]{40})\/papers\/([a-f0-9-]{36})\.json$/.exec(row.key);if(!m||m[1]===ownerScope)continue;const record=await read(bucket,row.key);if(!record||record.syncState==='uploading')continue;const key=await hash(m[1]+':'+record.id),old=await read(bucket,prefix+key+'.json');if(old)continue;await bucket.put(prefix+key+'.json',JSON.stringify({id:key,scope:m[1],paperId:record.id,submitter:'历史上传账号 '+m[1].slice(0,8),status:'pending',createdAt:record.createdAt,sourceUpdatedAt:record.updatedAt}));indexed++;}return json({indexed,nextCursor:page.truncated?page.cursor:null});}
 const id=parts[0];if(!valid.test(id||'')||parts.length>2)return json({error:{message:'未找到待审核文献。'}},404);
 const item=await read(bucket,prefix+id+'.json'),record=item&&await source(item);if(!record)return json({error:{message:'未找到待审核文献。'}},404);
 if(parts.length===1&&request.method==='GET'){const p=publicPaper(record);return json({submission:summary(item,record),paper:{...p,pdfUrl:url.pathname+'/pdf'},analysis:record.analysis||null,pdfUrl:url.pathname+'/pdf'});}
 if(parts[1]==='pdf'&&['GET','HEAD'].includes(request.method)){const file=await bucket.get(`private/${item.scope}/pdfs/${item.paperId}.pdf`);if(!file)return json({error:{message:'原始 PDF 暂不可用。'}},404);return new Response(request.method==='HEAD'?null:file.body,{headers:{'Content-Type':'application/pdf','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}
 if(parts[1]==='reject'&&request.method==='POST'){if(item.status==='approved')return json({error:{message:'已准入文献请先通过公共目录撤回。'}},409);const v=await request.json().catch(()=>null);if(typeof v?.reason!=='string'||v.reason.length>1000)return json({error:{message:'请填写不超过1000字的审核说明。'}},400);Object.assign(item,{status:'rejected',reason:v.reason.trim(),reviewedAt:new Date().toISOString(),reviewedUpdatedAt:record.updatedAt});await bucket.put(prefix+id+'.json',JSON.stringify(item));return json({submission:summary(item,record)});}
 if(parts[1]==='approve'&&request.method==='POST'){
  if(request.headers.get('X-Source-Revision')!==record.updatedAt)return json({error:{message:'上传者已更新文献，请重新预览后准入。'}},409);
  if(Number(request.headers.get('Content-Length'))>40*1024*1024)return json({error:{message:'准入表单过大。'}},413);
  const form=await request.formData(),raw=form.get('snapshot');let snapshot;try{snapshot=JSON.parse(raw);}catch{return json({error:{message:'审核快照无效。'}},400);}
  if(snapshot.paper?.id!=='member-'+id)return json({error:{message:'准入条目标识不匹配。'}},400);
  const pdf=form.get('file');if(!pdf?.arrayBuffer||pdf.size>25*1024*1024)return json({error:{message:'准入PDF无效。'}},400);const fingerprint=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await pdf.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');if(fingerprint!==record.requestHash)return json({error:{message:'准入 PDF 与上传原文不一致。'}},400);
  const latest=await source(item);if(latest.updatedAt!==record.updatedAt)return json({error:{message:'文献已更新，请重新审阅。'}},409);
  const headers=new Headers(request.headers);headers.delete('Content-Type');headers.delete('Content-Length');headers.delete('X-Source-Revision');const result=await handleCatalog(new Request(url.origin+'/api/catalog',{method:'POST',headers,body:form}),env);
  if(!result.ok)return result;const data=await result.clone().json();Object.assign(item,{status:'approved',reason:'',reviewedAt:new Date().toISOString(),reviewedUpdatedAt:record.updatedAt,catalogId:data.entry.id});await bucket.put(prefix+id+'.json',JSON.stringify(item));return json({...data,submission:summary(item,record)},result.status);
 }
 return json({error:{message:'不支持的审核操作。'}},405);
}
