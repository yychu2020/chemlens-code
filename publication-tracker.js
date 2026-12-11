import {normalizeDOI} from './paper-identity.js';
export function createPublicationTracker({esc,getAccess,getPaper,refresh,toast}){
 let records=[],loading=false,loaded=false,error='',owner='';const busy=new Set();
 function current(p){return records.find(r=>p.doi&&r.doi===normalizeDOI(p.doi))||records.find(r=>r.paperId===p.id)||{paperId:p.id,doi:p.doi||'',published:false,url:''};}
 async function request(options){const r=await fetch('/api/paper-publications',{credentials:'same-origin',...options}),d=await r.json();if(!r.ok)throw Error(d.error?.message||'发表信息暂未保存。');return d;}
 function load(){const a=getAccess();if(!a.authenticated||a.staticReader)return;if(owner!==a.userStorageKey){records=[];loaded=false;owner=a.userStorageKey;}if(loading||loaded)return;loading=true;request().then(d=>{records=d.records||[];loaded=true;error='';refresh();}).catch(e=>{error=e.message;loaded=true;refresh();}).finally(()=>loading=false);}
 function renderExport(p){
  const a=getAccess();if(!a.authenticated||a.staticReader)return '';
  const record=current(p),exported=!!record.exportedAt;
  const receipt=exported?[record.exportedAccount,new Date(record.exportedAt).toLocaleString('zh-CN')].filter(Boolean).join(' · '):'';
  return `<label class="paper-export-status" title="${exported?'微信已确认创建草稿':'微信确认创建草稿后自动打钩'}"><input type="checkbox" data-paper-exported="${esc(p.id)}" ${exported?'checked':''} disabled> 已导出到公众号${receipt?` · ${esc(receipt)}`:''} </label>${record.unconfirmedAccounts?.length?'<a href="#wechat?section=reconcile">结果待确认 · 去对账</a>':''}`;
 }
 function render(p,{showExport=true}={}){const a=getAccess();if(!a.authenticated||a.staticReader)return '';load();const r=current(p);return `<section class="paper-publication" aria-label="公众号发表记录"><div class="publication-status-row"><label><input type="checkbox" data-publication-check="${esc(p.id)}" ${r.published?'checked':''} ${!loaded||busy.has(p.id)?'disabled':''}> 已发公众号</label>${showExport?renderExport(p):''}${r.url?`<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer" class="publication-open">查看公众号文章</a>`:''}<span class="publication-feedback">${busy.has(p.id)?'保存中…':!loaded?'读取中…':error?'暂未连接':''}</span></div><details><summary>公众号链接${r.url?' · 已填写':''}</summary><form data-publication-form="${esc(p.id)}"><input type="url" name="url" class="input" value="${esc(r.url)}" placeholder="https://mp.weixin.qq.com/s/…" aria-label="公众号文章链接" maxlength="3000"><button class="button secondary" type="submit" ${!loaded||busy.has(p.id)?'disabled':''}>保存链接</button></form></details></section>`;}
 async function update(id,changes){const p=getPaper(id);if(!p||busy.has(id))return;busy.add(id);try{const before=current(p),d=await request({method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({paperId:id,doi:p.doi||'',published:before.published,url:before.url,...changes})});records=records.filter(r=>r.paperId!==id&&(!p.doi||r.doi!==normalizeDOI(p.doi)));records.push(d.record);error='';toast('公众号发表信息已保存到账号');}catch(e){toast(e.message);}finally{busy.delete(id);refresh();}}
 function bind(root){for(const el of root.querySelectorAll('[data-publication-check]'))el.onchange=()=>void update(el.dataset.publicationCheck,{published:el.checked});for(const form of root.querySelectorAll('[data-publication-form]'))form.onsubmit=e=>{e.preventDefault();void update(form.dataset.publicationForm,{url:form.elements.url.value.trim()});};}
 function acceptExport(record){
  if(!record?.exportedAt&&!record?.unconfirmedAccounts?.length)return;
  records=records.filter(r=>r.paperId!==record.paperId&&(!record.doi||r.doi!==record.doi));
  records.push(record);refresh();
 }
 return {load,render,renderExport,bind,acceptExport,needsCheck:p=>!!current(p).unconfirmedAccounts?.length,isPublished:p=>current(p).published,isExported:p=>!!current(p).exportedAt};
}
