const compact=(value,limit=10000)=>String(value??'').replace(/\s+/gu,' ').trim().slice(0,limit);
const normalize=value=>compact(value).normalize('NFKC').toLowerCase();

export function rankLibraryCandidates(candidates,query,expanded) {
 const words=normalize(query).match(/[a-z0-9][a-z0-9-]+|\p{Script=Han}{2,}/gu)||[];
 const terms=[...new Set([normalize(query),...expanded.map(normalize),...words])].filter(Boolean).slice(0,28);
 const records=candidates.map(entry=>({entry,title:normalize(entry.title),overview:normalize(entry.context)}));
 const weights=terms.map(term=>{
  const occurrences=records.filter(r=>r.title.includes(term)||r.overview.includes(term)).length;
  return Math.log(1+(records.length+1)/(occurrences+1));
 });
 return records.map(record=>{
  const matched=[];
  const score=terms.reduce((sum,term,i)=>{
   const weight=record.title.includes(term)?4:record.overview.includes(term)?1:0;
   if(weight)matched.push(term);
   return sum+weights[i]*weight;
  },0);
  return {...record.entry,score,matched:matched.slice(0,5)};
 }).filter(record=>record.score>0).sort((a,b)=>b.score-a.score||a.title.localeCompare(b.title)).slice(0,24).map(row=>({...row,excerpt:searchExcerpt(row)}));
}

function searchExcerpt(row) {
 const source=compact(row.context);
 const term=row.matched.find(word=>source.toLowerCase().includes(word));
 if(!term)return '';
 const index=source.toLowerCase().indexOf(term),start=Math.max(0,index-42),end=Math.min(source.length,index+term.length+85);
 return (start?'…':'')+source.slice(start,end)+(end<source.length?'…':'');
}

export function createLibrarySearch({esc,getAccess,getCandidates,refresh,fixedKind=''}) {
 let expanded=false,query='',kind='',busy=false,status='',results=[],owner='';
 function syncOwner(){
  const account=getAccess().userStorageKey||'';
  if(account!==owner){owner=account;expanded=false;query=kind=status='';results=[];busy=false;}
 }
 function render(){
  syncOwner();
  const access=getAccess();
  return `<details class="panel library-ai-search" id="library-ai-search" ${expanded?'open':''}><summary>AI 模糊搜索</summary>
   ${access.authenticated&&access.aiEnabled?`<form id="library-ai-search-form">
    <label class="field"><span>描述方向、图表或方法</span><input class="input" name="query" type="search" maxlength="320" required value="${esc(query)}" placeholder="例如：比较不同电位的自由能图，或用机器学习势提取反应路径" ${busy?'disabled':''}></label>
    <label class="library-tool-field">搜索范围 <select class="select" name="kind" ${busy?'disabled':''}>${(fixedKind?[fixedKind]:['','论文','图表','方法']).map(value=>`<option value="${value}" ${value===kind?'selected':''}>${value||'全部'}</option>`).join('')}</select></label>
    <button class="button primary" type="submit" ${busy?'disabled':''}>${busy?'搜索中…':'AI 搜索'}</button>
   </form><p class="helper">AI 只扩展你输入的检索词。论文、图表和方法在研图内匹配，按相关性排序。</p>
   <p class="helper" role="status" ${status?'':'hidden'}>${esc(status)}</p>
   ${results.length?`<div class="library-search-results">${results.map(row=>`<article>
    <span class="status-badge">${esc(row.kind)}</span>
    <button class="text-link" type="button" data-action="${row.kind==='图表'?'figure':'paper'}" data-id="${esc(row.kind==='图表'?row.id:row.paperId)}">${esc(row.title)}</button>
    <p>${esc(row.paperTitle?row.paperTitle+' · ':'')}匹配 ${row.matched.map(esc).join('、')}</p>
    ${row.excerpt?`<blockquote>${esc(row.excerpt)}</blockquote>`:''}
    ${row.page?`<button class="text-link" type="button" data-action="pdf" data-id="${esc(row.paperId)}" data-page="${row.page}">查看原文第 ${row.page} 页</button>`:''}
   </article>`).join('')}</div>`:''}`:`<p class="helper">${access.authenticated?'当前账号或部署未启用付费 AI 搜索。':'登录并启用模型后可使用。'}</p>`}</details>`;
 }
 function bind(root){
  const details=root.querySelector('#library-ai-search'),form=details?.querySelector('form');
  if(!details)return;
  details.ontoggle=()=>{if(details.isConnected)expanded=details.open;};
  if(!form)return;
  form.elements.query.oninput=()=>{query=form.elements.query.value;};
  form.elements.kind.onchange=()=>{kind=fixedKind||form.elements.kind.value;};
  form.onsubmit=async event=>{
   event.preventDefault();
   if(busy)return;
   query=compact(form.elements.query.value,320);
   kind=fixedKind||form.elements.kind.value;
   if(!query)return;
   const candidates=getCandidates(kind);
   if(!candidates.length){status='当前文献库没有可搜索的记录。';results=[];refresh();return;}
   const account=owner,keep=()=>getAccess().userStorageKey===account;
   busy=true;expanded=true;results=[];status='正在扩展检索词…';refresh();
   try {
    const response=await fetch('/api/library-search',{method:'POST',credentials:'same-origin',
     headers:{'Content-Type':'application/json'},body:JSON.stringify({query}),signal:AbortSignal.timeout(45000)});
    const data=await response.json();
    if(!response.ok)throw Error(data.error?.message||'AI 搜索未完成。');
    if(!keep())return;
    results=rankLibraryCandidates(candidates,query,data.terms||[]);
    status=results.length?`推荐 ${results.length} 条相关记录。`:'暂未找到相关记录，可以换一种描述再试。';
   }catch(error){if(keep())status=error.message;}
   finally {if(keep()){busy=false;refresh();}}
  };
 }
 return {render,bind};
}
