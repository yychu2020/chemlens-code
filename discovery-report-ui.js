import {REPORT_STATUS,reportTime,searchReportMarkdown} from './discovery-report.js';

export function createSearchReportUI({api,esc,download,toast,refresh}) {
  let reports=[],cursor='',loaded=false,loading=false,error='',generation=0,expanded=false;
  const expandedReports=new Set();

  function reset() {
    generation++;
    reports=[];
    cursor='';
    loaded=false;
    loading=false;
    error='';
    expanded=false;
    expandedReports.clear();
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

  function renderReport(r) {
    const mode=r.mode==='manual'?'手动检索':r.mode==='today'?'当天筛选':'每日自动筛选';
    return `<details class="search-report-item" data-search-report="${esc(r.id)}" ${expandedReports.has(r.id)?'open':''}>
      <summary><strong>${esc(reportTime(r.createdAt))} · ${esc(REPORT_STATUS[r.status]||r.status)}</strong>
      <span>${mode} · ${esc(r.query.from)} 至 ${esc(r.query.until)} · ${r.journals.length} 种期刊 · 获取 ${r.retrieved} 条</span></summary>
      <div class="search-report-detail">
        <p>评分完成 ${r.screened} 条 · 达标 ${r.retained} 条 · 跳过已有题录 ${r.skipped} 条 · 待补评分 ${r.pendingFailures} 条</p>
        <p class="helper">研究方向：${esc(r.query.profile)} · 收录门槛 ${r.query.threshold}/10</p>
        ${r.window?`<p class="helper">更新窗口（UTC）：${esc(r.window.from)} 至 ${esc(r.window.until)}</p>`:''}
        ${r.legacy?'<p class="helper">旧任务仅记录启用报告后的进度，较早进度未追溯。</p>':''}
        ${r.error?`<p role="status">${esc(r.error)}</p>`:''}
        <div class="search-report-journals">${r.journals.map(j=>`<article>
          <h3>${esc(j.name)} <small>本次获取 ${j.retrieved} 条</small></h3>
          <p>${j.topics.length?j.topics.map(([t,n])=>`${esc(t)} ${n}条`).join(' · '):'尚无题录样本'}</p>
          <p class="helper">完整完成：${esc(ranges(j.completed))}</p>
          <p class="helper">未完整完成${r.legacy?'或未记录':''}：${esc(ranges(j.remaining))}</p>
        </article>`).join('')}</div>
        <button class="button secondary" data-search-report-download="${esc(r.id)}">下载检索报告</button>
      </div>
    </details>`;
  }

  function render(enabled) {
    if (enabled&&!loaded&&!loading) void load();
    const latest=reports[0];
    return `<details class="discovery-search-panel search-report-panel" ${expanded?'open':''}>
      <summary><strong>检索报告与已检索范围</strong>
        ${latest?`<span class="helper">最近检索 ${esc(reportTime(latest.createdAt))}</span>`:''}
      </summary>
      <div class="section-header search-report-actions">
        <p class="helper">每次检索独立留存。接续任务会更新原报告，研究方向按本次题名与摘要统计。</p>
        <button class="button secondary" data-search-reports-refresh ${!enabled||loading?'disabled':''}>刷新报告</button>
      </div>
      ${!enabled?'<p>连接工作台后查看当前账号的检索报告。</p>':error?`<p role="status">${esc(error)}</p>`:loading&&!reports.length?'<p role="status">正在读取检索报告…</p>':!reports.length?'<p class="helper">还没有检索报告。</p>':''}
      ${reports.length?`<div class="search-report-list" role="region" aria-label="检索报告列表" tabindex="0">${reports.map(renderReport).join('')}</div>`:''}
      ${cursor?`<button class="button secondary" data-search-reports-more ${loading?'disabled':''}>${loading?'正在读取…':'加载更早报告'}</button>`:''}
    </details>`;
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
