export function createSingleDiscoveryUI({api,esc,getAccess,getProfile,refresh,onSaved}) {
 let owner='',query='',candidates=[],message='',operation='';
 const ids=new Map();

 function activate() {
  const key=getAccess().userStorageKey||'';
  if(key===owner)return;
  owner=key;
  query='';
  candidates=[];
  message='';
  operation='';
  ids.clear();
 }

 function render(enabled) {
  activate();
  const access=getAccess(),working=!!operation;
  if(!access.authenticated||access.staticReader)return '';
  const canAdd=enabled&&access.aiEnabled&&access.aiProvider==='zhipu';
  return `<section class="discovery-search-panel discovery-single-panel" aria-labelledby="discovery-single-title">
   <div class="discovery-panel-title"><h2 id="discovery-single-title">检索单篇论文</h2></div>
   <form id="discovery-single-form">
    <label class="discovery-field-label" for="discovery-single-query">DOI、论文标题或原文链接</label>
    <div class="discovery-single-controls">
     <input class="input" id="discovery-single-query" name="query" value="${esc(query)}" maxlength="1600"
      minlength="3" placeholder="例如 10.1038/s41467-026-79619-x" required ${working||!enabled?'disabled':''}>
     <button class="button secondary" type="submit" ${working||!enabled?'disabled':''}>${operation==='lookup'?'正在检索…':'检索'}</button>
    </div>
   </form>
   ${message?`<p class="helper" role="status">${esc(message)}</p>`:''}
   ${candidates.length?`<ul class="discovery-single-matches">${candidates.map(p=>`<li>
     <div><strong>${esc(p.titleEn)}</strong>
      <small>${esc([p.journal,p.publishedDate,p.doi].filter(Boolean).join(' · '))}</small>
     </div>
     ${p.alreadyCollected?'<span class="helper">已收录</span>':
      `<button type="button" class="button primary" data-discovery-single-add="${esc(p.doi)}"
        ${working||!canAdd?'disabled':''}>评分并加入</button>`}
    </li>`).join('')}</ul>`:''}
  </section>`;
 }

 const current=key=>key===(getAccess().userStorageKey||'');
 const post=(path,input)=>api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});

 async function lookup() {
  if(operation||query.trim().length<3)return;
  const key=owner;
  message='';
  operation='lookup';
  candidates=[];
  refresh();
  try {
   const result=await post('/api/discovery/lookup',{query:query.trim()});
   if(!current(key))return;
   candidates=result.entries;
   if(!candidates.length)message=result.match==='link'?'未从该链接识别到论文，请试试 DOI 或原题。':'未找到匹配的题录，请核对 DOI 或试试完整原题。';
  } catch(error) {
   if(current(key))message=error.message;
  } finally {
   if(current(key)){operation='';refresh();}
  }
 }

 async function add(doi,root) {
  if(operation)return;
  const key=owner,profile=getProfile(root);
  const requestId=ids.get(doi)||crypto.randomUUID();
  ids.set(doi,requestId);
  message='正在按当前研究方向评分并保存…';
  operation='add';
  refresh();
  try {
   const result=await post('/api/discovery/add',{doi,profile,requestId});
   if(!current(key))return;
   if(result.entries.length){
    for(const entry of result.entries)await onSaved(entry);
    message='已加入高分题录 · 相关性 '+result.entries[0].score+'/10。';
   }else if(result.skipped){
    message='这篇论文已有题录或入库记录。';
   }else{
    ids.delete(doi);
    throw Error('本次未获得有效评分，请重试。');
   }
   candidates=candidates.map(entry=>entry.doi===doi?{...entry,alreadyCollected:true}:entry);
  }catch(error){
   if(current(key))message=error.message;
  }finally{
   if(current(key)){operation='';refresh();}
  }
 }

 function bind(root) {
  const form=root.querySelector('#discovery-single-form');
  if(!form)return;
  form.elements.query.oninput=()=>{query=form.elements.query.value;};
  form.onsubmit=event=>{event.preventDefault();query=form.elements.query.value;void lookup();};
  for(const button of root.querySelectorAll('[data-discovery-single-add]')){
   button.onclick=()=>void add(button.dataset.discoverySingleAdd,root);
  }
 }

 return {render,bind};
}
