import {DEFAULT_DAILY_THRESHOLD,dailyThreshold} from '../daily-review.js';
import {excludeCollectedEntries} from './discovery-library.mjs';
import {enqueueOAPapers} from './oa-pipeline.mjs';
import {normalizeDOI} from '../paper-identity.js';
import {discoveryBackup,discoveryChineseTitle} from '../paper-discovery.js';
const response=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export const recordHash=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');
async function read(bucket,key){const v=await bucket.get(key);return v?await v.json():null;}
async function put(bucket,key,value){await bucket.put(key,JSON.stringify(value),{httpMetadata:{contentType:'application/json'}});}
export async function saveDiscoveryEntries(bucket,scope,entries,env={}){
 const valid=(await excludeCollectedEntries(discoveryBackup({version:1,entries,history:[]}).entries.filter(p=>p.score>=(p.retentionThreshold??8)),bucket,scope,env)).entries;
 for(let i=0;i<valid.length;i+=10)await Promise.all(valid.slice(i,i+10).map(async p=>{if(p.score<(p.retentionThreshold??8))return;const key=`private/${scope}/discovery-entries/${await recordHash(p.doi)}.json`,old=await read(bucket,key);p.titleZh=discoveryChineseTitle(p.titleZh)||discoveryChineseTitle(old?.titleZh)||discoveryChineseTitle(p.titleEn);p.collectedAt=old?old.collectedAt||old.retainedAt||'':p.collectedAt||p.retainedAt||new Date().toISOString();p.retainedAt=old?old.retainedAt||'':p.retainedAt||p.collectedAt;p.screeningDates=[...new Set([...(old?.screeningDates||[]),...(p.screeningDates||[])])].sort().slice(-14);if(old?.studyTypeEdited&&!p.studyTypeEdited){p.studyType=old.studyType;p.studyTypeEdited=true;}await put(bucket,key,p);}));
 await enqueueOAPapers(bucket,scope,valid);
 return valid;
}
export async function savedPaperDisplayTitle(bucket,scope,paper){const doi=normalizeDOI(paper.doi||paper.url),ids=[paper.id,...(doi?[doi]:[])],records=(await Promise.all(ids.map(async id=>read(bucket,`private/${scope}/paper-titles/${await recordHash(id)}.json`)))).filter(Boolean);return records.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0]?.displayTitle||'';}
export async function handleWorkspaceRecords(request,bucket,scope,env={}){
 const url=new URL(request.url),path=url.pathname;
 if(path==='/api/paper-titles'){
  const prefix=`private/${scope}/paper-titles/`;
  if(request.method==='GET'){const records=[];let cursor;do{const list=await bucket.list({prefix,limit:1000,...(cursor?{cursor}:{})});for(let i=0;i<list.objects.length;i+=10)records.push(...(await Promise.all(list.objects.slice(i,i+10).map(x=>read(bucket,x.key)))).filter(Boolean));cursor=list.truncated?list.cursor:null;}while(cursor);return response({records});}
  if(request.method==='PUT'){try{const raw=await request.text();if(raw.length>6000)throw Error('标题信息过长。');const v=JSON.parse(raw),paperId=String(v.paperId||''),doi=normalizeDOI(v.doi),displayTitle=String(v.displayTitle||'').trim();if(!paperId||paperId.length>160||!displayTitle||displayTitle.length>400||/[\u0000-\u001f]/.test(displayTitle))throw Error('请填写400字以内的文献标题。');const key=prefix+await recordHash(doi||paperId)+'.json',object=await bucket.get(key),old=object?await object.json():null;if((old?.updatedAt||'')!==String(v.expectedUpdatedAt||''))return response({error:{message:'标题已在其他页面更新，请刷新后再修改。'}},409);const record={paperId,doi,displayTitle,updatedAt:new Date().toISOString()},etag=object?.httpEtag||object?.etag,onlyIf=etag?new Headers({'If-Match':etag}):!object?new Headers({'If-None-Match':'*'}):undefined;const saved=await bucket.put(key,JSON.stringify(record),{httpMetadata:{contentType:'application/json'},...(onlyIf?{onlyIf}:{})});if(saved===null)return response({error:{message:'标题同时发生修改，请刷新后重试。'}},409);return response({saved:true,record});}catch(e){return response({error:{message:e.message||'标题未保存。'}},400);}}
  return response({error:{message:'不支持此标题操作。'}},405);
 }
 if(path==='/api/discovery/entries'){
  if(request.method==='GET'){const cursor=url.searchParams.get('cursor');if(cursor?.length>6000)return response({error:{message:'题录分页标识无效。'}},400);const list=await bucket.list({prefix:`private/${scope}/discovery-entries/`,limit:100,...(cursor?{cursor}:{})}),entries=[];for(let i=0;i<list.objects.length;i+=10)entries.push(...(await Promise.all(list.objects.slice(i,i+10).map(x=>read(bucket,x.key)))).filter(Boolean));const filtered=await excludeCollectedEntries(entries,bucket,scope,env);const {threshold}=await read(bucket,`private/${scope}/daily-discovery/settings.json`)||{};return response({...filtered,reviewEntries:entries.filter(p=>p.score>=dailyThreshold(threshold)),nextCursor:list.truncated?list.cursor:null});}
  if(request.method==='POST'){try{const raw=await request.text();if(raw.length>1000000)throw Error('请分批导入，每批最多100条。');const input=JSON.parse(raw);if(!Array.isArray(input.entries)||input.entries.length>100)throw Error('每批最多导入100条题录。');const entries=await saveDiscoveryEntries(bucket,scope,input.entries,env);return response({saved:entries.length,entries,excludedDOIs:input.entries.filter(p=>!entries.some(e=>e.doi===normalizeDOI(p.doi))).map(p=>normalizeDOI(p.doi))});}catch(e){return response({error:{message:e.message||'题录未保存。'}},400);}}
  return response({error:{message:'题录接口不支持此请求。'}},405);
 }
 if(path==='/api/discovery/session'){
  const key=`private/${scope}/discovery-current.json`;
  if(request.method==='GET')return response({session:await read(bucket,key)});
  if(request.method==='PUT'){try{const raw=await request.text();if(raw.length>1000000)throw Error('当前批次过大。');const session=JSON.parse(raw).session;if(session!==null&&(!session||session.version!==2||!Array.isArray(session.ranges)||session.ranges.length>200||!Array.isArray(session.retryEntries)||session.retryEntries.length>10000))throw Error('断点格式无效。');await put(bucket,key,session);return response({saved:true});}catch(e){return response({error:{message:e.message}},400);}}
  return response({error:{message:'断点接口不支持此请求。'}},405);
 }
 if(path==='/api/paper-publications'){
  const prefix=`private/${scope}/paper-publications/`;
  if(request.method==='GET'){const records=[];let cursor;do{const page=await bucket.list({prefix,limit:1000,...(cursor?{cursor}:{})});for(let i=0;i<page.objects.length;i+=10)records.push(...(await Promise.all(page.objects.slice(i,i+10).map(x=>read(bucket,x.key)))).filter(Boolean));cursor=page.truncated?page.cursor:null;}while(cursor);return response({records});}
  if(request.method==='PUT'){try{const raw=await request.text();if(raw.length>6000)throw Error('发表信息过长。');const v=JSON.parse(raw);if(typeof v.paperId!=='string'||!v.paperId||v.paperId.length>160||typeof v.published!=='boolean')throw Error('文献发表状态无效。');let link=String(v.url||'').trim();if(link){const u=new URL(link);if(u.protocol!=='https:'||u.hostname!=='mp.weixin.qq.com'||u.username||u.password||link.length>3000)throw Error('请填写 https://mp.weixin.qq.com/ 开头的公众号文章链接。');link=u.href;}const doi=normalizeDOI(v.doi),record={paperId:v.paperId,doi,published:v.published,url:link,updatedAt:new Date().toISOString()};await put(bucket,prefix+await recordHash(doi||v.paperId)+'.json',record);return response({record});}catch(e){return response({error:{message:e.message||'发表信息未保存。'}},400);}}
  return response({error:{message:'发表记录接口不支持此请求。'}},405);
 }
 return null;
}

export async function tagDiscoveryReviewDate(bucket,scope,entries,date,threshold=DEFAULT_DAILY_THRESHOLD){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('汇总日期无效。');
 for(let i=0;i<entries.length;i+=8)await Promise.all(entries.slice(i,i+8).map(async p=>{const doi=normalizeDOI(p.doi);if(!doi)return;const key=`private/${scope}/discovery-entries/${await recordHash(doi)}.json`;for(let n=0;n<5;n++){const object=await bucket.get(key);if(!object)return;const row=await object.json();if(row.score<threshold||row.screeningDates?.includes(date))return;const etag=object.httpEtag||object.etag,dates=[...new Set([...(row.screeningDates||[]),date])].sort().slice(-14);const saved=await bucket.put(key,JSON.stringify({...row,screeningDates:dates}),{httpMetadata:{contentType:'application/json'},...(etag?{onlyIf:new Headers({'If-Match':etag})}:{})});if(saved!==null)return;}throw Error('汇总结果同时更新，请继续原任务。');}));
}
