import {articleHTML} from '../article-export.js';
const enc=new TextEncoder(),hash=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');
const reply=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const put=(b,k,v,onlyIf)=>b.put(k,JSON.stringify(v),{httpMetadata:{contentType:'application/json'},...(onlyIf?{onlyIf}:{})});
export function normalizedDraftText(html){return String(html).replace(/<\/(?:p|h[1-6]|li|section)>|<br\s*\/?>/gi,' ').replace(/<[^>]*>/g,'').replace(/&#(x[0-9a-f]+|\d+);/gi,(_,n)=>{const c=n[0].toLowerCase()==='x'?parseInt(n.slice(1),16):Number(n);return c>0&&c<=0x10ffff?String.fromCodePoint(c):'';}).replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g,v=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&nbsp;':' '}[v])).replace(/\s+/g,' ').trim();}
const phaseName=p=>({starting:'获取微信连接凭据',images:'上传正文图片',cover:'上传封面素材',content:'检查正文长度与格式','creating-draft':'提交微信草稿',completed:'草稿已创建'})[p]||'旧版导入';
export async function wechatImportDiagnostics(bucket,scope){const rows=[];let cursor;do{const page=await bucket.list({prefix:`private/${scope}/wechat/drafts/`,limit:1000,...(cursor?{cursor}:{})});for(let i=0;i<page.objects.length;i+=10)rows.push(...(await Promise.all(page.objects.slice(i,i+10).map(async o=>{const stored=await bucket.get(o.key);if(!stored)return null;const r=await stored.json();return {requestId:o.key.split('/').pop().replace(/\.json$/,''),title:r.title||'',status:r.status,phase:r.phase||'legacy',phaseLabel:phaseName(r.phase),at:r.updatedAt||r.at,error:r.error||null,safeRetry:r.status==='failed',uploadedImages:Object.keys(r.uploaded||{}).length};}))).filter(Boolean));cursor=page.truncated?page.cursor:null;}while(cursor);return rows.sort((a,b)=>(b.at||'').localeCompare(a.at||'')).slice(0,30);}
export async function runWechatImport({request,value,config,bucket,root,fetcher,validate,content,wx,accessToken,action,onCreated,onUncertain}){
 const input=validate(value),rawValue={...value};delete rawValue.retryUnconfirmed;
 const legacyFingerprint=await hash(config.appid+JSON.stringify(rawValue)),fingerprint=await hash(config.appid+JSON.stringify({requestId:input.requestId,title:input.title,digest:input.digest,author:input.author,cover:value.cover,images:value.images,blocks:input.blocks,...(input.paper?{paper:input.paper}:{}),...(input.sourceURL?{sourceURL:input.sourceURL}:{})}));
 const key=root+'drafts/'+input.requestId+'.json',object=await bucket.get(key),prior=object?await object.json():null,etag=object?.httpEtag||object?.etag,condition=etag?new Headers({'If-Match':etag}):!object?new Headers({'If-None-Match':'*'}):undefined;
 const same=!prior||[fingerprint,legacyFingerprint].includes(prior.fingerprint),now=Date.now(),progress=r=>({processing:true,requestId:input.requestId,phase:r.phase||'starting',phaseLabel:phaseName(r.phase),uploadedImages:Object.keys(r.uploaded||{}).length,totalImages:input.images.length,retryAfterMs:r.leaseUntil>now?3000:0});
 if(prior&&!same)return reply({error:{code:'WECHAT_IMPORT_CONTENT_CHANGED',message:'这次导入的内容已变更，请先核对原导入结果，再重新准备导出稿。'}},409);
 async function completed(receipt,flags={}){
  let publication=null,publicationPending=false;
  if(receipt.paper&&onCreated){
   try{publication=await onCreated(receipt.paper,receipt.draftStartedAt||receipt.updatedAt);}catch{publicationPending=true;}
  }
  return reply({created:true,mediaId:receipt.mediaId,...flags,publication,publicationPending});
 }
 if(prior?.status==='completed')return completed(prior,{cached:true});
 const textHash=await hash(normalizedDraftText(articleHTML(input.blocks)));
 if(action==='draft-check'){
  if(!prior)return reply({found:false,safeRetry:true,message:'尚无这次导入记录，可以导入。'});
  if(prior.status==='failed')return reply({found:false,safeRetry:true,message:prior.error?.message||'上次在草稿提交前失败，可以安全重试。',phase:prior.phase||'legacy'});
  if(prior.leaseUntil>now)return reply(progress(prior),202);
  if(prior.status==='processing'&&prior.phase&&prior.phase!=='creating-draft')return reply({found:false,safeRetry:true,message:'上次停在'+phaseName(prior.phase)+'，尚未提交草稿，可以继续导入。'});
  const token=await accessToken(fetcher,config),matches=[];let scanned=0;
  for(let offset=0;offset<100;offset+=20){const d=await wx(fetcher,'draft/batchget',token,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({offset,count:20,no_content:0})}),items=d.item||[];scanned+=items.length;
   for(const item of items)for(const a of item.content?.news_item||[]){if(a.title!==input.title||String(a.author||'')!==input.author||String(a.digest||'')!==input.digest)continue;if(await hash(normalizedDraftText(a.content||''))!==(prior.contentHash||textHash))continue;if(item.media_id&&!matches.includes(item.media_id))matches.push(item.media_id);}
   if(items.length<20||scanned>=Number(d.total_count||0))break;
  }
  if(matches.length===1){const r={...prior,status:'completed',phase:'completed',mediaId:matches[0],updatedAt:new Date().toISOString(),leaseUntil:0,reconciled:true};await put(bucket,key,r,condition);return completed(r,{found:true,reconciled:true});}
  return reply({found:matches.length>0,ambiguous:matches.length>1,scanned,safeRetry:false,needsConfirmation:true,message:matches.length>1?'草稿箱存在多篇相同稿件，请到微信后台核对。':'在最近检查的草稿中未找到完全相同的稿件。请人工检查草稿箱，确认没有此稿后再重试。'});
 }
 if(prior?.leaseUntil>now)return reply(progress(prior),202);
 const legacyRunning=prior?.status==='processing'&&!prior.phase;
 if(legacyRunning&&now-Date.parse(prior.at||'')<120000)return reply({...progress(prior),retryAfterMs:3000},202);
 const unknown=prior&&(prior.status==='uncertain'||prior.phase==='creating-draft'||legacyRunning)&&prior.status!=='failed';
 if(unknown&&value.retryUnconfirmed!==true)return reply({requestId:input.requestId,error:{code:'WECHAT_IMPORT_UNCERTAIN',message:'上次草稿提交结果未知。请先使用“核对草稿箱”，确认没有此稿后可重试。',phase:prior.phase||'legacy',safeRetry:false,canCheckDraft:true}},409);
 const receipt={...prior,version:2,fingerprint,status:'processing',phase:'starting',at:prior?.at||new Date().toISOString(),updatedAt:new Date().toISOString(),title:input.title,author:input.author,digest:input.digest,contentHash:textHash,accountId:config.id,...(input.paper?{paper:input.paper}:{}),uploaded:prior?.uploaded||{},leaseUntil:now+90000,...(value.retryUnconfirmed?{confirmedRetryAt:new Date().toISOString()}:{}),error:null};
 if(await put(bucket,key,receipt,condition)===null)return reply({...progress(receipt),retryAfterMs:3000},202);
 const save=async()=>{receipt.updatedAt=new Date().toISOString();await put(bucket,key,receipt);},pending=async()=>{receipt.leaseUntil=0;await save();return reply(progress(receipt),202);},incremental=action==='draft-step';let draftSent=false;
 try{
  const token=await accessToken(fetcher,config);
  for(const item of input.images){if(receipt.uploaded[item.id])continue;receipt.phase='images';await save();const form=new FormData();form.append('media',new File([item.bytes],'figure.'+(item.type==='image/png'?'png':'jpg'),{type:item.type}));const d=await wx(fetcher,'media/uploadimg',token,{method:'POST',body:form}),u=new URL(d.url);if(!['http:','https:'].includes(u.protocol)||!/(^|\.)qpic\.cn$/.test(u.hostname))throw Error('微信未返回有效正文图片地址。');u.protocol='https:';receipt.uploaded[item.id]=u.href;await save();if(incremental)return await pending();}
  if(!receipt.coverMediaId){receipt.phase='cover';await save();const form=new FormData();form.append('media',new File([input.cover.bytes],input.cover.type==='image/png'?'cover.png':'cover.jpg',{type:input.cover.type}));const material=await wx(fetcher,'material/add_material?type=image',token,{method:'POST',body:form});if(typeof material.media_id!=='string'||material.media_id.length>256)throw Error('微信未返回封面素材标识。');receipt.coverMediaId=material.media_id;await save();if(incremental)return await pending();}
  receipt.phase='content';await save();const html=content(input.blocks.map(b=>b.type==='image'?{...b,url:receipt.uploaded[b.url]}:b));receipt.phase='creating-draft';receipt.draftStartedAt=new Date().toISOString();await save();draftSent=true;
  const draft=await wx(fetcher,'draft/add',token,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({articles:[{article_type:'news',title:input.title,author:input.author,digest:input.digest,content:html,...(input.sourceURL?{content_source_url:input.sourceURL}:{}),thumb_media_id:receipt.coverMediaId,need_open_comment:0,only_fans_can_comment:0}]})});
  if(typeof draft.media_id!=='string'||draft.media_id.length>256)throw Error('微信未返回草稿标识。');Object.assign(receipt,{status:'completed',phase:'completed',mediaId:draft.media_id,leaseUntil:0});await save();return completed(receipt);
 }catch(e){if(receipt.mediaId)return completed(receipt,{receiptPending:true});const uncertain=draftSent&&!e.wechatCode;receipt.status=uncertain?'uncertain':'failed';receipt.leaseUntil=0;receipt.error={message:e.message||'微信导入未完成。',code:e.wechatCode?'WECHAT_'+e.wechatCode:'WECHAT_IMPORT_FAILED',phase:receipt.phase,at:new Date().toISOString()};try{await save();}catch{}
  let publication;
  if(uncertain&&input.paper&&onUncertain){try{publication=await onUncertain(input.paper);}catch{}}
  return reply({requestId:input.requestId,publication,error:{code:uncertain?'WECHAT_IMPORT_UNCERTAIN':receipt.error.code,message:phaseName(receipt.phase)+'失败：'+receipt.error.message+(uncertain?' 请核对草稿箱后再决定是否重试。':' 尚未创建草稿，可重试；已完成的图片上传会复用。'),phase:receipt.phase,safeRetry:!uncertain,canCheckDraft:uncertain}},502);
 }
}
