export function createReportDelivery({api,esc,modal,download,getAccess}){
 let weeks=[],latest='',selected='',weeklyDoc=null,weeklyMessage='',weeklyError='',loading=false,loaded=false,generation=0,lastRead='';
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 function reset(){
  generation++;weeks=[];latest=selected=weeklyMessage=weeklyError=lastRead='';weeklyDoc=null;loaded=loading=false;
 }
 function weeklyPanel(){
  const doc=weeklyDoc;
  return `<section class="panel weekly-edition" aria-busy="${loading}"><div class="edition-heading"><div><h2>Nature 与 Science 正刊周报</h2><p>北京时间周五 09:00 更新，收录过去一周两本主刊在 Crossref 首次登记的题录。</p></div>
    <button type="button" class="button secondary" data-week-refresh ${loading?'disabled':''}>${loading?'正在刷新…':'刷新周报'}</button></div>
    ${weeks.length?`<label class="week-select">选择周报 <select class="select" data-week-select>${weeks.map(d=>`<option value="${esc(d)}" ${selected===d?'selected':''}>${esc(d)}</option>`).join('')}</select></label>`:''}
    <p class="helper" role="status">${esc(weeklyError||weeklyMessage||(loading?'正在读取周报…':lastRead?'最近刷新 '+lastRead:''))}</p>
    ${doc?`<article class="weekly-preview"><h3>${esc(doc.title)}</h3><p>${doc.rows.length} 条题录 · ${doc.ready?'趋势分析已完成':'已处理 '+doc.processed+' 条'}</p>
    ${doc.analysis?`<div class="weekly-analysis">${esc(doc.analysis)}</div>`:''}
    <button class="button primary" type="button" data-week-open="${esc(selected)}">全部文献、下载与发送邮箱</button></article>`:''}</section>`;
 }
 function updateWeek(){
  const panel=document.querySelector('.weekly-edition');
  if(panel){const focus=panel.contains(document.activeElement)?document.activeElement:null;
   panel.outerHTML=weeklyPanel();bindWeekly(document,{initial:false});
   if(focus){const selector=focus.matches('[data-week-select]')?'[data-week-select]':'[data-week-refresh]';document.querySelector(selector+':not(:disabled)')?.focus({preventScroll:true});}
  }
 }
 async function loadWeeks(id=''){
  if(loading)return;
  const token=++generation;loading=true;loaded=true;weeklyError='';updateWeek();
  try{
   const index=await api('/api/report-editions/weeks');if(token!==generation)return;
   latest=index.latest;weeks=[...new Set([latest,...index.weeks])].filter(Boolean);
   const date=id||selected||latest;
   const {doc,status}=await api('/api/report-editions/read?'+new URLSearchParams({kind:'weekly',id:date}));if(token!==generation)return;
   selected=date;weeklyDoc=doc;weeklyMessage=(!doc?.ready&&status?.message)||(!doc?'本期题录尚在准备中，可选择历史周报或稍后刷新。':'');
   lastRead=new Date().toLocaleTimeString('zh-CN',{hour12:false});
  }catch(e){if(token===generation)weeklyError='读取周报失败：'+e.message;}
  finally{if(token===generation){loading=false;updateWeek();}}
 }
 function bindWeekly(root,{initial=true}={}){
  const panel=root.querySelector('.weekly-edition');if(!panel)return;
  panel.querySelector('[data-week-refresh]').onclick=()=>void loadWeeks();
  const select=panel.querySelector('[data-week-select]');if(select){select.disabled=loading;select.onchange=()=>void loadWeeks(select.value);}
  const button=panel.querySelector('[data-week-open]');if(button)button.onclick=()=>open('weekly',button.dataset.weekOpen);
  if(initial&&!loaded)void loadWeeks();
 }
 async function open(kind,id){
  const path='/api/report-editions/',args='?'+new URLSearchParams({kind,id}),post={method:'POST'};
  modal('完整文献报告','<section id="full-edition"><p role="status">正在读取全部题录…</p></section>',{kind:'full-report',wide:true});
  const root=document.querySelector('#full-edition');if(!root)return;
  let running=false;
  const request=(a,options)=>api(path+a+args,options);
  const render=async()=>{
   const {doc,status:background}=await request('read');
   if(!root.isConnected)return;
   if(!doc){root.innerHTML='<p>'+esc(background?.message||'后台正在准备此期题录，请稍后刷新。')+'</p>';return;}
   const text=[doc.title,'共 '+doc.rows.length+' 篇','研究趋势',doc.analysis||'趋势分析待生成',...doc.rows.map((p,i)=>(i+1)+'. '+(p.zh||'中文题名待补')+'\n'+(p.en||'旧记录缺少原题')+'\n'+p.journal+' · '+(p.date||'日期未提供')+' · https://doi.org/'+p.doi)].join('\n\n');
   root.innerHTML=`<h3>${esc(doc.title)}</h3><p>共 ${doc.rows.length} 篇 · 已处理 ${doc.processed} 篇</p><p role="status">${esc(!doc.ready&&background?.message||'')}</p>
    ${!doc.ready&&getAccess().aiEnabled&&(kind!=='weekly'||getAccess().canManageAdministrators)?'<button class="button primary" data-enrich>生成完整译题与 AI 趋势分析</button>':''}
    <button class="button secondary" data-download>下载报告</button>
    <form data-send><label>收件邮箱 <input class="input" name="email" type="email" required placeholder="输入收件地址"></label> <button class="button secondary" ${doc.ready?'':'disabled'}>发送完整报告</button></form>
    <p class="helper">发件账号可在「我的 API 与邮箱」设置。</p>
    <h3 class="edition-section-title">AI 趋势分析</h3><p style="white-space:pre-wrap">${esc(doc.analysis||'待生成')}</p><h3 class="edition-section-title">全部文献</h3><ol class="edition-rows">${doc.rows.map(p=>`<li><strong>${esc(p.zh||'中文题名待补')}</strong><br>${esc(p.en||'旧记录缺少原题')}<br>${esc(p.journal)} · ${esc(p.date||'日期未提供')} · <a target="_blank" rel="noopener" href="https://doi.org/${esc(p.doi)}">${esc(p.doi)}</a></li>`).join('')}</ol>`;
   const status=root.querySelector('[role=status]');
   root.querySelector('[data-download]').onclick=()=>download(new Blob([text],{type:'text/plain;charset=utf-8'}),'研图-'+doc.title+'.txt');
   root.querySelector('[data-send]').onsubmit=async e=>{e.preventDefault();const button=e.currentTarget.querySelector('button');if(button.disabled)return;button.disabled=true;
    try{await request('mail',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({to:e.currentTarget.elements.email.value.trim()})});status.textContent='发件服务已接受这封报告。';}
    catch(err){status.textContent=err.message;button.disabled=false;}};
   const button=root.querySelector('[data-enrich]');if(button)button.onclick=async()=>{
    if(running)return;running=true;button.disabled=true;
    try{while(root.isConnected){const d=await request('step',post);if(d.ready){await render();break;}
     status.textContent='已处理 '+d.processed+' / '+d.total+' 篇，进度已保存。';if(d.busy)await wait(1200);}}
    catch(e){status.textContent=e.message;button.disabled=false;}finally{running=false;}
   };
  };
  try{if(kind!=='weekly')await request('prepare',post);await render();}catch(e){if(root.isConnected)root.textContent=e.message;}
 }
 return {open,weeklyPanel,bindWeekly,reset};
}
