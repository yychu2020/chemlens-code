import {paperShortName} from './paper-names.js';
import {scientificPlainText} from './scientific-text.js';
import {articleHTML,articlePlainText} from './article-export.js?v=20261124-narrative-export';
import {normalizeDOI,paperSourceDOI} from './paper-identity.js';
import {limitWechatText, wechatDigestExcerpt, wechatPlainLine, wechatTitlePrefix, WECHAT_TITLE_LIMIT, WECHAT_DIGEST_LIMIT} from './wechat-copy.js';
import {manuscriptControls,showWechatPreflight} from './wechat-manuscript-ui.js';
import {openWechatReconciliation} from './wechat-reconciliation-ui.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),limit=(v,n)=>[...String(v||'')].slice(0,n).join('');
const dataURL=blob=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(blob);});
export function wechatDefaults(p, author='') {
 const source = [p.insight?.highlight, p.summary?.mainFindings?.[0], p.summary?.researchQuestion].map(wechatPlainLine).filter(Boolean);
 const short = source.find(text=>text.length<WECHAT_DIGEST_LIMIT&&!/[，、；：,…]$/u.test(text));
 const digest = source.map(text=>wechatDigestExcerpt(text)).find(Boolean) || (short ? short+'。' : '');
 const prefix = wechatTitlePrefix(p.journal, p.dailyReview), headline = p.dailyReview ? p.title : paperShortName(p) || p.title;
 return {title: limitWechatText(prefix + scientificPlainText(headline), WECHAT_TITLE_LIMIT),
  digest, author: limit(author,16)};
}

function copyEvidence(p) {
 const summary = p.summary || p.analysis?.summary, insight = p.insight || p.analysis?.insight;
 const findings = Array.isArray(summary?.mainFindings) ? summary.mainFindings : p.keyFindings;
 const facts = [
  ['英文原题',p.englishTitle || p.analysis?.metadata?.englishTitle],
  ['核心发现',insight?.highlight],
  ['发现依据',insight?.reasoning],
  ...(Array.isArray(findings) ? findings.slice(0,5).map(f=>['主要发现',f]) : []),
  ['适用边界',insight?.caveat || summary?.limitations],
 ];
 return facts.filter(([,value])=>typeof value==='string'&&value.trim())
  .map(([label,value])=>label+' '+wechatPlainLine(value)).join('\n').slice(0,2400);
}
async function jpeg(blob,maxBytes,{cover=false}={}){const bitmap=await createImageBitmap(blob);try{let edge=cover?900:1800;for(let round=0;round<6;round++){const c=document.createElement('canvas'),scale=Math.min(1,edge/Math.max(bitmap.width,bitmap.height));c.width=cover?900:Math.max(1,Math.round(bitmap.width*scale));c.height=cover?383:Math.max(1,Math.round(bitmap.height*scale));const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);if(cover){const fit=Math.min(c.width/bitmap.width,c.height/bitmap.height),w=bitmap.width*fit,h=bitmap.height*fit;ctx.drawImage(bitmap,(c.width-w)/2,(c.height-h)/2,w,h);}else ctx.drawImage(bitmap,0,0,c.width,c.height);for(const quality of [.9,.8,.68]){const out=await new Promise(ok=>c.toBlob(ok,'image/jpeg',quality));if(out&&out.size<=maxBytes)return out;}edge*=.75;}throw Error('图片过大，请减少图表或选择较小封面。');}finally{bitmap.close();}}
export function createWechatExporter({getSession,getPapers,getAccess,modal,toast,onDraftCreated,bodyEditorHTML,bindBodyEditor}){
 let account=null,accounts=[],defaultAccountId='',settingsData=null,settingsLoading=false,settingsError='',editing='',formDraft=null,busy=false,requestId='',lastPayload=null,importUncertain=false;
 async function api(path,options={}){const r=await fetch('/api/wechat/'+path,{credentials:'same-origin',...options,signal:AbortSignal.timeout(90000)}),d=await r.json();if(!r.ok){const e=Error(d.error?.message||'公众号请求未完成。');e.code=d.error?.code;e.details=d;throw e;}return d;}
 async function loadAccounts(){const d=await api('account');settingsData=d;accounts=d.accounts||(d.account?[d.account]:[]);defaultAccountId=d.defaultAccountId||d.account?.id||'';account=d.account;return d;}
 function repaint(){const root=document.querySelector('#wechat-settings-root');if(root){root.outerHTML=settingsView();bindSettings(document.querySelector('#content'));}}
 function captureDraft(){const f=document.querySelector('#wechat-account-form');if(f&&f.dataset.editing===editing)formDraft={...Object.fromEntries(new FormData(f)),isDefault:f.elements.isDefault.checked};}
 function settingsView(){
  captureDraft();
  if(!getAccess().authenticated||getAccess().staticReader)return '<p class="hint">请在工作台登录后管理自己的公众号。</p>';
  if(!settingsData&&!settingsLoading){settingsLoading=true;void loadAccounts().catch(e=>{settingsError=e.message;settingsData={};}).finally(()=>{settingsLoading=false;repaint();});}
  const selected=accounts.find(a=>a.id===editing),newAccount=editing==='new',values=formDraft||selected||{};
  return `<section id="wechat-settings-root"><header class="discovery-heading"><div><h1>公众号设置</h1><p>保存多个公众号，选择默认导入账号。</p></div><button class="button secondary" data-wx-refresh ${settingsLoading?'disabled':''}>刷新关联</button></header><p class="helper">AppSecret 加密保存在服务端，仅当前登录账号可管理。导入前可重新选择目标公众号；仅创建草稿。</p><p class="hint" role="status" ${!settingsLoading&&!settingsError?'hidden':''}>${esc(settingsLoading?'正在读取公众号设置…':settingsError)}</p><div class="wechat-account-list">${accounts.map(a=>`<article class="panel wechat-account-row"><div><h2>${esc(a.name)} ${a.id===defaultAccountId?'<span class="discovery-local-label">默认公众号</span>':''}</h2><p>${esc(a.appid)}${a.author?' · '+esc(a.author):''}</p><p class="helper">${a.verifiedAt?'连接已验证 · '+esc(new Date(a.verifiedAt).toLocaleString()):'尚未测试连接'}</p></div><div class="action-row"><button class="button secondary" data-wx-edit="${esc(a.id)}">编辑</button><button class="button secondary" data-wx-test="${esc(a.id)}">测试连接</button>${a.id!==defaultAccountId?`<button class="button primary" data-wx-default="${esc(a.id)}">设为默认</button>`:''}<button class="button ghost" data-wx-remove="${esc(a.id)}">解除关联</button></div></article>`).join('')||(!settingsLoading?'<div class="discovery-empty"><h3>尚未关联公众号</h3><p>添加公众号后，可从文献导出页面导入草稿。</p></div>':'')}</div><p><button class="button primary" data-wx-new ${settingsLoading?'disabled':''}>添加公众号</button></p>${selected||newAccount?`<section class="panel wechat-account-editor"><h2>${selected?'编辑公众号':'添加公众号'}</h2><form id="wechat-account-form" data-editing="${esc(editing)}"><div class="wechat-settings-fields"><label class="field"><span>公众号名称</span><input class="input" name="name" maxlength="80" value="${esc(values.name||'')}" required></label><label class="field"><span>AppID</span><input class="input" name="appid" value="${esc(values.appid||'')}" autocomplete="off" required></label><label class="field"><span>AppSecret${selected?.hasSecret?'（留空保留）':''}</span><input class="input" name="secret" type="password" autocomplete="new-password" value="${esc(formDraft?.secret||'')}" maxlength="200" ${selected?.hasSecret?'':'required'}></label><label class="field"><span>默认作者（可选）</span><input class="input" name="author" maxlength="16" value="${esc(values.author||'')}"></label></div><p class="helper">需具备草稿与素材接口权限，并在微信公众平台配置调用IP白名单。连接测试只读取草稿数量。</p><label><input type="checkbox" name="isDefault" ${(formDraft?formDraft.isDefault:!accounts.length||selected?.id===defaultAccountId)?'checked':''}> 设为默认公众号</label><p id="wechat-status" class="hint" role="status"></p><div class="action-row"><button class="button primary" type="submit" ${settingsData?.encryptionReady?'':'disabled'}>保存公众号</button><button class="button secondary" type="button" data-wx-cancel>收起</button></div>${settingsData&&!settingsData.encryptionReady?'<p class="hint">公众号加密存储尚未配置，暂不能保存密钥。</p>':''}</form></section>`:''}</section>`;
 }
 function bindSettings(root){
  const settingsRoot=root.querySelector('#wechat-settings-root');
  if(settingsRoot&&!settingsRoot.querySelector('[data-wx-reconcile]')){
   const button=document.createElement('button');
   button.type='button';button.className='button secondary';button.dataset.wxReconcile='';
   button.textContent='旧草稿对账';button.disabled=!accounts.length;
   settingsRoot.querySelector('[data-wx-new]').after(' ',button);
   button.onclick=()=>openWechatReconciliation({api,modal,accounts,defaultAccountId,getPapers,onDraftCreated});
   if(!button.disabled&&location.hash==='#wechat?section=reconcile'){
    history.replaceState(history.state,'','#wechat');
    button.click();
   }
  }
  const run=async(el,fn)=>{if(busy)return;busy=true;el.disabled=true;try{await fn();settingsError='';await loadAccounts();}catch(e){settingsError=e.message;toast(e.message);}finally{busy=false;repaint();}};
  root.querySelector('[data-wx-refresh]')?.addEventListener('click',e=>void run(e.currentTarget,async()=>{}));
  root.querySelector('[data-wx-new]')?.addEventListener('click',()=>{captureDraft();if(editing!=='new')formDraft=null;editing='new';repaint();root.querySelector('.wechat-account-editor')?.scrollIntoView({block:'nearest'});});
  root.querySelector('[data-wx-cancel]')?.addEventListener('click',()=>{editing='';formDraft=null;repaint();});
  for(const el of root.querySelectorAll('[data-wx-edit]'))el.onclick=()=>{if(editing!==el.dataset.wxEdit)formDraft=null;editing=el.dataset.wxEdit;repaint();};
  for(const el of root.querySelectorAll('[data-wx-default]'))el.onclick=()=>void run(el,async()=>{await api('default',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({accountId:el.dataset.wxDefault})});toast('默认公众号已保存');});
  for(const el of root.querySelectorAll('[data-wx-test]'))el.onclick=()=>void run(el,async()=>{await api('test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({accountId:el.dataset.wxTest})});toast('连接成功，草稿接口可用');});
  for(const el of root.querySelectorAll('[data-wx-remove]'))el.onclick=()=>void run(el,async()=>{await api('account',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({accountId:el.dataset.wxRemove})});if(editing===el.dataset.wxRemove)editing='';toast('已解除公众号关联');});
  const form=root.querySelector('#wechat-account-form');if(form){form.oninput=captureDraft;form.onchange=captureDraft;}if(form)form.onsubmit=e=>{e.preventDefault();if(!form.reportValidity())return;const values=Object.fromEntries(new FormData(form));values.isDefault=form.elements.isDefault.checked;values.create=editing==='new';if(!values.create)values.accountId=editing;void run(form.querySelector('[type=submit]'),async()=>{await api('account',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});editing='';formDraft=null;requestId='';toast('公众号关联已保存');});};
 }
 async function settings(){if(!getAccess().authenticated||getAccess().staticReader)return toast('请在工作台登录后关联自己的公众号。');document.querySelector('[data-action="close"]')?.click();location.hash='wechat';}
 async function suggestDraftCopy(session, form, regenerate=false) {
  const button = form.querySelector('#wechat-generate-copy');
  if (!button || button.disabled || busy || importUncertain) return;
  const submit = form.querySelector('[type=submit]'), status = form.querySelector('#wechat-copy-status');
  const candidates = form.querySelector('#wechat-copy-candidates');
  candidates.hidden = true;
  const fields = [form.elements.title, form.elements.digest], before = fields.map(field => field.value);
  button.disabled = submit.disabled = true;
  form.dataset.generatingCopy = 'true';
  status.textContent = '智谱正在根据稿件生成标题和摘要…';
  try {
   if (regenerate || !session.wechatCopy) {
    const p = session.p;
    const text = articlePlainText(session.blocks.filter(block => !['link','image','divider'].includes(block.type)));
    const input = {title: String(p.title || before[0]).slice(0,500), journal: String(p.journal || '').slice(0,200),
     dailyReview: Boolean(p.dailyReview), manuscript: text.slice(0,6500),
     evidence: copyEvidence(p), previousDraft: regenerate ? before.join('\n').slice(0,200) : undefined};
    session.wechatCopy = api('copy',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)})
     .catch(error => { session.wechatCopy = null; throw error; });
   }
   const copy = await session.wechatCopy;
   if (!form.isConnected || getSession() !== session) return;
   let filled = 0;
   for (const [index, field] of fields.entries()) {
    if (field.value !== before[index]) continue;
    field.value = copy[field.name];
    filled++;
   }
   if (filled && lastPayload) {lastPayload = null; requestId = crypto.randomUUID();}
   renderCandidates(form, copy.candidates || [copy]);
   refreshPreview(form);
   if(filled)form.dispatchEvent(new Event('input',{bubbles:true}));
   button.textContent = '用智谱重新生成';
   status.textContent = filled === fields.length ? '可分别选择标题、摘要，也可直接编辑。' : '已保留你在生成期间手动修改的内容。';
  } catch (error) {
   if (form.isConnected) status.textContent = `${error.message} 可编辑当前内容后继续导入。`;
  } finally {
   delete form.dataset.generatingCopy;
   if (form.isConnected) button.disabled = submit.disabled = false;
  }
 }
 function refreshPreview(form) {
  const get=selector=>form.querySelector(selector);
  get('#wechat-preview-title').textContent=form.elements.title.value;
  get('#wechat-preview-digest').textContent=form.elements.digest.value;
  get('#wechat-preview-digest').hidden=!form.elements.digest.value;
  get('#wechat-preview-author').textContent=form.elements.author.value;
  get('#wechat-preview-author').hidden=!form.elements.author.value;
 }

 function renderCandidates(form, candidates) {
  const container=form.querySelector('#wechat-copy-candidates');
  container.innerHTML=candidates.map((candidate,index)=>`<div class="wechat-copy-option">
    <strong>${esc(candidate.angle||'候选文案')}</strong>
    <p>${esc(candidate.title)}</p><button class="button secondary" type="button" data-candidate="${index}" data-copy-field="title">采用此标题</button>
    <p>${esc(candidate.digest)}</p><button class="button secondary" type="button" data-candidate="${index}" data-copy-field="digest">采用此摘要</button>
   </div>`).join('');
  container.hidden=false;
  container.onclick=event=>{
   const button=event.target.closest('[data-candidate]');
   if(!button||button.disabled||busy||importUncertain||form.dataset.generatingCopy)return;
   const field=form.elements[button.dataset.copyField];
   field.value=candidates[Number(button.dataset.candidate)][field.name];
   field.dispatchEvent(new Event('input',{bubbles:true}));
   form.querySelector('#wechat-copy-status').textContent=field.name==='title'?'已替换标题。':'已替换摘要。';
  };
 }

 async function prepare() {
  const s=getSession(), articlePreview=document.querySelector('#article-export-preview');
  if(!s?.ready||!articlePreview||busy)return;
  await loadAccounts();
  if(s!==getSession()||!articlePreview.isConnected)return;
  if(!account){await settings();return;}
  lastPayload=null;
  importUncertain=false;
  requestId=crypto.randomUUID();
  const v=wechatDefaults(s.p,account.author),access=getAccess(),useZhipu=access.aiEnabled&&access.aiProvider==='zhipu';
  const evidence=copyEvidence(s.p);
  modal('确认公众号草稿',`<form id="wechat-draft-form" data-wechat-pane="edit">
   <div class="wechat-draft-tabs" role="group" aria-label="草稿视图"><button class="button primary" type="button" data-wechat-pane="edit" aria-pressed="true">编辑</button><button class="button secondary" type="button" data-wechat-pane="preview" aria-pressed="false">预览</button></div>
   <div class="wechat-draft-columns">
    <section class="wechat-draft-editor" aria-label="草稿字段">
     <label class="field"><span>目标公众号</span><select class="select" name="accountId" id="wechat-draft-account">${accounts.map(a=>`<option value="${esc(a.id)}" ${a.id===account.id?'selected':''}>${esc(a.name)}${a.id===defaultAccountId?'（默认）':''}</option>`).join('')}</select></label>
     <label class="field"><span>标题（最多 ${WECHAT_TITLE_LIMIT} 字）</span><input class="input" name="title" maxlength="${WECHAT_TITLE_LIMIT}" value="${esc(v.title)}" required></label>
     <label class="field"><span>摘要（最多 ${WECHAT_DIGEST_LIMIT} 字）</span><textarea class="textarea" name="digest" maxlength="${WECHAT_DIGEST_LIMIT}" rows="4">${esc(v.digest)}</textarea></label>
     ${useZhipu?`<div class="action-row"><button class="button secondary" type="button" id="wechat-generate-copy">生成两套文案</button><span id="wechat-copy-status" class="helper" role="status"></span></div><div id="wechat-copy-candidates" hidden></div>`:''}
     ${evidence?`<details class="wechat-copy-evidence"><summary>核对数字、条件与比较对象</summary><p>${esc(evidence)}</p></details>`:''}
     <label class="field"><span>作者（可选，最多 16 字）</span><input class="input" name="author" maxlength="16" value="${esc(v.author)}"></label>
     <label class="field"><span>封面图</span><select class="select" id="wechat-cover">${s.assets.length?s.assets.map((a,i)=>`<option value="${i}">${esc(s.figures.find(f=>f.id===a.id)?.number||'图 '+(i+1))} · ${esc(s.figures.find(f=>f.id===a.id)?.title||'论文原图')}</option>`).join(''):'<option value="">请上传自定义封面</option>'}</select></label>
     <label class="field"><span>上传自定义封面</span><input class="input" type="file" id="wechat-cover-file" accept="image/png,image/jpeg,image/webp"></label>
     ${s.manuscript?manuscriptControls():''}
     ${bodyEditorHTML()}
    </section>
    <section class="wechat-draft-preview" aria-label="公众号草稿预览">
     <div class="wechat-preview-meta">
      <img class="wechat-cover-preview" id="wechat-cover-preview" alt="公众号封面预览" ${s.assets.length?`src="${esc(s.images.get(s.assets[0].id))}"`:'hidden'}>
      <h3 id="wechat-preview-title"></h3><p id="wechat-preview-author" class="helper"></p><p id="wechat-preview-digest"></p>
     </div>
     <div class="article-export-preview">${articleHTML(s.blocks)}</div>
    </section>
   </div>
   <div class="wechat-draft-bottom">
    <aside class="wechat-preflight" data-wechat-preflight></aside>
    <p id="wechat-status" class="hint" role="status" aria-live="polite"></p>
    <div id="wechat-recovery" class="wechat-recovery" hidden><button class="button secondary" type="button" id="wechat-check-draft">核对草稿箱</button><div id="wechat-confirm-retry" hidden><p class="helper">仅在已确认草稿箱没有此稿时重新导入，避免重复草稿。</p><label><input type="checkbox" id="wechat-no-existing-draft"> 我已检查公众号草稿箱，确认没有此稿</label><button class="button secondary" type="button" id="wechat-retry-confirmed" disabled>确认后重新导入</button></div></div>
    <div class="dialog-footer"><button class="button secondary" type="button" data-action="article-wechat-settings">关联设置</button><button class="button primary" type="submit">导入公众号草稿箱</button></div>
   </div>
  </form>`,{wide:true,kind:'wechat-draft'});
  const form=document.querySelector('#wechat-draft-form');
  refreshPreview(form);
  const tabs=form.querySelectorAll('button[data-wechat-pane]');
  for(const tab of tabs)tab.onclick=()=>{
   form.dataset.wechatPane=tab.dataset.wechatPane;
   for(const other of tabs){
    other.setAttribute('aria-pressed',String(other===tab));
    other.classList.toggle('primary',other===tab);
    other.classList.toggle('secondary',other!==tab);
   }
  };
  const resetPayload=()=>{lastPayload=null;requestId=crypto.randomUUID();};
  const check=()=>showWechatPreflight(s,form.querySelector('[data-wechat-preflight]'),!!(s.customCover||selectedCover()));
  const redraw=bindBodyEditor(s,form,form.querySelector('.article-export-preview'),()=>{if(lastPayload)resetPayload();s.manuscript?.change();check();});
  const captureFields=()=>{
   s.wechatFields=Object.fromEntries(['title','digest','author','accountId'].map(name=>[name,form.elements[name].value]));
  };
  const saveFields=()=>{captureFields();s.manuscript?.change();};
  form.elements.accountId.onchange=()=>{
   account=accounts.find(a=>a.id===form.elements.accountId.value);
   form.elements.author.value=account?.author||'';
   resetPayload();
   refreshPreview(form);
   saveFields();
  };
  form.onsubmit=event=>{event.preventDefault();void send();};
  form.oninput=event=>{
   if(busy||importUncertain||event.target.closest('#wechat-recovery'))return;
   if(lastPayload)resetPayload();
   refreshPreview(form);
   if(['title','digest','author'].includes(event.target.name)||event.target===form)saveFields();
  };
  form.querySelector('#wechat-check-draft').onclick=()=>void checkDraft();
  form.querySelector('#wechat-no-existing-draft').onchange=event=>{
   form.querySelector('#wechat-retry-confirmed').disabled=!event.target.checked;
  };
  form.querySelector('#wechat-retry-confirmed').onclick=()=>{
   if(form.querySelector('#wechat-no-existing-draft').checked)void send(true);
  };
  const cover=form.querySelector('#wechat-cover'),fileInput=form.querySelector('#wechat-cover-file');
  const preview=form.querySelector('#wechat-cover-preview');
  const showCover=url=>{if(url)preview.src=url;else preview.removeAttribute('src');preview.hidden=!url;};
  const selectedCover=()=>cover.value!==''&&s.images.get(s.assets[Number(cover.value)]?.id);
  const applyFields=()=>{
   const fields=s.wechatFields||{...v,accountId:account.id};
   for(const name of ['title','digest','author'])form.elements[name].value=fields[name];
   if(accounts.some(item=>item.id===fields.accountId))form.elements.accountId.value=fields.accountId;
   else form.elements.accountId.value=defaultAccountId;
   const index=s.assets.findIndex(asset=>asset.id===s.coverId);
   cover.value=index>=0?String(index):(s.assets.length?'0':'');
   fileInput.value='';
   showCover(s.customCover||selectedCover());
   refreshPreview(form);redraw();check();
  };
  const saveCover=()=>{s.coverId=s.assets[Number(cover.value)]?.id||'';saveFields();showCover(s.customCover||selectedCover());check();};
  cover.onchange=()=>{resetPayload();s.customCover='';fileInput.value='';saveCover();};
  fileInput.onchange=async ()=>{
   const file=fileInput.files[0];
   if(!file)return;
   if(file.size>10*1024*1024){fileInput.value='';toast('封面图片请小于 10 MiB。');return;}
   try{
    const url=await dataURL(await jpeg(file,320000,{cover:true}));
    if(!form.isConnected||fileInput.files[0]!==file)return;
    resetPayload();
    s.customCover=url;
    saveCover();
   }catch{toast('无法读取所选封面。');}
  };
  applyFields();
  s.manuscript?.bind(form,()=>{resetPayload();applyFields();},captureFields);
  const generate=form.querySelector('#wechat-generate-copy');
  if(generate){generate.onclick=()=>void suggestDraftCopy(s,form,true);if(!s.wechatFields)void suggestDraftCopy(s,form);}
 }
 function freezeDraft(form,frozen){for(const e of form.querySelectorAll('input:not([type=checkbox]),textarea'))e.readOnly=frozen;for(const e of form.querySelectorAll('select,input[type=file],fieldset,#wechat-generate-copy,[data-candidate],.wechat-manuscript button'))e.disabled=frozen;form.querySelector('.wechat-manuscript')?.toggleAttribute('inert',frozen);}
 function draftSuccess(d,form){if(d.publication)onDraftCreated?.(d.publication);if(!form?.isConnected)return;const target=accounts.find(a=>a.id===(lastPayload?.accountId||form.elements.accountId.value)),status=document.querySelector('#wechat-status');status.innerHTML=`${d.reconciled?'已核对到已有稿件，未重复创建。':'已导入草稿箱。'}<strong>${esc(target?.name||'所选公众号')}</strong> · ${d.publicationPending?'草稿已创建，文献状态暂未写回。可再核对一次。':'已提交当前编辑的稿件。'}<a href="https://mp.weixin.qq.com/" target="_blank" rel="noopener noreferrer">打开微信公众平台检查草稿</a>`;form.querySelector('[type=submit]').textContent='已导入草稿箱';form.querySelector('[type=submit]').disabled=true;document.querySelector('#wechat-recovery').hidden=!d.publicationPending;toast(d.reconciled?'已找回原草稿导入结果':'公众号草稿导入成功');}
 async function checkDraft(){if(busy||!lastPayload)return;const draftForm=document.querySelector('#wechat-draft-form');busy=true;const status=document.querySelector('#wechat-status'),button=document.querySelector('#wechat-check-draft');button.disabled=true;try{status.textContent='正在按标题、摘要和正文核对最近的公众号草稿…';const d=await api('draft-check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(lastPayload)});if(d.created){draftSuccess(d,draftForm);return;}status.textContent=d.message||(d.processing?'原请求仍在处理，请稍后核对。':'暂未确认草稿结果。');if(d.safeRetry){importUncertain=false;const f=document.querySelector('#wechat-draft-form');freezeDraft(f,false);f.querySelector('[type=submit]').disabled=false;f.querySelector('[type=submit]').textContent='继续导入（复用已上传图片）';document.querySelector('#wechat-confirm-retry').hidden=true;}else if(d.needsConfirmation)document.querySelector('#wechat-confirm-retry').hidden=false;}catch(e){if(status?.isConnected)status.textContent=e.message;}finally{busy=false;if(button?.isConnected)button.disabled=false;}}
 async function send(confirmedRetry=false){
  const s=getSession(),form=document.querySelector('#wechat-draft-form');if(!s?.ready||!form?.reportValidity()||form.dataset.generatingCopy||busy||importUncertain&&!confirmedRetry)return;
  const status=document.querySelector('#wechat-status'),button=form.querySelector('[type=submit]');
  if(!lastPayload){
   const result=showWechatPreflight(s,form.querySelector('[data-wechat-preflight]'),!!(s.customCover||s.assets.length));
   if(result.tooLong){status.textContent='排版正文超长，请按检查结果精简后再导入。';return;}
  }
  busy=true;button.disabled=true;
  try{
   if(!lastPayload){const v=Object.fromEntries(new FormData(form));freezeDraft(form,true);status.textContent='正在准备封面和正文图片…';const used=new Set(s.blocks.filter(b=>b.type==='image').map(b=>b.url)),assets=s.assets.filter(a=>used.has(s.images.get(a.id)));
    const images=[],map=new Map(),budget=Math.min(900000,Math.floor(12*1024*1024/Math.max(1,assets.length)));
    for(const [i,a]of assets.entries()){const blob=await jpeg(new Blob([a.bytes]),budget),id='image-'+i;images.push({id,dataURL:await dataURL(blob)});map.set(s.images.get(a.id),id);}
    const selected=s.assets[Number(document.querySelector('#wechat-cover').value)];
    const cover=s.customCover||(selected?await dataURL(await jpeg(new Blob([selected.bytes]),1800000,{cover:true})):'');
    if(!cover)throw Error('请按检查结果补选封面。');
    const blocks=s.blocks.map(b=>b.type==='image'?{...b,url:map.get(b.url)}:b);
    if(blocks.some(b=>b.type==='image'&&!b.url))throw Error('部分原图不可用。请在「编辑正文」移除缺图项，或重新加载原图。');
    const sourceURL=s.reportOnly?'':blocks.find(b=>b.type==='link')?.url||'';
    lastPayload={...v,requestId,cover,images,blocks,...(sourceURL?{sourceURL}:{}),...(!s.reportOnly?{paper:{paperId:s.id,doi:paperSourceDOI(s.p)||normalizeDOI(s.p.doi)}}:{})};
   }
   freezeDraft(form,true);document.querySelector('#wechat-recovery').hidden=true;importUncertain=false;
   for(let i=0;i<200;i++){if(!form.isConnected||getSession()!==s)return;const d=await api('draft-step',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...lastPayload,...(confirmedRetry?{retryUnconfirmed:true}:{})})});confirmedRetry=false;
    if(d.created){draftSuccess(d,form);return;}if(!d.processing)throw Error('微信未返回有效的导入进度。');status.textContent=`${d.phaseLabel||'正在导入'} · 已上传正文图片 ${d.uploadedImages||0}/${d.totalImages||0}，已完成步骤会保留。`;if(d.retryAfterMs)await new Promise(r=>setTimeout(r,Math.min(3000,d.retryAfterMs)));
   }throw Error('导入等待较久，请核对草稿箱后继续。');
  }catch(e){if(e.details?.publication)onDraftCreated?.(e.details.publication);if(!status?.isConnected)return;status.textContent=e.message;importUncertain=!!lastPayload&&e.details?.error?.safeRetry!==true;button.disabled=importUncertain;button.textContent=importUncertain?'请先核对导入结果':'重试导入（复用已上传图片）';if(importUncertain){document.querySelector('#wechat-recovery').hidden=false;document.querySelector('#wechat-confirm-retry').hidden=true;document.querySelector('#wechat-no-existing-draft').checked=false;document.querySelector('#wechat-retry-confirmed').disabled=true;}else freezeDraft(form,false);
  }finally{busy=false;}
 }

 async function action(kind){try{if(kind==='article-wechat-settings')await settings();if(kind==='article-wechat')await prepare();}catch(e){toast(e.message);}}
 return {action,settingsView,bindSettings};
}
