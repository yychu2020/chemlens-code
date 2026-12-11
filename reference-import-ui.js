import {PDF_TRANSFER_TIMEOUT_MS} from './pdf-upload-limits.js';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function createReferenceImport({getAccess,onImported,modal,toast,getEntry,onPipeline=()=>{}}) {
 const requests=new Map(),pending=new Set(),browserRequests=new Map();
 let pumping=false,pipeline=null,batchRunning=false;

 function browserReference(requestId,doi) {
  const request=browserRequests.get(requestId);
  return request&&request.doi===doi&&request.owner===getAccess().userStorageKey?request:null;
 }

 async function transferFromCampus(p,status,{requestId,owner,analyze}) {
  browserRequests.set(requestId,{requestId,doi:p.doi,title:p.titleZh||p.titleEn,owner,analyze});
  status.textContent='正在通过浏览器获取正文 PDF…';
  try {
   await new Promise((resolve,reject)=>{
    let timer;
    const finish=error=>{clearTimeout(timer);window.removeEventListener('message',receive);if(error)reject(Error(error));else resolve();};
    const receive=event=>{
     if(event.source!==window||event.origin!==location.origin||event.data?.requestId!==requestId)return;
     if(event.data.type==='CHEMLENS_REFERENCE_ACK'){
      clearTimeout(timer);
      timer=setTimeout(()=>finish('浏览器读取原文超时，请稍后重试。'),270000);
     }
     if(event.data.type==='CHEMLENS_REFERENCE_RESULT'){
      const error=event.data.error||'浏览器未获得正文 PDF。';
      finish(event.data.ok?'':error.includes('或在原文选项中选择其他可用版本')
       ?'浏览器仍在运行旧版转存工具，请重新加载新版扩展后刷新研图。':error);
     }
    };
    window.addEventListener('message',receive);
    timer=setTimeout(()=>finish('未连接到浏览器转存工具，请加载扩展后刷新研图。'),2500);
    window.postMessage({type:'CHEMLENS_START_REFERENCE_BACKGROUND',requestId,doi:p.doi},location.origin);
   });
   status.textContent=analyze?'PDF 已加入入库和 AI 解读队列。':'PDF 已加入入库队列。';
  } finally {
   browserRequests.delete(requestId);
  }
 }

 async function api(path,options={},timeoutMs=120000) {
  const response=await fetch(path,{credentials:'same-origin',...options,signal:AbortSignal.timeout(timeoutMs)});
  const data=await response.json();
  if(!response.ok){
   const error=Error(data.error?.message||'原文转存失败。');
   error.details=data;
   throw error;
  }
  return data;
 }

 async function transfer(p,button,status,analyze,{quiet=false}={}) {
  const access=getAccess(),owner=access.userStorageKey;
  if(!access.authenticated){status.textContent='请先登录研图后转存。';return 'failed';}
  const key=owner+'|'+p.doi;
  if(pending.has(key)){status.textContent='正在转存这篇论文…';return 'skipped';}
  pending.add(key);
  const requestId=requests.get(key)||crypto.randomUUID();
  requests.set(key,requestId);
  if(button)button.disabled=true;
  status.textContent='正在获取正文 PDF。较大的文件可能需要几分钟…';
  try {
   let result;
   try {
    result=await api('/api/reference-import',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({doi:p.doi,title:p.titleZh||p.titleEn,requestId,analyze})},PDF_TRANSFER_TIMEOUT_MS+65000);
   } catch(error) {
    if(error.details?.error?.code==='DUPLICATE_PAPER'){
     status.textContent='文献已经收录，已跳过。';
     if(!quiet)toast(status.textContent);
     return 'skipped';
    }
    if(!error.details?.needsBrowser||getAccess().userStorageKey!==owner)throw error;
    await transferFromCampus(p,status,{requestId,owner,analyze});
    return 'saved';
   }
   if(getAccess().userStorageKey!==owner)return 'skipped';
   await onImported(result);
   status.textContent=analyze?'PDF 已保存，可在待解读文献查看进度。':'PDF 已保存，可在待解读文献中打开。';
   if(!quiet)toast(status.textContent);
   return 'saved';
  } catch(error) {
   status.textContent=error.message;
   return 'failed';
  } finally {
   pending.delete(key);
   if(button)button.disabled=false;
  }
 }

 async function pump(){if(pumping||!getAccess().isCatalogAdmin||!getAccess().aiEnabled)return;pumping=true;const owner=getAccess().userStorageKey;try{for(let i=0;i<1000;i++){if(!getAccess().authenticated||getAccess().userStorageKey!==owner||!getAccess().aiEnabled)break;pipeline=await api('/api/oa-pipeline/step',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});onPipeline(pipeline);if(!pipeline.pending)break;await new Promise(r=>setTimeout(r,pipeline.retryAfterMs||5000));}}catch(e){pipeline={...(pipeline||{}),error:e.message};onPipeline(pipeline);}finally{pumping=false;}}
 function enqueue(){void pump();}

 function openBatch(dois,onDone){
  if(batchRunning)return toast('已有批量转存任务在运行。');
  const entries=[...new Set(dois)].map(getEntry).filter(Boolean);
  if(!entries.length)return;
  const owner=getAccess().userStorageKey,aiEnabled=getAccess().aiEnabled;
  modal('批量导入文献库',`<p>按顺序处理 ${entries.length} 篇候选。系统先尝试直接获取 PDF，需要时使用已安装的校园网转存工具。重复、失败和已入队结果会逐条标明。</p>
    ${aiEnabled?'<label><input id="batch-reference-analyze" type="checkbox" checked> 转存后提交 AI 解读</label>':''}
    <ol class="reference-batch-list">${entries.map((entry,index)=>`<li><strong>${esc(entry.titleZh||entry.titleEn)}</strong><p class="helper" data-reference-batch-status="${index}">等待导入</p></li>`).join('')}</ol>
    <p id="reference-batch-progress" class="helper" role="status"></p>
    <div class="dialog-footer"><button class="button secondary" data-action="close">关闭</button><button class="button primary" id="reference-batch-confirm">开始导入</button></div>`,{wide:true,kind:'reference-batch'});
  const button=document.querySelector('#reference-batch-confirm'),progress=document.querySelector('#reference-batch-progress');
  const statuses=[...document.querySelectorAll('[data-reference-batch-status]')];
  button.onclick=async()=>{
   if(batchRunning)return;
   const checkbox=document.querySelector('#batch-reference-analyze');
   const analyze=Boolean(checkbox?.checked)&&Boolean(getAccess().aiEnabled);
   if(checkbox)checkbox.disabled=true;
   batchRunning=true;button.disabled=true;
   const saved=[];let skipped=0,failed=0;
   try{
    for(const [index,entry] of entries.entries()){
     if(getAccess().userStorageKey!==owner||!getAccess().authenticated)break;
     const result=await transfer(entry,null,statuses[index],analyze,{quiet:true});
     if(result==='saved')saved.push(entry.doi);
     else if(result==='skipped')skipped++;
     else failed++;
     progress.textContent=`已处理 ${index+1}/${entries.length} 篇。`;
    }
    progress.textContent=`已保存或入队 ${saved.length} 篇 · 跳过 ${skipped} 篇 · 失败 ${failed} 篇。`;
    if(getAccess().userStorageKey===owner)onDone?.(saved);
    toast(progress.textContent);
   }finally{batchRunning=false;}
  };
 }
 async function open(doi,{automatic=false}={}) {
  const p=getEntry(doi);
  if(!p)return;
  const {aiEnabled}=getAccess();
  modal('获取原文并转存',`
   <h3>${esc(p.titleZh||p.titleEn)}</h3><p>DOI: ${esc(p.doi)}</p>
   <p id="reference-access-status" class="helper" role="status">${automatic?'':'正在查询开放获取版本…'}</p>
   <div class="action-row">
    <button class="button primary" type="button" id="reference-save">一键转存</button>
    ${aiEnabled?'<label><input id="reference-analyze" type="checkbox" checked> 转存后自动解读</label>':''}
   </div>
   <p id="reference-transfer-status" class="helper" role="status"></p>
   <div id="reference-access-options"></div>
   <section class="reference-browser-import">
    <details>
     <summary>校园网／WebVPN 转存工具</summary>
     <p class="helper">服务器无法直取时，研图会自动尝试用当前浏览器的机构访问权限获取全文。解压工具，在 Chrome／Edge 的扩展管理页打开“开发者模式”，点击“加载已解压的扩展程序”。更新后请重新加载扩展并刷新研图。</p>
     <a class="button secondary" href="assets/chemlens-browser-import.zip" download>下载浏览器转存工具</a>
    </details>
    <a class="button secondary" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">打开出版社／机构原文</a>
   </section>`,{kind:'reference-import'});
  const button=document.querySelector('#reference-save'),status=document.querySelector('#reference-transfer-status');
  const accessStatus=document.querySelector('#reference-access-status'),options=document.querySelector('#reference-access-options');
  const analyze=document.querySelector('#reference-analyze'),run=()=>transfer(p,button,status,!!analyze?.checked&&!!getAccess().aiEnabled);
  if(!button||!status)return;
  button.onclick=run;
  if(automatic){await run();return;}
  try {
   const data=await api('/api/reference-access?'+new URLSearchParams({doi:p.doi}));
   accessStatus.textContent=data.isOA?(data.canImport?'开放获取 · 可尝试直接转存':'开放获取 · 可尝试浏览器转存'):'可使用浏览器的机构访问权限转存。';
   if(data.isOA&&data.pdfURLs.length){
    options.innerHTML=`<a class="button secondary" href="${esc(data.pdfURLs[0])}" target="_blank" rel="noopener noreferrer">打开索引中的 PDF</a>`;
   }
  } catch(error) {
   accessStatus.textContent=error.message;
  }
 }

 return {open,openBatch,enqueue,pump,browserReference,getPipeline:()=>pipeline};
}
