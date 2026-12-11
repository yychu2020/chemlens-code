import {DISCOVERY_JOURNALS} from './paper-discovery.js';
import {TREND_DAYS,risingTrendRows,trendWindows,trendDateWindows} from './discovery-trends.js';
import {reportTime} from './discovery-report.js';

const percent=n=>Number(n.toFixed(1)).toLocaleString('zh-CN')+'%';
const points=n=>(n>0?'+':'')+Number(n.toFixed(1)).toLocaleString('zh-CN')+' 个百分点';
const span=range=>range.from+' 至 '+range.until;
const READING_CHECKS={
 dft:'核对模型是否采用相同的表面、覆盖度和反应条件，再比较吸附能或能垒。',
 mlp:'优先看训练集是否覆盖反应构型、缺陷与界面，并核对模型对未见体系的误差。',
 dynamics:'对照采样时长与初始条件，检查关键结构或自由能变化是否收敛。',
 data:'关注训练数据来源、外部测试集和候选材料的独立验证。',
 operando:'优先核对工作电位、气氛和温度是否匹配，比较原位信号与离线表征能否相互印证。',
 spectra:'比较峰位归属、同位素对照和定量标定，检查中间体证据是否来自同一反应条件。',
 microscopy:'对照采样区域、统计数量和测量前后结构，检查局部成像能否解释宏观性能。',
 device:'优先比较器件面积、负载量和运行时长，核对实验室活性是否在器件中保留。',
};

export function createDiscoveryTrends({api,esc,getAccess,refresh}){
 const journalIds=DISCOVERY_JOURNALS.map(journal=>journal.issn);
 const defaults=()=>({preset:30,...trendWindows(30).recent,journals:[...journalIds]});
 let filters=defaults(),applied=defaults(),loaded=false,loading=false,updating=false,analyzing=false,generation=0,message='',data={};
 function endpoint(action){
  const params=new URLSearchParams({from:applied.from,until:applied.until});
  if(applied.journals.length<journalIds.length)for(const journal of applied.journals)params.append('journal',journal);
  return '/api/discovery/trends'+(action?'/'+action:'')+'?'+params;
 }
 function reset(){generation++;filters=defaults();applied=defaults();loaded=false;loading=false;updating=false;analyzing=false;message='';data={};}

 async function load(){
  if(loading)return;
  const token=generation;loading=true;message='';
  try{const next=await api(endpoint());if(token===generation)data=next;}
  catch(error){if(token===generation)message=error.message;}
  finally{if(token===generation){loaded=true;loading=false;refresh();}}
 }

 async function update(){
  if(updating||analyzing||loading)return;
  try{
   trendDateWindows(filters.from,filters.until);
   if(!filters.journals.length)throw Error('请至少选择一本期刊。');
  }catch(error){message=error.message;refresh();return;}
  const token=generation;
  const same=JSON.stringify(applied)===JSON.stringify(filters);
  applied={...filters,journals:[...filters.journals]};
  if(!same)data={};
  updating=true;message='';refresh();
  try{
   const next=await api(endpoint('start'),{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
   if(token===generation)data=next;
  }catch(error){if(token===generation)message=error.message;}
  finally{if(token===generation){updating=false;refresh();}}
 }

 async function analyze(){
  const report=data.report;
  if(!report||analyzing||updating)return;
  const token=generation;analyzing=true;message='';refresh();
  try{
   const next=await api(endpoint('analysis'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:report.id})});
   if(token===generation)data=next;
  }catch(error){if(token===generation)message=error.message;}
  finally{if(token===generation){analyzing=false;refresh();}}
 }

 function links(examples){
  return examples.length?`<ul class="trend-evidence">${examples.map(row=>`<li><a href="https://doi.org/${row.doi.split('/').map(encodeURIComponent).join('/')}" target="_blank" rel="noopener noreferrer">${esc(row.title)}</a><small>${esc(row.journal)} · ${esc(row.date)}</small></li>`).join('')}</ul>`:'';
 }

 function list(title,items,compare){
  return `<section class="trend-section"><h3>${title}</h3>${items.length?items.map(row=>`<details class="trend-row">
   <summary><span class="trend-name">${esc(row.label)}</span><strong>${row.recent} 篇</strong><span class="helper">基期 ${row.previous} 篇</span></summary>
   <div class="trend-bars" aria-hidden="true"><i style="--value:${row.recentShare}%"></i><i style="--value:${row.previousShare}%"></i></div>
   <div class="trend-row-details"><p>本期 ${percent(row.recentShare)} · 基期 ${percent(row.previousShare)}${compare?' · '+esc(points(row.delta)):''} · 本期见于 ${row.journals} 种期刊</p>${links(row.examples)}</div>
   </details>`).join(''):'<p class="helper">本期暂无可统计的题名。</p>'}</section>`;
 }

 function sampleForInsight(report,item){
  const row=[...report.directions,...report.methods,...report.intersections].find(r=>r.id===item.topic);
  const counts=row?`本期 ${row.recent} 篇 · 基期 ${row.previous} 篇${report.comparable?' · 份额变化 '+points(row.delta):' · 两期覆盖不足以比较份额'}`:
   `本期 ${report.counts.recent.titles} 篇题录 · 基期 ${report.counts.previous.titles} 篇题录`;
  return `<p class="helper">${esc(span(report.windows.recent))} · ${esc(counts)}</p>`;
 }
 function recommendations(report){
  const named=risingTrendRows([...report.directions,...report.methods]).slice(0,3);
  const combination=report.intersections[0];
  const commentary=report.analysis?.status==='done'?report.analysis:null;
  const leaders=[report.directions.find(row=>row.recent>0),report.methods.find(row=>row.recent>0)].filter(Boolean);
  return `<section class="trend-section trend-insights"><h3>值得跟进的方向</h3>
   ${leaders.length?`<p><strong>本期更常见</strong> ${leaders.map(row=>`${esc(row.label)}（${row.recent} 篇，${row.journals} 种期刊）`).join(' · ')}</p>`:''}
   ${named.length?`<p><strong>本期份额上升</strong></p><ul>${named.map(row=>`<li>${esc(row.label)} · ${esc(points(row.delta))} · ${row.journals} 种期刊</li>`).join('')}</ul>`:
   `<p class="helper">${report.comparable?'暂无同时满足篇数、份额增幅和跨刊覆盖要求的变化。':'只有两期检索覆盖一致且样本充足时才比较增减。'}</p>`}
   ${combination?`<p><strong>可对照阅读</strong> ${esc(combination.label)}在本期 ${combination.recent} 篇题名中同时出现。</p><p>${esc(READING_CHECKS[combination.id.split('/')[1]])}</p>${links(combination.examples)}`:''}
   ${commentary?`<div class="trend-ai-report"><h4>AI 研读见解</h4>${commentary.overview?`<p>${esc(commentary.overview)}</p>`:''}${commentary.insights.map(item=>`<article><h4>${esc(item.label)}</h4>${sampleForInsight(report,item)}<p>${esc(item.observation)}</p><p><strong>跟进建议</strong> ${esc(item.priority)}</p>${item.gap?`<p><strong>证据缺口</strong> ${esc(item.gap)}</p>`:''}<p><strong>建议验证</strong> ${esc(item.check)}</p>${links(item.cites)}</article>`).join('')}${commentary.limits?`<p class="helper">${esc(commentary.limits)}</p>`:''}</div>`:
   `${getAccess().aiEnabled&&report.counts.recent.titles?`<button type="button" class="button secondary" data-trend-analysis ${analyzing||updating?'disabled':''}>${analyzing?'正在生成研读见解…':report.analysis?.status==='running'?'查看生成进度':'生成 AI 研读见解'}</button>`:''}${report.analysis?.message?`<p class="helper">${esc(report.analysis.message)}</p>`:''}`}
   </section>`;
 }

 function results(report){
  const {windows,counts,coverage,comparable}=report,covered=coverage.filter(j=>j.included).length;
  return `<div class="trend-context"><div><strong>本期 ${esc(span(windows.recent))}</strong><p>${counts.recent.titles} 篇可用题录 · ${counts.recent.matched} 篇命中主题</p></div>
   <div><strong>基期 ${esc(span(windows.previous))}</strong><p>${counts.previous.titles} 篇可用题录 · ${counts.previous.matched} 篇命中主题</p></div>
   <div><strong>${report.sourceCount} 份报告 · ${covered}/${coverage.length} 种期刊</strong><p>更新于 ${esc(reportTime(report.generatedAt))}</p></div></div>
   <p class="helper">按发表日期和 DOI 汇总已存题录。主题份额以当期命中主题的题录为分母，同一 DOI 可命中多个主题。${report.unavailable?` 有 ${report.unavailable} 条历史记录缺少可用题名或完整日期，未计入趋势。`:''}</p>
   <div class="trend-grid">${list('研究方向',report.directions,comparable)}${list('技术路线',report.methods,comparable)}</div>
   ${recommendations(report)}
   <details class="trend-section"><summary><strong>期刊覆盖和来源报告</strong></summary>
    <div class="trend-coverage">${coverage.map(j=>`<p><strong>${esc(j.name)}</strong> ${j.included?`本期 ${j.recent} 篇，基期 ${j.previous} 篇 · 完整覆盖 ${j.recentDays}/${report.days} 天与 ${j.previousDays}/${report.days} 天`:'暂无该期刊的检索报告'}</p>`).join('')}</div>
    ${report.sources.length?`<ul>${report.sources.map(r=>`<li>${esc(reportTime(r.createdAt))} · ${esc(span(r))} · ${esc(r.journals.join('、'))}</li>`).join('')}</ul>`:''}
   </details>`;
 }

 function render(enabled){
  if(enabled&&!loaded&&!loading)void load();
  const report=data.report,disabled=!enabled||updating||analyzing?'disabled':'';
  return `<section class="discovery-search-panel trends-panel"><div class="discovery-panel-title"><div><h2>研究热点趋势</h2><p class="helper">汇总文献报告已检索的题录，并对照前一段等长时段。</p></div></div>
    <form class="trend-filters">
     <div class="action-row">
      <label class="trend-period">时间范围 <select class="select" name="preset" ${disabled}>${TREND_DAYS.map(n=>`<option value="${n}" ${filters.preset===n?'selected':''}>近 ${n} 天</option>`).join('')}<option value="0" ${filters.preset===0?'selected':''}>自定义</option></select></label>
      <label class="trend-period">开始 <input type="date" name="from" class="input" value="${esc(filters.from)}" required ${disabled}></label>
      <label class="trend-period">结束 <input type="date" name="until" class="input" value="${esc(filters.until)}" required ${disabled}></label>
      <button class="button primary" type="submit" ${loading?'disabled':disabled}>${updating?'正在汇总报告…':'从文献报告生成趋势'}</button>
      <button class="button secondary" type="button" data-trend-reload ${loading?'disabled':disabled}>刷新已有结果</button>
     </div>
     <details class="trend-journal-filter"><summary>选择期刊 <span data-trend-journal-count>${filters.journals.length}</span>/${journalIds.length}</summary>
      <div class="action-row"><button class="button secondary" type="button" data-trend-journals="all" ${disabled}>全选</button><button class="button ghost" type="button" data-trend-journals="none" ${disabled}>清空</button></div>
      <div class="trend-journals">${DISCOVERY_JOURNALS.map(journal=>`<label><input type="checkbox" name="journal" value="${journal.issn}" ${filters.journals.includes(journal.issn)?'checked':''} ${disabled}> ${esc(journal.name)}</label>`).join('')}</div>
     </details>
    </form>
    ${message?`<p class="hint" role="status">${esc(message)}</p>`:''}
    ${report?results(report):`<p class="helper">${!enabled?'登录后查看趋势。':updating?'正在读取已有检索报告…':loading?'正在查询已有趋势…':'设定日期和期刊后，从已有文献报告生成趋势。'}</p>`}
   </section>`;
 }

 function bind(root){
  const form=root.querySelector('.trend-filters');
  if(!form)return;
  function capture(){
   filters.from=form.elements.from.value;filters.until=form.elements.until.value;
   filters.preset=Number(form.elements.preset.value);
   filters.journals=[...form.querySelectorAll('input[name=journal]:checked')].map(input=>input.value);
   form.querySelector('[data-trend-journal-count]').textContent=filters.journals.length;
  }
  form.addEventListener('input',event=>{
   if(['from','until'].includes(event.target.name))form.elements.preset.value='0';
   if(event.target.name==='preset'&&Number(event.target.value)){
    const {from,until}=trendWindows(Number(event.target.value)).recent;
    form.elements.from.value=from;form.elements.until.value=until;
   }
   capture();
  });
  for(const button of form.querySelectorAll('[data-trend-journals]'))button.onclick=()=>{
   for(const checkbox of form.querySelectorAll('input[name=journal]'))checkbox.checked=button.dataset.trendJournals==='all';
   capture();
  };
  form.onsubmit=event=>{event.preventDefault();capture();void update();};
  root.querySelector('[data-trend-reload]')?.addEventListener('click',()=>void load());
  root.querySelector('[data-trend-analysis]')?.addEventListener('click',()=>void analyze());
 }

 return {render,bind,reset};
}
