import {recentReviewDays,dailyThreshold,dailyThresholdLabel} from './daily-review.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const labels = {running:'进行中', paused:'已暂停', completed:'已完成'};
export function screeningOutcome(job,complete){
 if(!job)return '';
 if(job.status==='paused'||job.pending?.length)return '筛选未完成，已保留断点';
 if(!complete||job.saved)return '';
 if(job.retrieved===0)return '检索范围内未发现题录';
 if(job.screened>0)return '已评分，本次没有新增达标题录';
 return '本次没有新增评分';
}
const jobProgress = job => `已检查 ${job.journalsDone}/${job.journalsTotal} 本期刊 · 已评分 ${job.screened} 条 · 收录 ${job.saved} 条 · ${screeningOutcome(job,job.status==='completed')||labels[job.status]||''}${job.currentJournal ? ' · ' + job.currentJournal : ''}`;

export function createDailyDiscovery({getAccess,getProfile,refresh,onComplete,isOtherBusy=()=>false,toast}) {
 let loaded=false, loading=false, saving=false, running=false, stop=false;
 let state=null, enabledDraft=null, thresholdDraft=null, message='';
 let activePanel=null, pollTimer;
 const isBusy=()=>running || saving;

 async function api(path, options={}) {
  const response=await fetch('/api/discovery/daily/'+path,{credentials:'same-origin', ...options, signal:AbortSignal.timeout(90000)});
  const data=await response.json();
  if (!response.ok) throw Error(data.error?.message || '高分筛选暂未完成。');
  return data;
 }
 const write=(action, method, body)=>api(action,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const savedEnabled=()=>state?.settings?.enabled !== false;
 const threshold=()=>dailyThreshold(state?.settings?.threshold);
 const selectedThreshold=()=>thresholdDraft??threshold();
 const resumableJob=()=>[state?.today,state?.automatic].find(job=>['paused','running'].includes(job?.status));
 const canStart=()=>loaded && state && getAccess().aiEnabled && !isBusy() && !isOtherBusy();

 async function load({poll=false}={}) {
  if (loading || !getAccess().isCatalogAdmin) return;
  loading=true;
  let redraw=!poll;
  try {
   const before=state,next=await api('status');
   state=next;
   if (poll) {
    const previous=before?.automatic,current=next.automatic;
    const reportChanged=current && (current.id!==previous?.id || current.saved!==previous?.saved || current.status==='completed'&&previous?.status!=='completed');
    if (reportChanged || dailyThreshold(before?.settings?.threshold)!==threshold()) await onComplete();
    redraw=JSON.stringify([previous,before?.background?.oa,before?.settings,before?.review])!==JSON.stringify([current,next.background?.oa,next.settings,next.review]);
   }
  } catch(error) {if (!poll) message=error.message;}
  finally {loaded=true; loading=false; if (redraw) refresh();}
 }

 function pollWhileVisible(panel) {
  activePanel=panel;
  if (pollTimer || !getAccess().isCatalogAdmin) return;
  const poll=async()=>{
   if (!activePanel?.isConnected) {pollTimer=undefined;return;}
   if (!document.hidden && !isBusy() && !isOtherBusy() && !document.activeElement?.matches('textarea, select, input[type=search], input[type=date], input[type=number]')) {
    await load({poll:true});
   }
   pollTimer=setTimeout(poll,30000);
  };
  pollTimer=setTimeout(poll,30000);
 }

 function settingsHTML() {
  if (!getAccess().isCatalogAdmin) return '';
  if (!loaded && !loading) void load();
  const automatic=state?.automatic;
  const scheduled=state?.scheduled !== false;
  const automaticStatus=!state ? loaded?'设置暂不可读':'正在读取设置…' : !scheduled?'当前部署未启用定时任务' : !savedEnabled() ? '已关闭' :
   automatic ? `${automatic.date} · ${labels[automatic.status] || automatic.status}` : '等待首次运行';
  return `<div class="daily-schedule"><div class="action-row">
   <label><input id="daily-enabled" type="checkbox" ${(enabledDraft ?? savedEnabled())?'checked':''} ${!state||isBusy()?'disabled':''}> 开启每日筛选</label>
   <label class="daily-threshold-control">收录分数线 <select class="select" id="daily-threshold" ${!state||isBusy()?'disabled':''}>
    ${Array.from({length:11},(_,i)=>`<option value="${i}" ${i===selectedThreshold()?'selected':''}>${dailyThresholdLabel(i)}</option>`).join('')}
   </select></label>
   <button class="button secondary" type="button" data-daily-save ${!state||isBusy()?'disabled':''}>保存设置与研究方向</button>
   <span class="helper">自动筛选 · ${esc(automaticStatus)}</span>
   ${scheduled?'<span class="helper">北京时间每日 09:00 检查近 24 小时更新。</span>':''}
   </div></div>`;
 }

 function controlsHTML(dates) {
  if (!getAccess().isCatalogAdmin) return '';
  const job=resumableJob() || state?.today || state?.automatic;
  const review=state?.review,remaining=review?.pending.length||0;
  const reviewProgress=review
   ? [review.id?`上次补筛已完成 ${review.completed}/${review.dates.length} 天`:`找到 ${remaining} 个日期的筛选断点`,
    `已评分 ${review.screened||0} 条`,`新收录 ${review.saved||0} 条`,
    ...(review.id?[`本次分数线 ${dailyThresholdLabel(dailyThreshold(review.threshold))}`]:[]),
    ...[screeningOutcome(review,review.id&&review.completed===review.dates.length)].filter(Boolean),
    ...(remaining?[`下次从 ${review.pending[0].date.slice(5)} 继续`]:[])].join(' · '):'';
  return `<div class="review-screening-actions">
   ${remaining? `<button class="button primary" type="button" data-review-resume ${!canStart()?'disabled':''}>继续上次补筛</button>`:''}
   <button class="button ${remaining?'secondary':'primary'}" type="button" data-review-screen ${!canStart()||!dates.length?'disabled':''}>筛选所选日期</button>
   ${resumableJob() && !running?`<button class="button secondary" type="button" data-daily-resume ${!canStart()?'disabled':''}>继续未完成任务</button>`:''}
   ${running?`<button class="button secondary" type="button" data-daily-stop ${stop?'disabled':''}>${stop?'正在保存当前批次':'暂停筛选'}</button>`:''}
   </div>${!running&&reviewProgress?`<p class="daily-job-state">${esc(reviewProgress)}</p>`:''}
   ${message?`<p class="hint" role="status">${esc(message)}</p>`:!reviewProgress&&job?`<p class="daily-job-state">${esc(labels[job.status] || job.status)} · ${esc(jobProgress(job))}</p>`:''}`;
 }

 async function save(root) {
  if (!state || isBusy()) return;
  const profile=getProfile(root);
  const minimum=selectedThreshold(),previous=threshold();
  saving=true;
  refresh();
  try {
   await write('settings','PUT',{enabled:enabledDraft ?? savedEnabled(),profile,threshold:minimum});
   enabledDraft=null;
   thresholdDraft=null;
   await load();
   if (minimum!==previous) await onComplete();
   toast('每日筛选设置已保存');
  } catch(error) {toast(error.message);}
  finally {saving=false;refresh();}
 }

 async function runJobs(tasks,{dates,profile,minimum}={}) {
  if (!canStart()) return;
  const dated = !!dates || tasks[0]?.mode === 'review';
  running=true; stop=false; message=dated?'正在准备所选日期的期刊筛选…':'正在接续已保存的筛选任务…';
  refresh();
  try {
   if (dates) {
    await write('settings','PUT',{enabled:savedEnabled(),profile,threshold:minimum});
    thresholdDraft=null;
    state.settings.threshold=minimum;
    const {review}=await write('review-selection','PUT',{dates});
    state.review=review;
    tasks=review.pending.map(task=>({...task,mode:'review'}));
   }
   for (const [index, task] of tasks.entries()) {
    let next=task, action=task.jobId?'step':'start';
    while (!stop) {
     const result=await write(action,'POST',next);
     if (result.busy) {message='后台已有筛选任务，请稍后继续。';return;}
     if (result.disabled) {message='每日自动筛选已关闭。';return;}
     const job=result.job;
     if (!job) throw Error('未收到筛选进度，请稍后继续。');
     if (!dated) state[job.mode==='today'?'today':'automatic']=job;
     const prefix=dated?`${index+1}/${tasks.length} 天 · ${task.date} · `:'';
     message=prefix+jobProgress(job);
     refresh();
     if (job.status==='completed') break;
     if (job.status==='paused') throw Error(job.error||'任务已暂停，进度已保存。');
     action='step';
     next={...task,jobId:job.id};
    }
    if (stop) break;
   }
   message=stop?'已暂停，筛选进度和已收录文献已保存。':dated?
    '所选日期筛选完成，日报已更新。':'筛选完成，日报已更新。';
  } catch(error) {
   message=error.message;
   toast(error.message);
  } finally {
   running=false; stop=false;
   await onComplete();
   await load();
   refresh();
  }
 }

 function bind(panel, root, getDates, selectDates) {
  pollWhileVisible(panel);
  const resumeReview=()=>{
   const review=state?.review;
   if (!review?.pending.length || !canStart()) return;
   selectDates(review.dates);
   void runJobs(review.pending.map(task=>({...task,mode:'review'})));
  };
  panel.querySelector('#daily-enabled')?.addEventListener('change',event=>{enabledDraft=event.target.checked;});
  panel.querySelector('#daily-threshold')?.addEventListener('change',event=>{thresholdDraft=Number(event.target.value);});
  panel.querySelector('[data-daily-save]')?.addEventListener('click',()=>void save(root));
  panel.querySelector('[data-review-resume]')?.addEventListener('click',resumeReview);
  panel.querySelector('[data-review-screen]')?.addEventListener('click',()=>{
   const dates=[...new Set(getDates())].sort(), allowed=recentReviewDays();
   if (!dates.length || dates.some(date=>!allowed.includes(date))) {toast('请选择最近 7 天内的日期。');return;}
   const minimum=selectedThreshold();
   if (state?.review?.id && state.review.pending.length && dates.join()===state.review.dates.join() && minimum===dailyThreshold(state.review.threshold)) return resumeReview();
   void runJobs([],{dates,profile:getProfile(root),minimum});
  });
  panel.querySelector('[data-daily-resume]')?.addEventListener('click',()=>{
   const job=resumableJob();
   if (job) void runJobs([{mode:job.mode,jobId:job.id}]);
  });
  panel.querySelector('[data-daily-stop]')?.addEventListener('click',()=>{stop=true;message='当前批次保存后将暂停。';refresh();});
 }

 return {settingsHTML,controlsHTML,bind,isBusy,threshold,backgroundOA:()=>state?.background?.oa};
}
