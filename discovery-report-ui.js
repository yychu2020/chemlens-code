import {REPORT_STATUS,reportTime,searchReportMarkdown} from './discovery-report.js';

export function createSearchReportUI({openReport,api,esc,download,toast,refresh,canAnalyze=()=>false}) {
  let reports=[],cursor='',loaded=false,loading=false,error='',generation=0,expanded=false;
  const expandedReports=new Set(),analyzing=new Set();

  function reset() {
    generation++;
    reports=[];
    cursor='';
    loaded=false;
    loading=false;
    error='';
    expanded=false;
    expandedReports.clear();
    analyzing.clear();
  }

  async function load(more=false) {
    if (loading) return;
    const token=generation;
    loading=true;
    error='';
    try {
      const page=await api('/api/discovery/reports'+(more&&cursor?'?'+new URLSearchParams({cursor}):''));
      if (token!==generation) return;
      reports=more?[...reports,...page.reports]:page.reports;
      cursor=page.nextCursor||'';
      loaded=true;
    } catch (e) {
      if (token===generation) {
        error=e.message;
        loaded=true;
      }
    } finally {
      if (token===generation) {
        loading=false;
        refresh();
      }
    }
  }

  const ranges=rs=>rs.length?rs.map(r=>`${r.from} 至 ${r.until}`).join('；'):'无';

  function deepReport(r){
    const data=r.deepAnalysis,running=analyzing.has(r.id)||data?.status==='running';
    if(data?.status==='completed')return `<section class="report-depth"><h3>研究热点深读</h3>
      <p class="helper">分析样本 ${data.sampleCount} 条题名${data.legacySample?'，取自旧报告可恢复的评分记录':''} · 本次获取 ${r.retrieved} 条题录</p>
      ${data.overview?`<p>${esc(data.overview)}</p>`:''}<div class="report-depth-themes">${data.themes.map(theme=>`<article>
      <h4>${esc(theme.title)}</h4><p>${esc(theme.analysis)}</p>
      <p><strong>对照阅读问题</strong> ${esc(theme.readingQuestion)}</p>
      <ul>${theme.citations.map(source=>`<li><a href="https://doi.org/${encodeURIComponent(source.doi)}" target="_blank" rel="noopener noreferrer">${esc(source.title)}</a> <span>· ${esc(source.journal)}</span></li>`).join('')}</ul>
      </article>`).join('')}</div>${data.limitations?`<p class="helper">${esc(data.limitations)}</p>`:''}</section>`;
    if(!r.retrieved||!['completed','ended'].includes(r.status))return '';
    return `<section class="report-depth"><h3>研究热点深读</h3><p class="helper">用题名证据梳理研究问题、技术路线和可对照阅读的文献。</p>
      ${data?.message?`<p class="helper" role="status">${esc(data.message)}</p>`:''}
      ${canAnalyze()?`<button class="button secondary" data-search-report-analysis="${esc(r.id)}" ${analyzing.has(r.id)?'disabled':''}>${running?'正在生成或检查结果…':'用 AI 生成深读'}</button>`:''}</section>`;
  }

  function renderReport(r) {
    const mode=r.mode==='manual'?'手动检索':r.mode==='today'?'当天筛选':'每日自动筛选';
    return `<article class="report-entry"><div class="report-entry-heading"><div><strong>${esc(r.query.from)} 至 ${esc(r.query.until)}</strong><p>${mode} · ${r.journals.length} 种期刊 · ${r.retrieved} 条题录 · ${esc(REPORT_STATUS[r.status]||r.status)}</p></div>
      <button type="button" class="button secondary" data-full-report="${esc(r.id)}">全部文献、下载与发送邮箱</button></div>
      <details class="search-report-item" data-search-report="${esc(r.id)}" ${expandedReports.has(r.id)?'open':''}><summary>检索明细 <span>${esc(reportTime(r.createdAt))}</span></summary>
      <div class="search-report-detail">
        <p>评分完成 ${r.screened} 条 · 达标 ${r.retained} 条 · 跳过已有题录 ${r.skipped} 条 · 待补评分 ${r.pendingFailures} 条</p>
        <p class="helper">研究方向：${esc(r.query.profile)} · 收录门槛 ${r.query.threshold}/10</p>
        ${r.window?`<p class="helper">更新窗口（UTC）：${esc(r.window.from)} 至 ${esc(r.window.until)}</p>`:''}
        ${r.legacy?'<p class="helper">旧任务仅记录启用报告后的进度，较早进度未追溯。</p>':''}
        ${r.error?`<p role="status">${esc(r.error)}</p>`:''}
        ${r.titleSampleCount?`<section class="title-hotspot-summary"><h3>标题研究热点</h3>
         <p class="helper">本次分析 ${r.titleSampleCount} 条题名。同一标题可命中多个热点。</p>
         ${r.intersections?.length?`<h4>研究对象与问题的交叉</h4><ul class="report-intersections">${r.intersections.slice(0,8).map(([label,count])=>`<li>${esc(label)} <strong>${count} 条</strong></li>`).join('')}</ul>`:''}
         <details><summary>查看关键词分布</summary><p>${r.titleTopics.map(([topic,count])=>esc(topic)+' '+count+' 条').join(' · ')||'尚无明确热点'}</p></details></section>`:''}
        ${deepReport(r)}
        <div class="search-report-journals">${r.journals.map(j=>`<article>
          <h3>${esc(j.name)} <small>本次获取 ${j.retrieved} 条</small></h3>
          <p>${j.topics.length?j.topics.map(([t,n])=>`${esc(t)} ${n}条`).join(' · '):'尚无题录样本'}</p>
          ${j.titleTopics?.length?`<p class="helper">标题热点 · ${j.titleTopics.slice(0,6).map(([t,n])=>esc(t)+' '+n+' 条').join(' · ')}</p>`:''}
          <p class="helper">完整完成：${esc(ranges(j.completed))}</p>
          <p class="helper">未完整完成${r.legacy?'或未记录':''}：${esc(ranges(j.remaining))}</p>
        </article>`).join('')}</div>
        <button class="button secondary" data-search-report-download="${esc(r.id)}">下载检索统计（Markdown）</button>
      </div>
    </details></article>`;
  }

  function render(enabled,{standalone=false}={}) {
    if (enabled&&!loaded&&!loading) void load();
    const latest=reports[0];
    return `${standalone?'<section class="discovery-search-panel search-report-panel"><div class="edition-heading"><div><h2>文献报告</h2><p>查看所选日期的日报，或打开下方任一次检索的完整报告。</p></div><button class="button primary" data-report-daily type="button">打开所选日期日报</button></div>':`<details class="discovery-search-panel search-report-panel" ${expanded?'open':''}>
      <summary><strong>检索报告与已检索范围</strong>
        ${latest?`<span class="helper">最近检索 ${esc(reportTime(latest.createdAt))}</span>`:''}
      </summary>`}
      <div class="section-header search-report-actions">
        <p class="helper">每次检索独立留存。接续任务会更新原报告，研究方向按本次题名与摘要统计。</p>
        <button class="button secondary" data-search-reports-refresh ${!enabled||loading?'disabled':''}>刷新报告</button>
      </div>
      ${!enabled?'<p>连接工作台后查看当前账号的检索报告。</p>':error?`<p role="status">${esc(error)}</p>`:loading&&!reports.length?'<p role="status">正在读取检索报告…</p>':!reports.length?'<p class="helper">还没有检索报告。</p>':''}
      ${reports.length?`<div class="search-report-list" role="region" aria-label="检索报告列表" tabindex="0">${reports.map(renderReport).join('')}</div>`:''}
      ${cursor?`<button class="button secondary" data-search-reports-more ${loading?'disabled':''}>${loading?'正在读取…':'加载更早报告'}</button>`:''}
    ${standalone?'</section>':'</details>'}`;
  }

  function bind(root) {
    const panel=root.querySelector('.search-report-panel');
    if (!panel) return;
    panel.ontoggle=()=>{if(panel.isConnected)expanded=panel.open;};
    for (const item of panel.querySelectorAll('[data-search-report]')) {
      item.ontoggle=()=>{
        if (!item.isConnected) return;
        if (item.open) expandedReports.add(item.dataset.searchReport);
        else expandedReports.delete(item.dataset.searchReport);
      };
    }
    panel.querySelector('[data-search-reports-refresh]')?.addEventListener('click',()=>void load());
    panel.querySelector('[data-search-reports-more]')?.addEventListener('click',()=>void load(true));
    for(const el of panel.querySelectorAll('[data-search-report-analysis]'))el.onclick=async()=>{
      const id=el.dataset.searchReportAnalysis,token=generation;
      if(analyzing.has(id))return;
      expandedReports.add(id);analyzing.add(id);refresh();
      try{
        const {report}=await api('/api/discovery/reports/'+encodeURIComponent(id)+'/analysis',{method:'POST'});
        if(token===generation)reports=reports.map(row=>row.id===id?report:row);
      }catch(error){
        if(token===generation){toast(error.message);await load();}
      }finally{if(token===generation){analyzing.delete(id);refresh();}}
    };
    for(const el of panel.querySelectorAll('[data-full-report]'))el.onclick=()=>openReport(el.dataset.fullReport);
    for (const el of panel.querySelectorAll('[data-search-report-download]')) {
      el.onclick=()=>{
        const report=reports.find(r=>r.id===el.dataset.searchReportDownload);
        if (!report) {toast('请刷新报告');return;}
        download(new Blob([searchReportMarkdown(report)],{type:'text/markdown;charset=utf-8'}),
          `研图-检索报告-${report.query.from}-${report.id.slice(0,8)}.md`);
      };
    }
  }

  return {render,bind,reset,reload:()=>load()};
}
