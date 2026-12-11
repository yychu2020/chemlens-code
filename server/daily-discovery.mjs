import {recentReviewDays,dailyThreshold,isDailyThreshold} from '../daily-review.js';
import {tagDiscoveryReviewDate} from './workspace-records.mjs';
import {ensureSearchReport,recordSearchPage,progressSearchReport} from './discovery-reports.mjs';
import {crossrefPage} from './crossref-source.mjs';
import {DISCOVERY_BATCH_SIZE,DISCOVERY_JOURNALS,DISCOVERY_PROFILE,crossrefEntry} from '../paper-discovery.js';
import {handlePaperDiscovery} from './paper-discovery.mjs';
const reply=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const read=async(b,k)=>{const o=await b.get(k);return o?{value:await o.json(),etag:o.httpEtag||o.etag}:null;};
const put=(b,k,v,onlyIf)=>b.put(k,JSON.stringify(v),{httpMetadata:{contentType:'application/json'},...(onlyIf?{onlyIf}:{})});
const day=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
export function dailyWindow(mode='auto',now=Date.now()){
 const date=day(now),scheduled=Date.parse(date+'T09:00:00+08:00');
 const end=mode==='auto'&&now>=scheduled?scheduled:now;
 const start=mode==='today'?Date.parse(date+'T00:00:00+08:00'):end-86400000;
 return {date,from:new Date(start).toISOString().slice(0,19),until:new Date(end).toISOString().slice(0,19)};
}
export function reviewScreeningWindow(date,now=Date.now()){if(!recentReviewDays(day(now)).includes(date))throw Error('请选择最近7天内的日期。');return {date,from:new Date(Date.parse(date+'T00:00:00+08:00')).toISOString().slice(0,19),until:new Date(Math.min(now,Date.parse(date+'T00:00:00+08:00')+86400000-1000)).toISOString().slice(0,19)};}
const reportStart=job=>job.mode==='review'?job.date:day(Date.parse(job.from+'Z'));
const summary=j=>j?{id:j.id,mode:j.mode,date:j.date,from:j.from,until:j.until,threshold:dailyThreshold(j.threshold),status:j.status,retrieved:Array.isArray(j.seen)?j.seen.length:null,screened:j.screened,saved:j.saved,journalsDone:j.journalIndex,journalsTotal:DISCOVERY_JOURNALS.length,currentJournal:DISCOVERY_JOURNALS[j.journalIndex]?.name||'',error:j.error||'',updatedAt:j.updatedAt}:null;
const reviewKey=(root,date)=>root+'review-'+date+'.json';
const selectionKey=root=>root+'review-selection.json';
const canContinueReview=(job,selection)=>job?.id&&job.status!=='completed'&&
 (job.selectionId===selection.id||dailyThreshold(job.threshold)===dailyThreshold(selection.threshold));

async function reviewStatus(bucket,root,now){
 const allowed=recentReviewDays(day(now));
 const selection=(await read(bucket,selectionKey(root)))?.value;
 const selected=selection?.dates.filter(date=>allowed.includes(date)) || allowed;
 const rows=await Promise.all([...selected].sort().map(async date=>({date,job:(await read(bucket,reviewKey(root,date)))?.value})));
 const counts=items=>({...(items.length&&items.every(({job})=>Array.isArray(job?.seen))?{retrieved:items.reduce((n,{job})=>n+job.seen.length,0)}:{}),screened:items.reduce((total,{job})=>total+(job?.screened||0),0),
  saved:items.reduce((total,{job})=>total+(job?.saved||0),0)});
 if(!selection){
  const incomplete=rows.filter(({job})=>['running','paused'].includes(job?.status));
  const pending=incomplete.map(({date,job})=>({date,jobId:job.id}));
  return pending.length?{dates:pending.map(p=>p.date),pending,completed:0,...counts(incomplete)}:null;
 }
 const pending=rows.filter(({job})=>job?.status!=='completed'||job.selectionId!==selection.id).map(({date,job})=>
  ({date,selectionId:selection.id,...(canContinueReview(job,selection)?{jobId:job.id}:{})}));
 const started=rows.filter(({job})=>job&&(job.selectionId===selection.id||canContinueReview(job,selection)));
 return selected.length?{dates:selected,pending,completed:selected.length-pending.length,id:selection.id,
  threshold:dailyThreshold(selection.threshold),...counts(started)}:null;
}

export async function handleDailyDiscovery(request,env,bucket,scope,{allowed,call,fetchMetadata=fetch,now=Date.now()}){
 const url=new URL(request.url),root=`private/${scope}/daily-discovery/`,action=url.pathname.split('/').pop();
 if(!allowed)return reply({error:{message:'每日筛选仅管理员可运行。'}},403);
 const current=await read(bucket,root+'settings.json');
 const settings=current?.value||{enabled:true,profile:DISCOVERY_PROFILE};
 const threshold=dailyThreshold(settings.threshold);
 if(action==='status'&&request.method==='GET')return reply({settings:{...settings,threshold,journals:DISCOVERY_JOURNALS.length},automatic:summary((await read(bucket,root+'auto.json'))?.value),today:summary((await read(bucket,root+'today.json'))?.value),review:await reviewStatus(bucket,root,now)});
 if(action==='settings'&&request.method==='PATCH'){
  const v=await request.json().catch(()=>null);
  if(typeof v?.profile!=='string'||v.profile.trim().length<10||v.profile.length>2000)return reply({error:{message:'请填写10–2000字的研究方向。'}},400);
  const conflict=()=>reply({error:{message:'筛选设置已变更，请重新生成草案。'}},409);
  if(v.previous!==settings.profile)return conflict();
  const condition=new Headers(current?{'If-Match':current.etag}:{'If-None-Match':'*'});
  if(await put(bucket,root+'settings.json',{...settings,profile:v.profile.trim()},condition)===null)return conflict();
  return reply({saved:true});
 }
 if(action==='settings'&&request.method==='PUT'){
  const v=await request.json().catch(()=>null);
  if(typeof v?.enabled!=='boolean'||typeof v.profile!=='string'||v.profile.trim().length<10||v.profile.length>2000)return reply({error:{message:'请填写10–2000字的研究方向。'}},400);
  if(v.threshold!==undefined&&!isDailyThreshold(v.threshold))return reply({error:{message:'收录分数线须为 0–10 的整数。'}},400);
  await put(bucket,root+'settings.json',{enabled:v.enabled,profile:v.profile.trim(),threshold:v.threshold??threshold});
  return reply({saved:true});
 }
 if(action==='review-selection'&&request.method==='PUT'){
  const value=await request.json().catch(()=>null),allowedDates=recentReviewDays(day(now));
  if(!Array.isArray(value?.dates)||!value.dates.length||value.dates.length>7||value.dates.some(date=>!allowedDates.includes(date)))return reply({error:{message:'请选择最近7天内的日期。'}},400);
  const dates=[...new Set(value.dates)].sort();
  await put(bucket,selectionKey(root),{id:crypto.randomUUID(),dates,profile:settings.profile,threshold});
  return reply({review:await reviewStatus(bucket,root,now)});
 }
 if(!['start','step'].includes(action)||request.method!=='POST')return reply({error:{message:'不支持的每日筛选操作。'}},405);
 const input=await request.json().catch(()=>({})),mode=input.mode==='review'?'review':input.mode==='today'?'today':'auto';let reviewWindow;if(mode==='review'){try{reviewWindow=reviewScreeningWindow(input.date,now);}catch(e){return reply({error:{message:e.message}},400);}}if(mode==='auto'&&!settings.enabled)return reply({disabled:true,status:'disabled'});
 const lockKey=root+'lock.json',oldLock=await read(bucket,lockKey);if(oldLock?.value.expires>now)return reply({busy:true,status:'running'});
 const lockId=crypto.randomUUID(),condition=oldLock?oldLock.etag?new Headers({'If-Match':oldLock.etag}):null:new Headers({'If-None-Match':'*'});if(oldLock&&!condition)return reply({error:{message:'暂时无法安全接续每日任务。'}},503);
 if(await put(bucket,lockKey,{id:lockId,expires:now+120000},condition)===null)return reply({busy:true,status:'running'});
 let job,key=mode==='review'?reviewKey(root,reviewWindow.date):root+mode+'.json';
 try{
  const selection=mode==='review'&&input.selectionId?(await read(bucket,selectionKey(root)))?.value:null;
  if(input.selectionId&&(selection?.id!==input.selectionId||!selection.dates.includes(reviewWindow.date)))return reply({error:{message:'所选日期已在其他页面更新，请刷新后继续。'}},409);
  job=(await read(bucket,key))?.value;
  if(input.jobId&&input.jobId!==job?.id)return reply({error:{message:'任务已切换，请刷新每日筛选状态。'}},409);
  const newReview=selection&&job&&job.selectionId!==selection.id&&!canContinueReview(job,selection);
  const restart=action==='start'&&!input.jobId&&(selection?newReview:job?.status==='completed');
  if(!job||mode==='auto'&&!input.jobId&&job.date!==day(now)||restart)job={...(reviewWindow||dailyWindow(mode,now)),id:crypto.randomUUID(),mode,windowRule:'publication-v1',reportEnabled:true,profile:selection?.profile||settings.profile,threshold:selection?dailyThreshold(selection.threshold):threshold,journalIndex:0,cursor:'*',pending:[],nextCursor:null,screened:0,saved:0,seen:[],batch:null,status:'running',error:'',updatedAt:new Date(now).toISOString()};
  job.threshold=dailyThreshold(job.threshold);
  if(job.windowRule!=='publication-v1'){job.windowRule='publication-v1';job.pending=[];job.batch=null;job.cursor='*';job.nextCursor=null;job.seen=[];if(job.journalIndex<DISCOVERY_JOURNALS.length)job.status='running';}
  const linked=selection&&job.selectionId!==selection.id;
  if(linked)job.selectionId=selection.id;
  const report=await ensureSearchReport(bucket,scope,{id:job.id,mode:job.mode==='review'?'manual':job.mode,window:{from:job.from,until:job.until},legacy:!job.reportEnabled,query:{from:reportStart(job),until:job.date,journals:DISCOVERY_JOURNALS.map(j=>j.issn),threshold:job.threshold,profile:job.profile}});job.reportEnabled=true;
  if(job.status==='completed'){await progressSearchReport(bucket,scope,job.id,{status:'completed'});if(linked)await put(bucket,key,job);return reply({job:summary(job)});}
  job.status='running';job.error='';await progressSearchReport(bucket,scope,job.id,{status:'running'});await put(bucket,key,job);
  if(!job.pending.length){
   const journal=DISCOVERY_JOURNALS[job.journalIndex];if(!journal){job.status='completed';await progressSearchReport(bucket,scope,job.id,{status:'completed'});await put(bucket,key,job);return reply({job:summary(job)});}
   const target=new URL('https://api.crossref.org/journals/'+journal.issn+'/works');target.search=new URLSearchParams({filter:job.mode==='review'?`type:journal-article,from-pub-date:${job.date},until-pub-date:${job.date}`:`type:journal-article,from-index-date:${job.from},until-index-date:${job.until},from-pub-date:${day(Date.parse(job.from+'Z'))},until-pub-date:${job.date}`,select:'DOI,title,abstract,author,published,published-online,published-print,issued,container-title',rows:'25',cursor:job.cursor,sort:'indexed',order:'asc'});
   const data=await crossrefPage(target,{fetcher:fetchMetadata});const fetched=data.items.map(x=>crossrefEntry(x,journal.issn)).filter(Boolean);await recordSearchPage(bucket,scope,job.id,journal.issn,fetched);if(job.mode==='review'||job.mode==='auto')await tagDiscoveryReviewDate(bucket,scope,fetched,job.date,job.threshold);const seen=new Set(job.seen);job.pending=data.items.map(x=>crossrefEntry(x,journal.issn)).filter(x=>x&&!seen.has(x.doi));for(const p of job.pending)seen.add(p.doi);job.seen=[...seen];job.nextCursor=data.items.length===25?data['next-cursor']||null:null;if(job.nextCursor===job.cursor)throw Error('更新源分页未前进，任务已暂停。');await put(bucket,key,job);
  }
  if(job.pending.length){
   const retry=report.failures?.[job.pending[0].doi]===true;
   job.batch??={id:crypto.randomUUID(),entries:job.pending.slice(0,retry?1:DISCOVERY_BATCH_SIZE),compact:retry};
   await put(bucket,key,job);
   const {id,entries,compact}=job.batch;
   const result=await handlePaperDiscovery(new Request(url.origin+'/api/discovery/score',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reportId:job.id,requestId:id,entries,profile:job.profile,threshold:job.threshold})}),env,bucket,scope,{allowed:true,call,compact});
   const data=await result.json();
   if(!result.ok)throw Error(data.error?.message||'评分尚未确认，保留当前批次以避免重复计费。');
   if(job.mode==='review'||job.mode==='auto')await tagDiscoveryReviewDate(bucket,scope,data.entries||[],job.date,job.threshold);
   const failed=(data.failedEntries||[]).map(({error,...paper})=>paper);
   job.screened+=data.screened;
   job.saved+=data.entries.length;
   job.pending.splice(0,entries.length,...failed);
   job.batch=null;
   if(failed.length&&(data.pause||compact)){
    throw Error(data.pause?'模型服务未完成评分，已保留断点，可继续补筛。':'单条补评分未返回有效分数，已保留断点，可继续补筛。');
   }
  }
  if(!job.pending.length){if(job.nextCursor){job.cursor=job.nextCursor;job.nextCursor=null;}else{await progressSearchReport(bucket,scope,job.id,{completed:{issn:DISCOVERY_JOURNALS[job.journalIndex].issn,from:day(Date.parse(job.from+'Z')),until:job.date}});job.journalIndex++;job.cursor='*';}if(job.journalIndex>=DISCOVERY_JOURNALS.length)job.status='completed';}
  job.updatedAt=new Date().toISOString();await progressSearchReport(bucket,scope,job.id,{status:job.status});await put(bucket,key,job);return reply({job:summary(job)});
 }catch(e){if(job){job.status='paused';job.error=e.message;await progressSearchReport(bucket,scope,job.id,{status:'paused',error:e.message}).catch(()=>{});job.updatedAt=new Date().toISOString();await put(bucket,key,job);}return reply({job:summary(job),error:{message:e.message}},502);}
 finally{const current=await read(bucket,lockKey);if(current?.value.id===lockId){if(bucket.delete)await bucket.delete(lockKey);else await put(bucket,lockKey,{id:lockId,expires:0});}}
}
