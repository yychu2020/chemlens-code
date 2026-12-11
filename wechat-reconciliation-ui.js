import {escapeWechat as esc} from './wechat-manuscript-ui.js';
import {normalizeDOI,paperSourceDOI} from './paper-identity.js';

export function openWechatReconciliation({api,modal,accounts,defaultAccountId,getPapers,onDraftCreated}) {
 const papers = (getPapers?.() || []).map(paper => ({
  id:paper.id,doi:paperSourceDOI(paper)||normalizeDOI(paper.doi),label:paper.chineseTitle||paper.title||paper.englishTitle,
  englishTitle:paper.englishTitle||'',
 }));
 const choices = new Map(papers.map((paper,index)=>[`${paper.label}${paper.doi?' · '+paper.doi:''} · #${index+1}`,paper]));
 const paperLabels = new Map(papers.map(paper=>[paper.id,paper.label]));
 modal('旧草稿对账',`<section id="wechat-reconciliation">
  <p class="helper">从所选公众号读取草稿箱。请为每篇草稿选择对应文献，再统一确认「已导出」状态。</p>
  <div class="action-row"><label>公众号 <select class="select" data-reconcile-account>${accounts.map(item=>`<option value="${esc(item.id)}" ${item.id===defaultAccountId?'selected':''}>${esc(item.name)}</option>`).join('')}</select></label>
   <button type="button" class="button secondary" data-reconcile-read>重新读取草稿箱</button>
   <a class="button ghost" href="https://mp.weixin.qq.com/" target="_blank" rel="noopener noreferrer">打开公众号后台</a>
  </div>
  <p class="hint" data-reconcile-status role="status"></p>
  <datalist id="wechat-reconciliation-papers">${[...choices].map(([value,paper])=>`<option value="${esc(value)}" label="${esc(paper.englishTitle)}"></option>`).join('')}</datalist>
  <div data-reconcile-list></div>
  <div class="action-row">
   <button type="button" class="button secondary" data-reconcile-prev disabled>上一页</button>
   <button type="button" class="button secondary" data-reconcile-next disabled>下一页</button>
   <button type="button" class="button primary" data-reconcile-apply disabled>确认并批量补标</button>
  </div>
 </section>`,{wide:true,kind:'wechat-reconciliation'});
 const panel = document.querySelector('#wechat-reconciliation'), field = key=>panel.querySelector(`[data-reconcile-${key}]`);
 const select = field('account'), list = field('list'), status = field('status'), apply = field('apply');
 let page, busy = false;
 const selected = () => [...list.querySelectorAll('input[data-reconcile-picker]')].flatMap(input=>{
  const paper = choices.get(input.value.trim());
  const draft = page?.rows[Number(input.dataset.reconcilePicker)];
  return paper && draft ? [{paperId:paper.id,doi:paper.doi,mediaId:draft.mediaId,index:draft.index,title:draft.title}] : [];
 });
 function controls() {
  for (const key of ['read','account']) field(key).disabled = busy;
  field('prev').disabled = busy || !page?.offset;
  field('next').disabled = busy || !page?.hasMore;
  const count = selected().length;
  apply.disabled = busy || !count;
  apply.textContent = count ? `确认并补标 ${count} 篇` : '确认并批量补标';
  for (const input of list.querySelectorAll('input')) input.disabled = busy;
 }
 function draw() {
  list.innerHTML = page.rows.map((row,index)=>{
   const doi = normalizeDOI(row.sourceURL);
   return `<article class="wechat-reconciliation-row">
    <div><strong>${esc(row.title)}</strong>
     <p class="helper">${row.updatedAt?'草稿更新于 '+esc(new Date(row.updatedAt).toLocaleString()):''}
     ${doi?` · <a href="https://doi.org/${esc(doi.split('/').map(encodeURIComponent).join('/'))}" target="_blank" rel="noopener noreferrer">${esc(doi)}</a>`:''}</p></div>
    ${row.match?.completed ? `<span class="helper">已补标 · ${esc(paperLabels.get(row.match.paperId)||row.match.paperId)}</span>`
     : `<label class="field"><span>对应文献</span><input type="search" class="input" list="wechat-reconciliation-papers" data-reconcile-picker="${index}" placeholder="输入题名或 DOI 后选择" value="${esc(row.selection||'')}" autocomplete="off"></label>`}
    ${row.error?`<p class="helper">${esc(row.error)}</p>`:''}</article>`;
  }).join('') || '<p class="helper">此页没有草稿文章。</p>';
 }
 async function load(offset = 0) {
  if (busy) return;
  busy = true;
  page = null;
  list.innerHTML = '';
  controls();
  status.textContent = '正在读取公众号草稿箱…';
  try {
   const result = await api('reconciliation?'+new URLSearchParams({accountId:select.value,offset}));
   if (!panel.isConnected) return;
   page = result;
   draw();
   status.textContent = `第 ${Math.floor(offset/result.pageSize)+1} 页 · ${result.rows.length} 篇草稿文章`;
  } catch (error) {status.textContent = error.message;}
  finally {busy = false;controls();}
 }
 apply.onclick = async () => {
  const pairs = selected();
  if (busy || !pairs.length) return;
  busy = true;
  controls();
  status.textContent = '正在保存确认的对应关系…';
  try {
   const result = await api('reconciliation',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({accountId:select.value,offset:page.offset,pairs})});
   let saved = 0;
   for (const item of result.results) {
    const pair = pairs[item.position], row = page.rows.find(draft=>draft.mediaId===pair.mediaId && draft.index===pair.index);
    if (item.record) {saved++;row.match = {paperId:pair.paperId,completed:true};row.error = '';onDraftCreated?.(item.record);}
    else row.error = item.error;
   }
   draw();
   status.textContent = `已补标 ${saved} 篇`+(saved===pairs.length?'。':`，${pairs.length-saved} 篇待处理，请查看对应行。`);
  } catch (error) {status.textContent = error.message;}
  finally {busy = false;controls();}
 };
 list.oninput = event=>{
  const row = page?.rows[Number(event.target.dataset.reconcilePicker)];
  if (row) row.selection = event.target.value;
  controls();
 };
 select.onchange = field('read').onclick = ()=>void load();
 field('prev').onclick = ()=>void load(Math.max(0,page.offset-page.pageSize));
 field('next').onclick = ()=>void load(page.offset+page.pageSize);
 void load();
}
