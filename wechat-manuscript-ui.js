import {WECHAT_BODY_LIMIT,wechatPreflight} from './wechat-preflight.js';

export const escapeWechat = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function showWechatPreflight(session, target, hasCover = !!session.assets.length) {
 const prepared = new Set(session.images.values());
 const blocks = session.blocks.map(block=>block.type==='image'&&!prepared.has(block.url)?{...block,url:''}:block);
 const result = wechatPreflight(blocks,{reportOnly:session.reportOnly,cover:hasCover});
 if (target) target.innerHTML = `<strong>导出前检查</strong><span class="helper"> · 排版正文约 ${result.characters.toLocaleString()} / ${WECHAT_BODY_LIMIT.toLocaleString()} 字符</span>${result.warnings.length
  ? '<ul>'+result.warnings.map(({label,detail})=>`<li><b>${label}</b> ${escapeWechat(detail)}</li>`).join('')+'</ul>'
  : '<p class="helper">图表、图注、DOI 和正文长度检查通过。</p>'}`;
 return result;
}

export function manuscriptChanges(previous,current){
 if(!previous)return ['首次保存'];
 const labels=[];
 for(const [key,label] of [['title','标题'],['digest','摘要'],['author','作者']]){
  if((previous.fields?.[key]||'')!==(current.fields?.[key]||''))labels.push(label+'已改');
 }
 if(previous.coverId!==current.coverId||previous.customCover!==current.customCover)labels.push('封面已改');
 for(const [images,label] of [[false,'正文'],[true,'图表与图注']]){
  const values=d=>(d.blocks||[]).filter(b=>(b.type==='image')===images).map(b=>JSON.stringify(b));
  const a=values(previous),b=values(current);
  if(a.length!==b.length)labels.push(label+'数量 '+a.length+' → '+b.length);
  else {const changed=a.filter((value,i)=>value!==b[i]).length;if(changed)labels.push(label+'改动 '+changed+' 处');}
 }
 return labels.length?labels:['内容一致'];
}

function manuscriptComparison(before,after){
 const rows=[];
 const add=(label,oldValue,newValue)=>{
  if(oldValue!==newValue)rows.push(`<dt>${escapeWechat(label)}</dt><dd>上一版　${escapeWechat(oldValue||'（空）')}</dd><dd>此版　${escapeWechat(newValue||'（空）')}</dd>`);
 };
 for(const [key,label] of [['title','标题'],['digest','摘要'],['author','作者']])add(label,before.fields?.[key],after.fields?.[key]);
 if(before.customCover!==after.customCover||before.coverId!==after.coverId)rows.push('<dt>封面已更换</dt>');
 const describe=block=>block?[block.label,block.figureLabel,block.text,...(block.items||[]),block.figureId,block.url].filter(Boolean).join(' · ')||block.type:'';
 const a=before.blocks||[],b=after.blocks||[];
 // Skip an unchanged suffix when a paragraph is inserted in the middle.
 let endA=a.length,endB=b.length;
 while(endA&&endB&&JSON.stringify(a[endA-1])===JSON.stringify(b[endB-1])){endA--;endB--;}
 for(let i=0;i<Math.max(endA,endB);i++){
  const oldBlock=i<endA?a[i]:null,newBlock=i<endB?b[i]:null;
  add('正文第 '+(i+1)+' 项',describe(oldBlock),describe(newBlock));
 }
 return rows.length?'<dl>'+rows.join('')+'</dl>':'<p>文字内容一致。</p>';
}

export const manuscriptControls = () => `<section class="wechat-manuscript">
 <div class="action-row"><button class="button secondary" type="button" data-manuscript-save>保存版本</button>
 <span class="helper" data-manuscript-status role="status"></span></div>
 <details><summary>版本历史</summary><div data-manuscript-history></div></details>
 </section>`;

export function createManuscript(session, owner) {
 const documentId = session.reportOnly ? 'review:'+session.dates.join(',') : 'paper:'+session.id;
 const localKey = 'chemlens:manuscript:'+owner+':'+documentId;
 const path = '/api/wechat/manuscript?'+new URLSearchParams({document:documentId});
 let versions = [], base = '', pending = null, group = crypto.randomUUID(), timer, inFlight;
 let active, redraw, status = '', conflict = false, localSaved = true;
 const apply = draft => {
  session.wechatFields = draft.fields;
  session.bodyEdited = !!draft.blocks;
  if (session.bodyEdited) session.blocks = draft.blocks.map(block => {
   if (block.type !== 'image') return {...block};
   const url = session.images.get(block.figureId);
   return {...block,url:url||''};
  });
  session.coverId = draft.coverId;
  session.customCover = draft.customCover;
  redraw?.();
 };
 const snapshot = () => ({
  blocks:session.blocks.map(block => {
   if (block.type !== 'image') return block;
   const {url,...data} = block;
   return {...data,figureId:block.figureId || [...session.images].find(([,src])=>src===url)?.[0] || ''};
  }),
  fields:session.wechatFields || null, coverId:session.coverId || '', customCover:session.customCover || '',
 });
 function journal(clearId) {
  try {
   if (pending) localStorage.setItem(localKey,JSON.stringify(pending));
   else if (JSON.parse(localStorage.getItem(localKey)||'null')?.id===clearId) localStorage.removeItem(localKey);
   localSaved = true;
  } catch {localSaved = false;}
 }
 async function api(options) {
  const response = await fetch(path,{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(10000),...options});
  const data = await response.json();
  if (!response.ok) {
   const error = Error(data.error?.message || '稿件版本暂未保存。');
   error.status = response.status;
   throw error;
  }
  return data.versions;
 }
 let paintedVersions;
 function paint() {
  if (!active?.isConnected) return;
  active.querySelector('[data-manuscript-status]').textContent = status;
  active.querySelector('[data-manuscript-save]').disabled = !!inFlight;
  if(paintedVersions===versions&&active.querySelector('[data-manuscript-history]').childNodes.length)return;
  paintedVersions=versions;
  active.querySelector('[data-manuscript-history]').innerHTML = versions.length ? versions.map((version,index)=>`<div class="wechat-version-row"><span>${escapeWechat(new Date(version.savedAt).toLocaleString())} · ${escapeWechat(version.draft.fields?.title || '论文正文')}${index===0?' · 最新版':''}<small> · ${escapeWechat(manuscriptChanges(versions[index+1]?.draft,version.draft).join('、'))}</small></span>${versions[index+1]?`<details data-manuscript-diff="${index}"><summary>比较改动</summary><div></div></details>`:''}<button type="button" class="button secondary" data-manuscript-restore="${index}">恢复此版</button></div>`).join('') : '<p class="helper">保存后可在这里找回之前的版本。</p>';
 }
 async function flush() {
  if (!pending || inFlight || conflict) return;
  const edit = pending;
  status = '正在保存版本…';
  inFlight = api({method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(edit)});
  paint();
  try {
   versions = await inFlight;
   const committed = versions.find(version=>version.id===edit.id);
   base = committed?.id || versions[0]?.id || '';
   if (pending.id === edit.id) pending = null;
   else pending.base = base;
   journal(edit.id);
   status = '已保存 · '+new Date(committed?.savedAt || Date.now()).toLocaleTimeString();
  } catch (error) {
   conflict = error.status === 409;
   status = error.status >= 400 ? error.message : '云端暂未连接。';
   status += localSaved ? ' 本次编辑保存在此浏览器。' : ' 请保持页面打开，连接恢复后再保存。';
  } finally {
   inFlight = null;
   paint();
   if (pending && pending.id !== edit.id && !conflict) void flush();
  }
 }
 function change() {
  pending = {id:crypto.randomUUID(),group,base,draft:snapshot()};
  journal();
  status = conflict ? '云端另有更新，点击「保存版本」将本机修改加入历史。' : localSaved ? '本机已保留，等待同步…' : '正在等待云端保存…';
  paint();
  clearTimeout(timer);
  timer = setTimeout(()=>void flush(),700);
 }
 async function load() {
  try {pending = JSON.parse(localStorage.getItem(localKey)||'null');} catch {}
  try {
   versions = await api();
   base = versions[0]?.id || '';
   if (pending && versions.some(version=>version.id===pending.id)) {const id=pending.id;pending=null;journal(id);}
  } catch { status = '暂未读到云端版本。'; }
  const draft = pending?.draft || versions[0]?.draft;
  if (draft) apply(draft);
  if (pending) void flush();
  else if (draft) status = '已恢复最近保存的版本';
 }
 function bind(container, onRestore, beforeSave = () => {}) {
  active = container.querySelector('.wechat-manuscript');
  redraw = onRestore;
  if (!active) return;
  paint();
  active.onclick = async event => {
   const comparison=event.target.closest('[data-manuscript-diff] > summary');
   if(comparison){
    const details=comparison.parentElement,index=Number(details.dataset.manuscriptDiff);
    const container=details.querySelector('div');
    if(!container.childNodes.length)container.innerHTML=manuscriptComparison(versions[index+1].draft,versions[index].draft);
    return;
   }
   const restore = event.target.closest('[data-manuscript-restore]');
   if (restore) {
    const version = versions[Number(restore.dataset.manuscriptRestore)];
    if (!version) return;
    if (pending) {
     await inFlight?.catch(()=>{});
     await flush();
     if (pending) {status = '请先保存当前编辑，再恢复历史版本。';paint();return;}
    }
    group = crypto.randomUUID();
    apply(structuredClone(version.draft));
    change();
    await flush();
    return;
   }
   if (!event.target.closest('[data-manuscript-save]') || inFlight) return;
   if (conflict) {
    try {
     versions = await api();
     base = versions[0]?.id || '';
     conflict = false;
     group = crypto.randomUUID();
    } catch {status = '暂未读到云端版本，本机编辑仍保留。';paint();return;}
   }
   beforeSave();
   if(!pending && versions[0] && JSON.stringify(versions[0].draft) === JSON.stringify(snapshot())){
    group = crypto.randomUUID();
    status = '当前内容已保存';
    paint();
    return;
   }
   change();
   await flush();
   group = crypto.randomUUID();
  };
 }
 return {load,bind,change};
}
