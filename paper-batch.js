// The browser queues uploads; each accepted PDF has its own durable cloud task.
export function createPaperBatch({esc,getAccess,getPaper,submitFile,submitPaper,refresh}){
 let items=[],draining=null,owner='';
 const access=()=>getAccess();
 const belongs=()=>owner===access().userStorageKey&&access().authenticated;
 const changed=()=>refresh();
 function assertAccess(){const a=access();if(!a.authenticated||!a.online||!a.storageEnabled||a.staticReader)throw Error('请登录并连接网站后批量上传。');if(items.length&&!belongs()){if(draining)throw Error('账号已切换，请等待当前上传结束。');items=[];}owner=a.userStorageKey;}
 function addFileItems(files,{tags=[],analyze=access().aiEnabled,reference=null}={}){
  assertAccess();
  if(!files.length)throw Error('请先选择PDF。');
  if(reference){
   const existing=items.find(item=>item.requestId===reference.requestId);
   if(existing)return [existing];
  }
  if(files.length>50||items.filter(x=>x.file).length+files.length>50)throw Error('每批最多50份PDF，请等当前文件上传完再追加。');
  const rows=files.map(file=>({key:crypto.randomUUID(),requestId:reference?.requestId||crypto.randomUUID(),kind:'file',
   file,name:file.name,tags:[...tags],doi:reference?.doi,state:'waiting',message:'等待查重与上传',analyze:!!(analyze&&access().aiEnabled)}));
  items.push(...rows);start();changed();return rows;
 }
 function addPapers(papers,{supplement=false}={}){assertAccess();if(!access().aiEnabled)throw Error('当前账号暂不能调用AI解读。');const ids=new Set(items.filter(x=>['waiting','working'].includes(x.state)||x.state==='submitted'&&['queued','processing'].includes(getPaper(x.paperId)?.status)).map(x=>x.paperId).filter(Boolean));const rows=papers.filter(p=>{if(ids.has(p.id)||['queued','processing'].includes(p.status)||!supplement&&p.status==='completed')return false;ids.add(p.id);return true;}).map(p=>({key:crypto.randomUUID(),kind:'paper',paperId:p.id,supplement,name:p.filename||p.title||'待解读文献',state:'waiting',message:'等待检查与提交',analyze:true}));items.push(...rows);start();changed();return rows;}
 function start(){if(!draining)draining=Promise.resolve().then(drain).finally(()=>{draining=null;if(items.some(x=>x.state==='waiting'))start();changed();});}
 async function drain(){for(const item of items){if(item.state!=='waiting')continue;if(!belongs()){item.state='cancelled';item.message='账号已切换，未提交此项';item.file=null;continue;}item.state='working';changed();try{const report=message=>{item.message=message;changed();},result=await (item.kind==='file'?submitFile(item,report,owner):submitPaper(item,report,owner));item.paperId=result.paperId;item.state=result.skipped?'duplicate':'submitted';item.message=result.message||'已提交后台解读';}catch(error){item.state=error.code==='DUPLICATE_PAPER'?'duplicate':'failed';item.existingId=error.details?.existing?.paperId||'';item.message=error.message||'此项未完成，后续文件会继续。';}finally{item.file=null;changed();}}}
 function counts(){return items.reduce((a,x)=>(a[x.state]=(a[x.state]||0)+1,a),{total:items.length,waiting:0,working:0,submitted:0,duplicate:0,failed:0,cancelled:0});}
 function label(item){const p=item.paperId&&getPaper(item.paperId);if(item.state==='submitted'&&p){if(p.status==='completed')return '解读完成';if(p.status==='failed')return '解读未完成，请查看记录';if(['queued','processing'].includes(p.status))return '后台解读中';return '已保存到工作区';}return item.message;}
 function render({compact=false}={}){if(!items.length||!belongs())return '';const c=counts();if(compact)return `<aside class="paper-batch-compact" role="status">本批 ${c.total} 篇 · 已提交 ${c.submitted} · 重复跳过 ${c.duplicate}${c.failed?' · 未完成 '+c.failed:''}<a href="#pending" data-view="pending">查看批量进度</a></aside>`;return `<section class="paper-batch-panel" aria-label="批量文献进度"><div class="paper-batch-top"><div><h2>本批文献</h2><p role="status">共 ${c.total} 篇 · 等待 ${c.waiting} · 提交中 ${c.working} · 已提交 ${c.submitted} · 重复跳过 ${c.duplicate}${c.failed?' · 未完成 '+c.failed:''}</p></div><div class="action-row">${c.waiting?'<button class="button secondary" data-batch-cancel>取消未提交项</button>':''}${!draining?'<button class="button ghost" data-batch-clear>收起本批结果</button>':''}</div></div><p class="helper">请等全部文件上传完成再关闭页面；已提交的AI任务会在后台继续。重复文献不会再次调用AI。</p><div class="paper-batch-rows" data-adaptive-scroll>${items.map(x=>`<div class="paper-batch-row state-${x.state}"><span class="batch-item-status">${({waiting:'等待',working:'提交中',submitted:'已提交',duplicate:'已跳过',failed:'未完成',cancelled:'已取消'})[x.state]}</span><div><strong>${esc(x.name)}</strong><p>${esc(label(x))}</p></div>${(x.paperId||x.existingId)&&getPaper(x.paperId||x.existingId)?`<button class="button ghost" data-action="paper" data-id="${esc(x.paperId||x.existingId)}">查看记录</button>`:''}</div>`).join('')}</div></section>`;}
 function bind(root){root.querySelector('[data-batch-cancel]')?.addEventListener('click',()=>{for(const x of items)if(x.state==='waiting'){x.state='cancelled';x.message='已取消，尚未上传或调用AI';x.file=null;}changed();});root.querySelector('[data-batch-clear]')?.addEventListener('click',()=>{if(!draining){items=[];changed();}});}
 return {addFiles:addFileItems,addPapers,render,bind,counts,whenIdle:()=>draining||Promise.resolve(),isRunning:()=>!!draining};
}
