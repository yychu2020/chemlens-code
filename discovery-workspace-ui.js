import {createReportDelivery} from './report-delivery-ui.js';
import {createRecommendationFeedback} from './research-preferences-ui.js';
import {createSingleDiscoveryUI} from './discovery-single-ui.js';
import {createSearchReportUI} from './discovery-report-ui.js';
import {createDiscoveryTrends} from './discovery-trends-ui.js';
import {reportTime} from './discovery-report.js';
import {normalizeDOI} from './paper-identity.js';
import {reviewDay,recentReviewDays,reviewForDays,dailyThresholdLabel} from './daily-review.js';
import {articleHTML} from './article-export.js';
import {DISCOVERY_BATCH_SIZE,DISCOVERY_TRANSLATION_BATCH,discoveryChineseTitle,isDiscoveryCollected,newDiscoveryEntries,DISCOVERY_TYPES,DISCOVERY_SORTS,discoveryStudyType,sortDiscoveryEntries} from './paper-discovery.js';
import {createDailyDiscovery} from './daily-discovery-ui.js';
import {DISCOVERY_PROFILE,DISCOVERY_RULE,DISCOVERY_THRESHOLD,DISCOVERY_JOURNALS,discoveryJournal,validateDiscoveryQuery,dateDay,dayDate,highScoreEntries,discoveryBackup,discoveryCSV} from './paper-discovery.js';
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
export function discoveryPeriod(until,months){const d=new Date(until+'T00:00:00Z'),day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-months);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));return {from:dayDate(dateDay(d.toISOString().slice(0,10))+1),until};}
const defaults=()=>({from:dayDate(dateDay(today())-6),until:today(),journals:['2520-1158'],threshold:DISCOVERY_THRESHOLD,profile:DISCOVERY_PROFILE});
export function discoverySettings(local){const settings=validateDiscoveryQuery(local?.settings||defaults());if(local?.rule!==DISCOVERY_RULE&&settings.threshold===8)settings.threshold=DISCOVERY_THRESHOLD;return settings;}
export function discoverySession(job){if(!job||job.version!==2||!job.ranges?.length&&!job.retryEntries?.length&&!job.activeBatch)return null;if(job.rule===DISCOVERY_RULE)return job;const query=discoverySettings({rule:job.rule,settings:job.query});return {...job,id:crypto.randomUUID(),rule:DISCOVERY_RULE,query,ranges:query.journals.map(issn=>({issn,from:query.from,until:query.until,cursor:'',pending:null,nextCursor:null,offset:0})),retryEntries:[],done:0,kept:0,activeBatch:null};}
async function localData(namespace,value){const db=await new Promise((resolve,reject)=>{const q=indexedDB.open('chemlens-discovery-v1',1);q.onupgradeneeded=()=>q.result.createObjectStore('workspaces');q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(Error('浏览器缓存暂不可用。'));});try{return await new Promise((resolve,reject)=>{const tx=db.transaction('workspaces',value?'readwrite':'readonly'),q=value?tx.objectStore('workspaces').put(value,namespace):tx.objectStore('workspaces').get(namespace);let result;q.onsuccess=()=>result=q.result;tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(Error('浏览器缓存未保存。'));});}finally{db.close();}}
export function createPaperDiscovery({esc,scientificHTML,toast,download,getAccess,refresh,onUsage=()=>{},getLibrary=()=>[],onCount=()=>{},onReference=()=>{},onBatchReference=()=>{},modal,onAutoImport=()=>{},onReview=()=>{},getBibliography=p=>p,getPipeline=()=>null}){
 let tab='candidates',removeBelow=6,candidateBusy=false;
 let deferredRoot=null,deferredEvents=null;
 const selectedCandidates=new Set();
 let reviewDates=[reviewDay()],reviewBaseDay=reviewDay(),reviewExpanded=false;
 let data={version:1,rule:DISCOVERY_RULE,entries:[],reviewEntries:[],history:[],settings:defaults(),autoImportOA:false},namespace='',mode='',loaded=false,loading=false,cloudReady=false,busy=false,stop=false,progress='',query='',journal='',minScore=0,studyType='',sort='score-desc',oaFilter='',page=1,session=null;
 const daily=createDailyDiscovery({getAccess,getProfile:root=>root.querySelector('#discovery-form [name=profile]')?.value ?? data.settings.profile,refresh,toast,isOtherBusy:()=>busy,onComplete:async()=>{loaded=false;mode='';refresh();}});
 const canCloud=()=>{const a=getAccess();return a.authenticated&&a.online&&!a.staticReader;};
 async function api(path,options={}){const r=await fetch(path,{credentials:'same-origin',...options,signal:AbortSignal.timeout(65000)}),t=r.headers.get('Content-Type')||'';if(!t.includes('application/json'))throw Error(r.status===401?'请先登录网站。':'网站服务暂不可用。');const d=await r.json();if(d.event)onUsage(d.event);if(!r.ok){const e=Error(d.error?.message||'本批次未完成。');e.code=d.error?.code;e.status=r.status;throw e;}return d;}
 const editions=createReportDelivery({api,esc,modal,download,getAccess});
 const reports=createSearchReportUI({openReport:id=>editions.open(`report`,id),api,esc,download,toast,refresh,canAnalyze:()=>getAccess().aiEnabled});
 const trends=createDiscoveryTrends({api,esc,getAccess,refresh});
 const feedback=createRecommendationFeedback({api,esc,getAccess,refresh,toast,
  getProfile:async()=>(await api('/api/research-direction')).profile||data.settings.profile,
  adopt:async(profile,previous)=>{
   const current=namespace;
   if(getAccess().aiEnabled)await api('/api/discovery/daily/settings',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({profile,previous})});
   else await api('/api/research-direction',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({profile})});
   if(current!==namespace)return;
   data.settings={...data.settings,profile};await cache();
  },
 });
 const single=createSingleDiscoveryUI({api,esc,getAccess,refresh,
  getProfile:root=>root.querySelector('#discovery-form [name=profile]')?.value??data.settings.profile,
  onSaved:async entry=>{
   data.entries=[...data.entries.filter(p=>p.doi!==entry.doi),entry];
   await cache();
   if(entry.score>8)onAutoImport([entry]);
  },
 });
 let libraryExcludedDOIs=new Set(),translatingTitles=false;
 const displayEntries=()=>{
  const library=getLibrary();
  return data.entries.filter(p=>!libraryExcludedDOIs.has(normalizeDOI(p.doi))&&!isDiscoveryCollected(p,library));
 };
 const missingChineseTitles=()=>[...new Map([...data.reviewEntries,...data.entries].map(p=>[p.doi,p])).values()]
  .filter(p=>p.titleEn&&!discoveryChineseTitle(p.titleZh)&&!discoveryChineseTitle(p.titleEn));
 function translationButton(){
  const {aiEnabled,aiProvider}=getAccess();
  if(!cloudReady||!aiEnabled||aiProvider!=='zhipu')return '';
  const count=missingChineseTitles().length;
  if(!count&&!translatingTitles)return '';
  return '<button class="button secondary" data-discovery-translate'+(translatingTitles?' disabled':'')+'>'+
   (translatingTitles?'正在补译标题…':'补译中文标题（'+count+'）')+'</button>';
 }
 async function translateTitles(){
  if(translatingTitles||!cloudReady)return;
  const owner=getAccess().userStorageKey,missing=missingChineseTitles();
  if(!missing.length)return;
  translatingTitles=true;
  refresh();
  let completed=0;
  try{
   for(let i=0;i<missing.length;i+=DISCOVERY_TRANSLATION_BATCH){
    if(getAccess().userStorageKey!==owner)return;
    const dois=missing.slice(i,i+DISCOVERY_TRANSLATION_BATCH).map(p=>p.doi);
    const result=await api('/api/discovery/translate-titles',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({dois})});
    if(getAccess().userStorageKey!==owner)return;
    const updates=new Map(result.updated.map(p=>[p.doi,p.titleZh]));
    for(const entry of [...data.entries,...data.reviewEntries]){
     if(updates.has(entry.doi))entry.titleZh=updates.get(entry.doi);
    }
    completed+=updates.size;
    await cache();
    refresh();
   }
   const remaining=missingChineseTitles().length;
   toast('已补译 '+completed+' 条中文标题'+(remaining?'，'+remaining+' 条仍待补译。':'。'));
  }catch(error){toast(error.message);}
  finally{translatingTitles=false;refresh();}
 }
 const notifyCount=()=>onCount(new Set(displayEntries().map(p=>p.doi)).size);
 const cache=()=>{notifyCount();return localData(namespace,{...data,history:[]}).catch(()=>{});};
 async function saveSession(){if(cloudReady)await api('/api/discovery/session',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({session})});}
 async function uploadEntries(entries){for(let i=0;i<entries.length;i+=50){const d=await api('/api/discovery/entries',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entries:entries.slice(i,i+50)})});for(const doi of d.excludedDOIs||[])libraryExcludedDOIs.add(normalizeDOI(doi));}}
 function activate(){const a=getAccess(),key=a.userStorageKey||'anonymous',nextMode=canCloud()?'website':'cache';if(namespace===key&&mode===nextMode&&(loaded||loading))return;if(busy)return;if(namespace!==key){trends.reset();editions.reset();}namespace=key;data.reviewEntries=[];selectedCandidates.clear();reports.reset();libraryExcludedDOIs=new Set();mode=nextMode;loaded=false;loading=true;cloudReady=false;
  (async()=>{const local=await localData(key).catch(()=>null);if(namespace!==key)return;let old=[];if(local){data.autoImportOA=local.autoImportOA===true;old=discoveryBackup({...local,history:[]}).entries;data.reviewEntries=discoveryBackup({version:1,entries:local.reviewEntries||[],history:[]}).entries;try{data.settings=discoverySettings(local);}catch{data.settings=defaults();}}data.entries=old;notifyCount();
   if(canCloud()){const profile=(await api('/api/research-direction')).profile;if(namespace!==key)return;if(profile)data.settings.profile=profile;const website=[],reviewEntries=[];let cursor='',seen=new Set();do{const d=await api('/api/discovery/entries'+(cursor?'?'+new URLSearchParams({cursor}):''));website.push(...d.entries);reviewEntries.push(...(d.reviewEntries||d.entries.filter(p=>p.score>8)));for(const doi of d.excludedDOIs||[])libraryExcludedDOIs.add(normalizeDOI(doi));cursor=d.nextCursor||'';if(cursor&&seen.has(cursor))throw Error('网站题录分页异常，请刷新。');if(cursor)seen.add(cursor);}while(cursor);const ids=new Set(website.map(p=>p.doi)),missing=old.filter(p=>!ids.has(p.doi)&&!libraryExcludedDOIs.has(normalizeDOI(p.doi))&&!isDiscoveryCollected(p,getLibrary()));if(missing.length)await uploadEntries(missing);data.entries=[...website,...missing];data.reviewEntries=reviewEntries;onAutoImport(website.filter(p=>!old.some(x=>x.doi===p.doi)&&!isDiscoveryCollected(p,getLibrary())));const job=(await api('/api/discovery/session')).session;session=discoverySession(job);cloudReady=true;if(job&&job.rule!==DISCOVERY_RULE){progress='已切换为宽松相关筛选；继续任务将按新规则重新检查完整范围，已保存题录会保留。';await saveSession();}if(missing.length)progress=`已将 ${missing.length} 条旧浏览器题录迁移到网站。`;await cache();}loaded=true;
  })().catch(e=>{loaded=true;progress=e.message+' 当前显示浏览器缓存，尚未确认网站保存。';}).finally(()=>{loading=false;notifyCount();refresh();});
 }
 function readForm(root){const f=root.querySelector('#discovery-form');return validateDiscoveryQuery({from:f.elements.from.value,until:f.elements.until.value,journals:[...f.querySelectorAll('[name=journals]:checked')].map(x=>x.value),threshold:f.elements.threshold.value,profile:f.elements.profile.value});}
 function isEditing(root,control){
  if(!control?.matches||!root.contains(control))return false;
  if(tab==='feedback')return control.matches('[data-feedback-profile]');
  if(tab==='trends')return control.matches('.trend-filters :is(input,select)');
  if(tab!=='candidates')return false;
  return control.matches('#discovery-query, #discovery-results select')||
   !busy&&control.matches('#discovery-form :is(input,textarea,select)');
 }
 function clearDeferredRefresh(){deferredEvents?.abort();deferredEvents=null;deferredRoot=null;}
 function deferRefresh(root){
  if(!isEditing(root,root.ownerDocument.activeElement)){clearDeferredRefresh();return false;}
  if(deferredRoot===root)return true;
  clearDeferredRefresh();
  deferredRoot=root;deferredEvents=new AbortController();
  const {signal}=deferredEvents;
  root.addEventListener('focusout',event=>{
   if(isEditing(root,event.relatedTarget))return;
   const resume=()=>setTimeout(()=>{
    if(signal.aborted||isEditing(root,root.ownerDocument.activeElement))return;
    clearDeferredRefresh();
    if(root.isConnected)refresh();
   },0);
   // A pointer can move focus before its click reaches a nearby button.
   if(event.relatedTarget?.matches?.(':active')){
    const options={once:true,capture:true,signal};
    root.ownerDocument.addEventListener('pointerup',resume,options);
    root.ownerDocument.addEventListener('pointercancel',resume,options);
   }else resume();
  },{signal});
  return true;
 }
 function candidateActions(entries){
  if(!cloudReady)return '';
  const selected=displayEntries().filter(p=>selectedCandidates.has(p.doi)).length;
  return `<div class="discovery-candidate-actions action-row">
   <label><input type="checkbox" id="discovery-select-candidate-page" ${!entries.length||candidateBusy?'disabled':''} ${entries.length&&entries.every(p=>selectedCandidates.has(p.doi))?'checked':''}> 全选本页</label>
   <span class="helper" role="status">已选 ${selected} 篇</span>
   <button class="button secondary" data-candidate-action="import" ${!selected||candidateBusy?'disabled':''}>批量导入文献库</button>
   <button class="button danger" data-candidate-action="dismiss" ${!selected||candidateBusy?'disabled':''}>批量移出候选</button>
   <label class="library-tool-field">分数低于 <select id="discovery-remove-threshold" class="select" ${candidateBusy?'disabled':''}>
    ${Array.from({length:10},(_,index)=>index+1).map(score=>`<option value="${score}" ${removeBelow===score?'selected':''}>${score} 分</option>`).join('')}
   </select></label>
   <button class="button danger" data-candidate-action="below" ${candidateBusy?'disabled':''}>移出低分候选</button>
  </div>`;
 }
 function confirmDismiss(entries){
  if(candidateBusy||!entries.length){if(!entries.length)toast('没有符合条件的候选。');return;}
  const owner=getAccess().userStorageKey;
  modal('移出候选题录',`<p>将 ${entries.length} 篇文献移出当前账号的候选列表。已保存的文献和检索报告仍可查阅。</p>
   <div class="dialog-footer"><button class="button secondary" data-action="close">取消</button><button class="button danger" id="confirm-dismiss-candidates">确认移出</button></div>`,{kind:'dismiss-candidates'});
  const button=document.querySelector('#confirm-dismiss-candidates');
  button.onclick=async()=>{
   if(candidateBusy||getAccess().userStorageKey!==owner)return;
   candidateBusy=true;button.disabled=true;let count=0;
   const dois=[...new Set(entries.map(p=>p.doi))];
   try{
    for(let i=0;i<dois.length;i+=100){
     if(getAccess().userStorageKey!==owner)return;
     const {dismissed}=await api('/api/discovery/entries',{method:'PATCH',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({dois:dois.slice(i,i+100)})});
     if(getAccess().userStorageKey!==owner)return;
     for(const doi of dismissed){libraryExcludedDOIs.add(doi);selectedCandidates.delete(doi);count++;}
     data.entries=data.entries.filter(p=>!libraryExcludedDOIs.has(p.doi));
     await cache();
    }
    if(button.isConnected)document.querySelector('#modal [data-action=close]')?.click();
    toast(`已移出 ${count} 篇候选。`);
   }catch(error){toast((count?'已移出 '+count+' 篇。':'')+error.message);}
   finally{candidateBusy=false;refresh();if(button.isConnected)button.disabled=false;}
  };
 }
 function entriesFiltersHTML(){const journals=[...new Set(data.entries.map(p=>p.journal))].sort();return `<div class="discovery-results-tools"><label><span>检索已保存题录</span><input id="discovery-query" class="input" type="search" value="${esc(query)}" placeholder="标题、DOI、评分理由"></label><label><span>期刊</span><select class="select" id="discovery-saved-journal"><option value="">全部期刊</option>${journals.map(j=>`<option value="${esc(j)}" ${journal===j?'selected':''}>${esc(j)}</option>`).join('')}</select></label><label><span>显示分数</span><select class="select" id="discovery-saved-score">${[0,4,5,6,7,8,9,10].map(n=>`<option value="${n}" ${minScore===n?'selected':''}>${n?n+'分及以上':'全部已收录'}</option>`).join('')}</select></label><label><span>文章类型</span><select class="select" id="discovery-saved-type"><option value="">全部类型</option>${DISCOVERY_TYPES.map(t=>`<option value="${t}" ${studyType===t?'selected':''}>${t==='纯计算'?'计算文章':t==='实验'?'实验文章':t} · ${displayEntries().filter(p=>discoveryStudyType(p)===t).length}</option>`).join('')}</select></label><label><span>开放获取</span><select class="select" id="discovery-oa-filter"><option value="">全部获取方式</option><option value="oa" ${oaFilter==='oa'?'selected':''}>OA 开放获取</option><option value="closed" ${oaFilter==='closed'?'selected':''}>非 OA</option><option value="unknown" ${oaFilter==='unknown'?'selected':''}>待查询</option></select></label><label><span>排序方式</span><select class="select" id="discovery-saved-sort">${Object.entries(DISCOVERY_SORTS).map(([value,label])=>`<option value="${value}" ${sort===value?'selected':''}>${label}</option>`).join('')}</select></label></div><p class="helper">实验文章可包含计算；分类按题名与摘要初筛，可逐篇修改。</p>`;}
 function entriesHTML(){const all=sortDiscoveryEntries(displayEntries().map(p=>getBibliography(p)).filter(p=>(!oaFilter||(oaFilter==='oa'?p.isOA===true:oaFilter==='closed'?p.isOA===false:p.isOA==null))&&(!studyType||discoveryStudyType(p)===studyType)&&(!journal||p.journal===journal)&&p.score>=minScore&&(!query||[p.titleZh,p.titleEn,p.reason,p.doi,p.journal].join(' ').toLowerCase().includes(query.toLowerCase()))),sort),pages=Math.max(1,Math.ceil(all.length/50));page=Math.min(page,pages);const entries=all.slice((page-1)*50,page*50);return `<p class="discovery-result-count">${all.length} 条 · ${DISCOVERY_SORTS[sort]} · 每页50条 · 同一 DOI 只保留一条</p>${candidateActions(entries)}<div class="discovery-entries">${entries.length?entries.map(p=>{const existing=getLibrary().find(x=>String(x.doi||'').toLowerCase()===p.doi);return `<article class="discovery-entry" data-discovery-doi="${esc(p.doi)}"><div class="discovery-entry-top">${cloudReady?`<input type="checkbox" data-discovery-candidate="${esc(p.doi)}" aria-label="选择 ${esc(p.titleZh||p.titleEn)}" ${selectedCandidates.has(p.doi)?'checked':''} ${candidateBusy?'disabled':''}>`:''}<span class="discovery-score">${p.score}<small>/10</small></span><span class="oa-badge ${p.isOA===true?'oa-open':'oa-unknown'}">${p.isOA===true?'OA':p.isOA===false?'非 OA':'OA待查询'}</span><span class="discovery-entry-source">${esc(p.journal)} · ${esc(p.publishedDate||'日期未提供')}</span><span class="discovery-evidence">${p.evidence==='title-only'?'仅据标题初筛':'题名与摘要初筛'}</span></div><h3>${scientificHTML(p.titleZh||p.titleEn)}</h3><p class="discovery-english">${scientificHTML(p.titleEn)}</p><p class="helper">收录时间：${esc(reportTime(p.collectedAt||p.retainedAt))}</p><p class="discovery-authors">${esc((p.authors||[]).join(' · '))}</p><p class="discovery-reason">${esc(p.reason)}</p>${cloudReady?feedback.buttons(p):''}<label class="discovery-type-editor"><span>${p.studyTypeEdited?'已手动分类':'文章类型初筛'}</span><select class="select" data-discovery-type="${esc(p.doi)}" ${!cloudReady?'disabled':''}>${DISCOVERY_TYPES.map(t=>`<option value="${t}" ${discoveryStudyType(p)===t?'selected':''}>${t==='纯计算'?'计算文章':t==='实验'?'实验文章':t}</option>`).join('')}</select></label><div class="discovery-entry-bottom"><span>DOI: ${esc(p.doi)}${p.manualAdded?' · 手动收录':''}</span><div>${existing?`<a class="button secondary" href="#papers?paper=${encodeURIComponent(existing.id)}&from=discovery" data-paper-route>已在文献库</a>`:''}${!existing&&getAccess().authenticated?`<button class="button secondary" data-reference-auto="${esc(p.doi)}">一键转存</button>`:''}<button class="button secondary" data-reference-import="${esc(p.doi)}">原文选项</button><button class="button secondary" data-discovery-copy="${esc(p.doi)}">复制 DOI</button><a class="button primary" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">打开原文，自行下载</a>${cloudReady?`<button class="button ghost" data-dismiss-candidate="${esc(p.doi)}" ${candidateBusy?'disabled':''}>移出候选</button>`:''}</div></div></article>`;}).join(''):'<div class="discovery-empty"><h3>高分题录从这里积累</h3><p>按期刊与日期分批筛选，达到门槛的题录会自动保存到网站。</p></div>'}</div>${pages>1?`<nav class="discovery-pagination"><button class="button secondary" data-discovery-page="${page-1}" ${page===1?'disabled':''}>上一页</button><span>第 ${page} / ${pages} 页</span><button class="button secondary" data-discovery-page="${page+1}" ${page===pages?'disabled':''}>下一页</button></nav>`:''}`;}
 function selectedReview(){const current=reviewDay();if(current!==reviewBaseDay){if(reviewDates.length===1&&reviewDates[0]===reviewBaseDay)reviewDates=[current];reviewDates=reviewDates.filter(d=>recentReviewDays(current).includes(d));reviewBaseDay=current;}return reviewForDays([...new Map([...data.reviewEntries,...data.entries].map(p=>[p.doi,p])).values()],reviewDates,{today:current,threshold:daily.threshold()});}
 function reviewHTML() {
  const review=selectedReview(), pipeline=daily.backgroundOA()||getPipeline(), date=reviewDay(), disabled=daily.isBusy()?'disabled':'';
  const best=review.recommendation;
  return `<section class="panel daily-review-panel" aria-labelledby="daily-review-heading">
   <div class="section-header daily-review-title">
    <h2 class="section-title" id="daily-review-heading">每日高分收录与日报</h2>
    <span class="category-pill">全部 ${DISCOVERY_JOURNALS.length} 本期刊 · ${dailyThresholdLabel(daily.threshold())}</span>
   </div>
   ${daily.settingsHTML()}
   <div class="review-date-picker" role="group" aria-label="筛选日期">
    <span class="review-date-label">最近 7 天（可多选）</span>
    <div class="review-day-choices">${recentReviewDays(date).map(day=>`<label><input type="checkbox" data-review-day="${day}" ${reviewDates.includes(day)?'checked':''} ${disabled}> ${day===date?'今天 · ':''}${day.slice(5)}</label>`).join('')}</div>
    <div class="action-row">
     ${[[1,'今天'],[3,'近3天'],[7,'近7天'],[0,'清空日期']].map(([days,label])=>`<button class="button ${days?'secondary':'ghost'}" type="button" data-review-days="${days}" ${disabled}>${label}</button>`).join('')}
    </div>
   </div>
   <div class="daily-review-progress">${daily.controlsHTML(reviewDates)}
    ${pipeline?`<p class="oa-pipeline-status" role="status">OA 自动入库 · 已完成 ${pipeline.imported||0} 篇 · 处理中 ${pipeline.pending||0} 篇${pipeline.needsAttention?' · '+pipeline.needsAttention+' 篇需检查原文入口':''}${pipeline.error?' · '+esc(pipeline.error):''}</p>`:''}</div>
   ${best?`<div class="daily-reading-pick"><strong>${review.dates.length===1?'当日荐读':'所选日期荐读'}</strong>
    <a href="https://doi.org/${esc(best.paper.doi)}" target="_blank" rel="noopener noreferrer">${esc(best.paper.titleZh||best.paper.titleEn)}</a>${cloudReady?feedback.buttons(best.paper):''}
    <span class="helper">${esc(best.paper.journal)} · 综合 ${best.score}/10 · 期刊优先级 ${best.quality}/10 与相关性 ${best.relevance}/10 各占 50%</span>
   </div>`:''}
   <div class="daily-edition-action"><button class="button secondary" type="button" data-daily-full>全部文献、下载与发送邮箱</button></div>
   <details class="daily-review-report" ${reviewExpanded?'open':''}>
    <summary><strong>${esc(review.dates.length ? review.title : '日报预览')}</strong> <span class="helper">${review.papers.length} 篇达标文献</span></summary>
    <div class="section-header daily-review-actions">
     <p class="helper">按北京时间收录或补筛日期统计 · 已入库文献仍参与汇总</p>
     <button class="button primary" type="button" data-daily-review-export ${!review.papers.length||!getAccess().authenticated?'disabled':''}>导出到公众号</button>
    </div>
    <div class="daily-review-content">${articleHTML(review.blocks.slice(1).filter(block=>!['当日荐读','所选日期荐读'].includes(block.label)))}</div>
   </details>
  </section>`;
 }
 function render(){activate();const a=getAccess(),s=data.settings;return `<header class="discovery-heading"><div><h1>高分文献发现</h1><p>发现值得读的论文，题录随账号保存。</p></div><span class="discovery-local-label">${cloudReady?'网站题录库 · 已连接':a.staticReader?'到工作台登录使用网站题录库':loading?'正在连接网站题录库…':'网站暂未连接'}</span></header><div class="discovery-tabs" role="group" aria-label="高分文献发现栏目">
   ${[['candidates','文献候选'],['reports','文献报告'],['weekly','每周正刊分析'],['trends','研究热点趋势'],['feedback','反馈与漏检抽查']].map(([id,label])=>`<button type="button" class="button ${id===tab?'primary':'secondary'}" data-discovery-tab="${id}" aria-pressed="${id===tab}">${label}</button>`).join('')}</div>
   ${tab==='weekly'?editions.weeklyPanel():tab==='feedback'?(cloudReady?feedback.panel():'<p class="hint">请登录研图并连接个人题录库。</p>'):tab==='reports'?reports.render(cloudReady,{standalone:true}):tab==='trends'?trends.render(cloudReady):`<div class="discovery-summary"><div><strong>${displayEntries().length}</strong><span>已保存高分题录</span></div><div><strong>${session?.done||0}</strong><span>当前任务已处理</span></div><div><strong>≥${s.threshold}</strong><span>收录门槛 / 10</span></div></div>${single.render(cloudReady)}${reviewHTML()}<section class="discovery-search-panel"><div class="discovery-panel-title"><h2>按期刊与时间发现文献</h2><span>按研究方向评分 · 达标自动保存</span></div><form id="discovery-form"><fieldset ${busy||!loaded?'disabled':''}><div class="discovery-form-grid"><div class="discovery-journals"><span class="discovery-field-label">期刊（可多选）</span><div class="discovery-journal-options" data-adaptive-scroll>${DISCOVERY_JOURNALS.map(j=>`<label><input type="checkbox" name="journals" value="${j.issn}" ${s.journals.includes(j.issn)?'checked':''}><span>${esc(j.name)}</span></label>`).join('')}</div><div class="discovery-presets"><button class="button secondary" type="button" data-discovery-select="all">全选</button><button class="button secondary" type="button" data-discovery-select="none">清空</button></div></div><div class="discovery-range"><div class="discovery-dates"><label><span>开始日期</span><input class="input" name="from" type="date" value="${s.from}" required></label><label><span>结束日期</span><input class="input" name="until" type="date" value="${s.until}" required></label></div><div class="discovery-presets">${[1,7,14,31].map(n=>`<button class="button secondary" type="button" data-discovery-days="${n}">${n===1?'今天':'最近'+n+'天'}</button>`).join('')}<button class="button secondary" type="button" data-discovery-months="6">半年</button><button class="button secondary" type="button" data-discovery-months="12">一年</button></div><label class="discovery-threshold"><span>相关性收录门槛</span><input class="input" name="threshold" type="number" min="0" max="10" step="1" value="${s.threshold}"><small>/ 10 分</small></label><label><span>我的研究方向</span><textarea class="textarea" name="profile" maxlength="2000" rows="4">${esc(s.profile)}</textarea></label><div class="action-row"><button type="button" class="button primary" data-direction-save>保存研究方向</button><button type="button" class="button secondary" data-direction-reset>恢复初始方向</button></div></div></div><p class="discovery-auto-oa">9–10分文献自动查询OA；可获取的OA原文会自动转存、解读并进入文献库。</p><p class="discovery-scoring-note">检索到的题录会逐篇评分；符合研究方向且达到收录门槛的文献会自动保存。</p><div class="discovery-submit-row">${a.staticReader?'<a class="button primary" href="https://chemlens.example.test/#discovery" target="_blank" rel="noopener noreferrer">到工作台检索与评分</a>':!a.authenticated?'<a class="button primary" href="/signin-with-chatgpt?return_to=%2F%23discovery">登录后检索与评分</a>':`<button class="button primary" type="submit" ${!cloudReady||!a.aiEnabled?'disabled':''}>开始检索并评分</button>`}<p>题录按账号保存；9–10分OA文献自动转存PDF。AI评分沿用管理员权限。</p></div></fieldset></form>${session&&!busy?`<div class="discovery-resume"><span>当前检索已处理 ${session.done||0} 条 · 还剩 ${session.ranges?.length||0} 个检索范围${session.retryEntries?.length?' · '+session.retryEntries.length+' 条待补评分':''}。</span><button class="button primary" data-discovery-resume ${!cloudReady?'disabled':''}>核对并接续任务</button><button class="button secondary" data-discovery-finish>结束本次检索</button></div>`:''}${busy||progress?`<div class="discovery-progress" role="status" aria-live="polite"><span>${esc(progress)}</span>${busy?`<button class="button secondary" data-discovery-stop ${stop?'disabled':''}>${stop?'正在保存当前批次':'暂停'}</button>`:''}</div>`:''}</section><section class="discovery-local-panel"><div class="discovery-local-toolbar"><h2>高分题录</h2><div class="discovery-export-tools"><button class="button secondary" data-discovery-refresh ${busy?'disabled':''}>刷新网站题录</button>${translationButton()}<button class="button secondary" data-discovery-export="json">导出备份</button><button class="button secondary" data-discovery-export="csv" ${data.entries.length?'':'disabled'}>导出 CSV</button>${!a.staticReader?`<label class="button secondary discovery-import-label">导入备份<input type="file" accept=".json,application/json" id="discovery-import" ${!cloudReady||busy?'disabled':''}></label>`:''}</div></div><div id="discovery-results">${entriesFiltersHTML()}<div id="discovery-result-list">${entriesHTML()}</div></div></section><footer class="discovery-footer"><p>评分表示研究方向相关性，4–5分有可借鉴之处，6–7分有明确关联，8–10分高度相关；缺少摘要时会标明仅据标题初筛。</p><p>已在文献库或高分题录中收录的论文会自动排除。题录按账号保存在网站，同一账号可跨电脑查看；仅保留当前任务断点，检索范围与方向统计另存为检索报告。GitHub阅读版请跳转工作台登录使用此功能。</p></footer>`}`;}
 async function reportProgress(value){if(session)await api('/api/discovery/reports/'+session.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});}
 async function checkpoint(){await cache();await saveSession();}
 const range=(issn,from,until)=>({issn,from,until,cursor:'',pending:null,nextCursor:null,offset:0});
 async function run(root,resume=false){if(busy||daily.isBusy()||!cloudReady||!getAccess().aiEnabled)return;let q;try{q=resume?validateDiscoveryQuery(session.query):readForm(root);}catch(e){toast(e.message);return;}if(!resume){if(session?.reportEnabled){try{await reportProgress({status:'ended'});}catch(e){toast(e.message);return;}}data.settings=q;session={version:2,rule:DISCOVERY_RULE,id:crypto.randomUUID(),query:q,ranges:q.journals.map(j=>range(j,q.from,q.until)),retryEntries:[],done:0,kept:0,reportEnabled:true,reportRanges:[],activeBatch:null};}else if(session.retryEntries.length&&!session.activeBatch){session.ranges.unshift({...range(session.retryEntries[0].issn,q.from,q.until),pending:session.retryEntries,synthetic:true});session.retryEntries=[];session.activeBatch=null;}
  busy=true;stop=false;progress='正在恢复网站断点…';refresh();let badBatches=0;
  try{await api('/api/discovery/reports',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:session.id,query:q,legacy:!session.reportEnabled})});session.reportEnabled=true;await reportProgress({status:'running'});await checkpoint();while(session.ranges.length&&!stop){const r=session.ranges[0];if(r.pending===null){progress=`正在获取 ${discoveryJournal(r.issn)?.name||r.issn} · ${r.from} 至 ${r.until}${r.offset?' · 已分页 '+r.offset+' 条':''}`;refresh();let source;try{source=await api('/api/discovery/works?'+new URLSearchParams({reportId:session.id,issn:r.issn,from:r.from,until:r.until,...(r.cursor?{cursor:r.cursor}:{})}));}catch(e){if(r.cursor&&!r.restarted&&e.code!=='DISCOVERY_SOURCE_UNAVAILABLE'){r.cursor='';r.offset=0;r.restarted=true;await checkpoint();continue;}throw e;}
    if(source.total>200&&dateDay(r.from)<dateDay(r.until)){const mid=Math.floor((dateDay(r.from)+dateDay(r.until))/2);session.ranges.splice(0,1,range(r.issn,r.from,dayDate(mid)),range(r.issn,dayDate(mid+1),r.until));await checkpoint();continue;}
    if(source.nextCursor&&source.nextCursor===r.cursor)throw Error('题录分页没有前进，已保留断点，可稍后继续。');r.pending=newDiscoveryEntries(source.entries,data.entries,getLibrary());r.nextCursor=source.nextCursor||null;r.offset+=source.rawCount||source.entries.length;await checkpoint();
   }
   if(!r.pending.length){if(r.nextCursor){r.cursor=r.nextCursor;r.pending=null;r.nextCursor=null;}else{if(!r.synthetic){const completed={issn:r.issn,from:r.from,until:r.until};if(session.retryEntries.some(p=>p.issn===r.issn))(session.reportRanges??=[]).push(completed);else await reportProgress({completed});}session.ranges.shift();}await checkpoint();continue;}
   if(!session.activeBatch){r.pending=newDiscoveryEntries(r.pending,data.entries,getLibrary());if(!r.pending.length){await checkpoint();continue;}}
   const batch=session.activeBatch?.dois?.length?session.activeBatch.dois.map(doi=>r.pending.find(p=>p.doi===doi)).filter(Boolean):r.pending.slice(0,DISCOVERY_BATCH_SIZE);if(!batch.length){session.activeBatch=null;await checkpoint();continue;}if(!session.activeBatch)session.activeBatch={id:crypto.randomUUID(),dois:batch.map(p=>p.doi)};await checkpoint();progress=`正在评分 ${discoveryJournal(r.issn)?.name||'重试题录'} · 当前页剩余 ${r.pending.length} 条 · 总计已处理 ${session.done} 条`;refresh();
   let result;try{result=await api('/api/discovery/score',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reportId:session.id,requestId:session.activeBatch.id,profile:q.profile,threshold:q.threshold,entries:batch})});}catch(e){if(e.code==='DISCOVERY_ALREADY_SUBMITTED'){progress='正在核对上次请求结果，已完成的评分会复用缓存，不会重新计费。';refresh();session.waitCount=(session.waitCount||0)+1;if(session.waitCount>=20){stop=true;progress='上次请求仍未确认，已暂停；稍后继续会先恢复已保存的评分。';break;}await new Promise(r=>setTimeout(r,3000));continue;}throw e;}session.waitCount=0;const merged=highScoreEntries(data.entries,result.entries||[],{threshold:q.threshold,profile:q.profile});data.entries=merged.entries;onAutoImport((result.entries||[]).filter(p=>!isDiscoveryCollected(p,getLibrary())));session.kept+=merged.added;session.done+=result.screened||0;r.pending.splice(0,batch.length);session.activeBatch=null;
   for(const p of result.failedEntries||[])if(!session.retryEntries.some(x=>x.doi===p.doi))session.retryEntries.push(p);badBatches=result.failedEntries?.length?badBatches+1:0;await checkpoint();if(result.pause||badBatches>=3){stop=true;progress='部分题录尚未完成，已保存成功结果和断点；可稍后继续，仅重试未完成条目。';}
  }
  if(!session.ranges.length&&!session.retryEntries.length){for(const completed of session.reportRanges||[])await reportProgress({completed});await reportProgress({status:'completed'});const done=session.done,kept=session.kept;session=null;await checkpoint();progress=`筛选完成：已处理 ${done} 条，新保存 ${kept} 条高分题录到网站。`;}else if(!progress.includes('部分题录'))progress=`已暂停；题录已保存到网站，当前断点已保留，可继续。已处理 ${session.done} 条。`;
  }catch(e){progress=e.message+' 已保存成功题录，保留当前断点。';try{await checkpoint();}catch{progress+=' 断点同步暂未确认，请保持当前页面。';}}
  finally{if(session)await reportProgress({status:'paused',error:progress}).catch(()=>{});busy=false;stop=false;void reports.reload();refresh();}
 }
 function bindReview(root) {
  const panel=root.querySelector('.daily-review-panel');
  if (!panel) return;
  const redraw=()=>{panel.outerHTML=reviewHTML();bindReview(root);};
  daily.bind(panel,root,()=>reviewDates,dates=>{reviewDates=[...dates];});
  panel.querySelector('[data-daily-full]')?.addEventListener('click',()=>reviewDates.length?editions.open('daily',[...reviewDates].sort().join(',')):toast('请先选日期'));
  const report=panel.querySelector('.daily-review-report');
  if(report)report.ontoggle=()=>{if(report.isConnected)reviewExpanded=report.open;};
  panel.querySelector('[data-daily-review-export]')?.addEventListener('click',()=>onReview(selectedReview()));
  for (const box of panel.querySelectorAll('[data-review-day]')) {
   box.onchange=()=>{reviewDates=[...panel.querySelectorAll('[data-review-day]:checked')].map(el=>el.dataset.reviewDay);redraw();};
  }
  for (const button of panel.querySelectorAll('[data-review-days]')) {
   button.onclick=()=>{reviewDates=recentReviewDays().slice(0,Number(button.dataset.reviewDays));redraw();};
  }
 }
 function bind(root){
  feedback.bind(root,cloudReady);
  editions.bindWeekly(root);
  const openDaily=()=>reviewDates.length?editions.open('daily',[...reviewDates].sort().join(',')):toast('请先选日期');
  const reportsDaily=root.querySelector('[data-report-daily]');if(reportsDaily)reportsDaily.onclick=openDaily;
  for(const button of root.querySelectorAll('[data-discovery-tab]'))button.onclick=()=>{
   tab=button.dataset.discoveryTab;if(tab==='feedback'&&cloudReady)void feedback.load(true);refresh();root.querySelector(`[data-discovery-tab="${tab}"]`)?.focus();
  };
  single.bind(root);reports.bind(root);trends.bind(root);bindReview(root);root.querySelector('#discovery-auto-oa')?.addEventListener('change',e=>{data.autoImportOA=e.target.checked;void cache();});const form=root.querySelector('#discovery-form');if(!form)return;
  for(const button of form.querySelectorAll('[data-direction-save],[data-direction-reset]'))button.onclick=async()=>{
   const profile=button.hasAttribute('data-direction-reset')?DISCOVERY_PROFILE:form.elements.profile.value.trim();
   try{const result=await api('/api/research-direction',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({profile})});
    form.elements.profile.value=result.profile;data.settings.profile=result.profile;await cache();toast('研究方向已保存到账户');}catch(e){toast(e.message);}
  };
  form.onsubmit=e=>{e.preventDefault();void run(root);};form.onchange=()=>{try{data.settings=readForm(root);void cache();}catch{}};
  for(const el of root.querySelectorAll('[data-discovery-days],[data-discovery-months]'))el.onclick=()=>{const dates=el.dataset.discoveryMonths?discoveryPeriod(today(),Number(el.dataset.discoveryMonths)):{from:dayDate(dateDay(today())-Number(el.dataset.discoveryDays)+1),until:today()};form.elements.from.value=dates.from;form.elements.until.value=dates.until;form.onchange();};
  for(const el of root.querySelectorAll('[data-discovery-select]'))el.onclick=()=>{for(const box of form.querySelectorAll('[name=journals]'))box.checked=el.dataset.discoverySelect==='all';form.onchange();};
  root.querySelector('[data-discovery-stop]')?.addEventListener('click',()=>{stop=true;progress='等待当前批次保存后暂停，不再启动下一批。';refresh();});root.querySelector('[data-discovery-finish]')?.addEventListener('click',async()=>{try{if(session?.reportEnabled)await reportProgress({status:'ended'});session=null;progress='本次检索已结束，题录和检索报告已保留。';await checkpoint();void reports.reload();refresh();}catch(e){toast(e.message);}});root.querySelector('[data-discovery-resume]')?.addEventListener('click',()=>void run(root,true));root.querySelector('[data-discovery-refresh]')?.addEventListener('click',()=>{loaded=false;mode='';refresh();});
  root.querySelector('[data-discovery-translate]')?.addEventListener('click',()=>void translateTitles());
  for(const el of root.querySelectorAll('[data-discovery-export]'))el.onclick=()=>{const json=el.dataset.discoveryExport==='json';download(new Blob([json?JSON.stringify({...data,history:[],exportedAt:new Date().toISOString()},null,2):discoveryCSV(data.entries)],{type:json?'application/json;charset=utf-8':'text/csv;charset=utf-8'}),'ChemLens-高分题录-'+today()+(json?'.json':'.csv'));};
  const file=root.querySelector('#discovery-import');if(file)file.onchange=async()=>{try{const f=file.files[0];if(!f)return;if(f.size>20000000)throw Error('备份过大，请分批导入。');const imported=discoveryBackup({...JSON.parse(await f.text()),history:[]}).entries;await uploadEntries(imported);const map=new Map(data.entries.map(p=>[p.doi,p]));for(const p of imported)map.set(p.doi,p);data.entries=[...map.values()];await cache();toast('题录已合并保存到网站，同一DOI只保留一条。');refresh();}catch(e){toast(e.message);}};
  const resultList=root.querySelector('#discovery-result-list');
  if(!resultList)return;
  function redrawResults(){
   if(!resultList.isConnected){refresh();return;}
   resultList.innerHTML=entriesHTML();bindResults();
  }
  function applyFilters(){page=1;redrawResults();}
  const search=root.querySelector('#discovery-query');
  const applySearch=()=>{
   if(query===search.value)return;
   query=search.value;applyFilters();
  };
  search.addEventListener('input',event=>{if(!event.isComposing)applySearch();});
  search.addEventListener('compositionend',applySearch);
  search.addEventListener('search',applySearch);
  for(const [id,setFilter] of [
   ['discovery-saved-journal',value=>{journal=value;}],
   ['discovery-saved-score',value=>{minScore=Number(value);}],
   ['discovery-saved-type',value=>{studyType=value;}],
   ['discovery-oa-filter',value=>{oaFilter=value;}],
   ['discovery-saved-sort',value=>{sort=value;}],
  ])root.querySelector('#'+id).addEventListener('change',event=>{setFilter(event.currentTarget.value);applyFilters();});
  function bindResults(){
   const boxes=[...resultList.querySelectorAll('[data-discovery-candidate]')],all=resultList.querySelector('#discovery-select-candidate-page');
   const setSelection=(id,checked)=>checked?selectedCandidates.add(id):selectedCandidates.delete(id);
   if(all){
    all.indeterminate=boxes.some(box=>box.checked)&&boxes.some(box=>!box.checked);
    all.onchange=()=>{for(const box of boxes)setSelection(box.dataset.discoveryCandidate,all.checked);redrawResults();};
   }
   for(const box of boxes)box.onchange=()=>{setSelection(box.dataset.discoveryCandidate,box.checked);redrawResults();};
   resultList.querySelector('#discovery-remove-threshold')?.addEventListener('change',event=>{removeBelow=Number(event.target.value);});
   for(const button of resultList.querySelectorAll('[data-candidate-action],[data-dismiss-candidate]'))button.onclick=()=>{
    const visible=displayEntries(),selected=visible.filter(p=>selectedCandidates.has(p.doi)),action=button.dataset.candidateAction;
    if(action==='import')onBatchReference(selected.map(p=>p.doi),saved=>{for(const doi of saved)selectedCandidates.delete(doi);refresh();});
    else confirmDismiss(action==='dismiss'?selected:action==='below'?visible.filter(p=>p.score<removeBelow):visible.filter(p=>p.doi===button.dataset.dismissCandidate));
   };
   for(const el of resultList.querySelectorAll('[data-reference-import]'))el.onclick=()=>onReference(el.dataset.referenceImport);
   for(const el of resultList.querySelectorAll('[data-reference-auto]'))el.onclick=()=>onReference(el.dataset.referenceAuto,{automatic:true});
   for(const el of resultList.querySelectorAll('[data-discovery-type]'))el.onchange=async()=>{const p=data.entries.find(p=>p.doi===el.dataset.discoveryType);if(!p)return;el.disabled=true;try{const updated={...p,studyType:el.value,studyTypeEdited:true};await uploadEntries([updated]);Object.assign(p,updated);await cache();toast('文章类型已保存');redrawResults();}catch(e){el.disabled=false;el.value=discoveryStudyType(p);toast(e.message);}};
   for(const el of resultList.querySelectorAll('[data-discovery-copy]'))el.onclick=async()=>{try{await navigator.clipboard.writeText(el.dataset.discoveryCopy);toast('DOI已复制');}catch{toast('请选中题录中的DOI复制。');}};
   for(const el of resultList.querySelectorAll('[data-discovery-page]'))el.onclick=()=>{page=Number(el.dataset.discoveryPage);redrawResults();root.querySelector('#discovery-results').scrollIntoView({block:'start'});};
  }
  bindResults();
 }
 return {render,bind,activate,deferRefresh,getEntry:doi=>displayEntries().find(p=>p.doi===doi),getCount:()=>new Set(displayEntries().map(p=>p.doi)).size};
}
