import {createWechatExporter} from './wechat-export-ui.js';
import {figureCaptionZh} from './caption-translations.js';
import {AFFILIATION_TEXT_LIMIT,paperAffiliationRows,paperAffiliationText} from './paper-affiliations.js';
import {articleBlocks,articleMarkdown,articlePlainText,articleHTML,articleFilename,articleZIP,articleImageType} from './article-export.js?v=20261124-narrative-export';
import {createManuscript,manuscriptControls,showWechatPreflight} from './wechat-manuscript-ui.js';
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dataURL=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('图片读取失败'));reader.readAsDataURL(blob);});
export function createArticleExporter({getPaper,getPapers,getFigures,getMethods,resolveImage,modal,toast,download,prepareCaptions,prepareAffiliations,saveAffiliations,returnToPaper,onDraftCreated,getAccess=()=>({})}){
 let current=null;const dispose=()=>{for(const url of current?.objectURLs||[])URL.revokeObjectURL(url);current=null;};const wechat=createWechatExporter({getSession:()=>current,getPapers,getAccess,modal,toast,onDraftCreated,bodyEditorHTML,bindBodyEditor});
 const automaticBlocks=s=>s.reportOnly?structuredClone(s.originalBlocks):articleBlocks(s.p,s.figures,s.methods,s.options);
 function renderArticle(session,preview){
  if(!session.bodyEdited)session.blocks=automaticBlocks(session);
  session.markdown=articleMarkdown(session.blocks);session.html=articleHTML(session.blocks);session.plain=articlePlainText(session.blocks);
  preview.innerHTML=session.html;
 }
 function bodyEditorHTML(){
  return '<details class="article-body-editor"><summary><strong>编辑正文</strong></summary><fieldset class="article-body-fields"><p class="helper">修改标题、段落、图注和链接。修改会同步到预览和导入的稿件。</p><div class="article-body-blocks"></div><div class="action-row"><button type="button" class="button secondary" data-body-add>添加段落</button><button type="button" class="button ghost" data-body-reset>恢复自动正文</button></div></fieldset></details>';
 }
 function bindBodyEditor(session,container,preview,onEdit=()=>{}){
  const editor=container.querySelector('.article-body-editor');
  if(!editor)return;
  const list=editor.querySelector('.article-body-blocks'),typeNames={heading:'小标题','original-title':'论文原题',label:'说明',list:'列表',paragraph:'段落',image:'原文图表',link:'链接',divider:'分隔线'};
  const update=()=>{session.bodyEdited=true;renderArticle(session,preview);onEdit();};
  function draw(){
   list.innerHTML=session.blocks.map((block,index)=>{
    const label=block.role==='caption'?'图注 · '+block.figureLabel:block.type==='original-title'?(block.language==='en'?'英文原题':'中文原题'):typeNames[block.type];
    const field=(name,value,title,max,rows)=>`<label class="field"><span>${escape(title)}</span>${rows?`<textarea class="textarea" data-body-field="${name}" rows="${rows}" maxlength="${max}">${escape(value)}</textarea>`:`<input class="input" data-body-field="${name}" value="${escape(value)}" maxlength="${max}">`}</label>`;
    return `<div class="article-body-block" data-body-index="${index}"><div class="article-body-block-head"><strong>${escape(label)}</strong><button type="button" class="button ghost" data-body-remove>移除</button></div>
     ${block.type==='image'?block.url?articleHTML([block]):'<p class="helper">图片暂不可用</p>':block.type==='divider'?'':[
      block.type==='label'?field('label',block.label,'说明标题',160):'',
      field(block.type==='list'?'items':'text',block.type==='list'?block.items.join('\n'):block.text,block.type==='list'?'每行一项':'内容',block.type==='link'?500:20000,block.type==='heading'||block.type==='original-title'?0:3),
      block.type==='link'?field('url',block.url,'链接地址',3000):'',
     ].join('')}</div>`;
   }).join('');
  }
  editor.ontoggle=()=>{if(editor.open)draw();};
  list.addEventListener('input',event=>{
   const key=event.target.dataset.bodyField,index=Number(event.target.closest('[data-body-index]')?.dataset.bodyIndex),block=session.blocks[index];
   if(!key||!block)return;
   block[key]=key==='items'?event.target.value.split(/\r?\n/).map(value=>value.trim()).filter(Boolean):event.target.value;
   update();
  });
  list.addEventListener('click',event=>{
   const button=event.target.closest('[data-body-remove]');
   if(!button)return;
   session.blocks.splice(Number(button.closest('[data-body-index]').dataset.bodyIndex),1);
   update();draw();
  });
  editor.querySelector('[data-body-add]').onclick=()=>{
   const footer=session.blocks.findIndex(block=>block.type==='divider'),index=footer<0?session.blocks.length:footer;
   session.blocks.splice(index,0,{type:'paragraph',text:''});update();draw();
   list.querySelector(`[data-body-index="${index}"] textarea`)?.focus();
  };
  editor.querySelector('[data-body-reset]').onclick=()=>{session.bodyEdited=false;renderArticle(session,preview);onEdit();draw();};
  return ()=>{renderArticle(session,preview);if(editor.open)draw();};
 }
 async function bindArticleManuscript(session,preview,controls){
  const access=getAccess(),check=controls.querySelector('[data-wechat-preflight]');
  const refresh=()=>showWechatPreflight(session,check,!!(session.customCover||session.assets.length));
  if(access.authenticated&&!access.staticReader&&access.userStorageKey){
   session.manuscript=createManuscript(session,access.userStorageKey);
   await session.manuscript.load();
  }
  if(current!==session||!preview.isConnected)return false;
  renderArticle(session,preview);
  const redraw=bindBodyEditor(session,controls,preview,()=>{refresh();session.manuscript?.change();});
  session.manuscript?.bind(controls,()=>{redraw();refresh();});
  session.refreshChecks=refresh;
  refresh();
  return true;
 }
 function replaceImages(session,images){
  const urls=new Map(session.assets.map(a=>[session.images.get(a.id),images.get(a.id)]));
  return session.blocks.map(block=>block.type==='image'&&urls.has(block.url)?{...block,url:urls.get(block.url)}:block);
 }
 async function prepareAffiliationEditor(session,preview){
  const area=document.querySelector('#article-affiliation-text'),status=document.querySelector('#article-affiliation-status'),save=document.querySelector('#article-affiliation-save'),evidence=document.querySelector('#article-affiliation-evidence');
  if(!area)return;
  const p=session.p,active=()=>current===session&&area.isConnected;
  let failure='',record;
  const progress=message=>{if(active())status.textContent=message;};
  try{record=await prepareAffiliations?.(p,progress);}catch(error){failure=error.message;}
  if(!active())return;
  if(record?.status==='complete'){
   if(record.rows.length)p.affiliations=record.rows;
   if(typeof record.overrideText==='string')p.affiliationText=record.overrideText;
  }
  const rows=paperAffiliationRows(p);
  area.value=paperAffiliationText(p);area.disabled=false;save.disabled=false;
  status.textContent=area.value?'已填入稿件，可核对或修改。':record?.status==='pending'?'另一个窗口正在识别，可稍后重开预览或手动填写。':failure||'暂无可确认的单位，可手动填写。';
  evidence.innerHTML=rows.map(row=>`<li>${escape(row.original)} <span>· PDF 第 ${row.page} 页</span></li>`).join('');
  evidence.hidden=!rows.length;
  area.oninput=()=>{
   p.affiliationText=area.value;
   if(session.ready){
    if(session.bodyEdited){
     const body=session.blocks,index=body.findIndex(block=>block.type==='label'&&block.label==='作者单位');
     if(index>=0)body[index].text=area.value;
     else if(area.value.trim())body.splice(Math.max(body.length-1,0),0,{type:'label',label:'作者单位',text:area.value});
    }
    renderArticle(session,preview);
    session.bodyEdited=true;
    session.manuscript?.change();
    session.refreshChecks?.();
   }
   status.textContent='已更新当前稿件，可保存供下次使用。';
  };
  save.onclick=async()=>{
   const text=area.value;
   save.disabled=true;area.disabled=true;
   try{
    const saved=await saveAffiliations?.(p,text);
    progress(saved?'已保存作者单位，下次导出会复用。':'已应用到当前稿件。');
   }catch(error){progress(error.message);}
   finally{if(active()){save.disabled=false;area.disabled=false;}}
  };
 }
 async function open(id){
  const paper=getPaper(id);if(!paper)return;dispose();const p=structuredClone(paper),figures=getFigures(id).map(f=>({...f})),methods=getMethods(id).map(m=>({...m})),session={id,p,figures,methods,assets:[],objectURLs:[],images:new Map(),ready:false,busy:false};current=session;
  modal('公众号稿件导出',`<div class="article-export-tools">${getAccess().authenticated&&!getAccess().staticReader?'<button class="button secondary" data-action="article-wechat-settings">关联公众号</button><button class="button primary" data-action="article-wechat" disabled>导入公众号草稿箱</button>':''}<button class="button primary" data-action="article-md" disabled>下载 .md 文件</button><button class="button secondary" data-action="article-copy" disabled>一键复制图文</button><button class="button secondary" data-action="article-zip" disabled>下载图文素材包</button><button class="button ghost" data-action="article-return" data-id="${escape(id)}">返回文献</button></div><p id="article-export-status" class="helper" role="status">正在整理正文、图注和原图…</p><p class="helper">预览、复制图文与草稿导入共用公众号行内排版。Markdown 文件保留原始结构，素材包含独立图片与排版 HTML。</p>
   <details class="article-affiliations"><summary><strong>作者单位</strong> <span id="article-affiliation-status" class="helper" role="status">正在读取已保存的单位…</span></summary>
    <label class="field"><span>稿件末尾显示的单位</span><textarea class="textarea" id="article-affiliation-text" maxlength="${AFFILIATION_TEXT_LIMIT}" rows="3" disabled></textarea></label>
    <ul id="article-affiliation-evidence" class="helper" aria-label="单位原文与来源页码" hidden></ul>
    <button type="button" class="button secondary" id="article-affiliation-save" disabled>保存作者单位</button>
   </details><div id="article-body-controls"></div><div id="article-export-preview" class="article-export-preview" aria-label="公众号稿件预览"></div><textarea id="article-export-fallback" class="input" hidden readonly aria-label="手动复制 Markdown"></textarea>`,{wide:true,kind:'article-export'});
  const preview=document.querySelector('#article-export-preview'),status=document.querySelector('#article-export-status');let total=0;const warnings=[];
  const affiliationJob=prepareAffiliationEditor(session,preview);
  if(prepareCaptions)await prepareCaptions(p,figures,message=>{if(status.isConnected)status.textContent=message;});
  for(const [i,f]of figures.entries()){
   if(current!==session||!preview.isConnected)return;
   try{const src=resolveImage(f,p);if(!src||/favicon\.svg(?:$|[?#])/.test(src))throw Error('无图片');const url=new URL(src,location.href);if(!['http:','https:','data:','blob:'].includes(url.protocol)||url.protocol==='data:'&&!/^data:image\/(png|jpeg|webp);base64,/i.test(src))throw Error('图片格式不支持');const response=await fetch(url.href,{credentials:'same-origin',signal:AbortSignal.timeout(25000)});if(!response.ok)throw Error('图片暂不可用');const blob=await response.blob();if(blob.size>12*1024*1024||total+blob.size>36*1024*1024)throw Error('图片大小超限');const bytes=new Uint8Array(await blob.arrayBuffer()),mime=articleImageType(bytes);if(!mime)throw Error('图片内容格式不支持');total+=blob.size;const ext=mime.includes('png')?'png':mime.includes('webp')?'webp':'jpg';session.assets.push({id:f.id,name:`images/figure-${String(i+1).padStart(2,'0')}.${ext}`,bytes});const previewURL=URL.createObjectURL(new Blob([bytes],{type:mime}));session.objectURLs.push(previewURL);session.images.set(f.id,previewURL);
   }catch{warnings.push(f.number||`图 ${i+1}`);}
  }
  if(current!==session||!preview.isConnected)return;
  const reading=new URL(location.href);reading.hash='papers?paper='+encodeURIComponent(id);session.options={images:session.images,readingURL:reading.href};renderArticle(session,preview);
  const untranslated=figures.filter(f=>!figureCaptionZh(f,p)).length;status.textContent=`${figures.length} 张图表 · ${methods.length} 条计算与技术步骤 · 已准备 ${session.assets.length} 张原图。${untranslated?` ${untranslated} 张图的中文图注待补充，导出稿已标明。`:''}${warnings.length?'未载入图片：'+warnings.join('、')+'，请核对预览后补充。':''}`;
  await affiliationJob;
  if(current!==session||!preview.isConnected)return;
  renderArticle(session,preview);
  const controls=document.querySelector('#article-body-controls');
  controls.innerHTML=(getAccess().authenticated&&!getAccess().staticReader?manuscriptControls():'')+'<aside class="wechat-preflight" data-wechat-preflight></aside>'+bodyEditorHTML();
  if(!await bindArticleManuscript(session,preview,controls))return;
  session.ready=true;
  document.querySelectorAll('.article-export-tools button[disabled]').forEach(button=>button.disabled=false);
 }
 async function serialized(s){const images=new Map();for(const a of s.assets){const type=articleImageType(a.bytes);images.set(a.id,await dataURL(new Blob([a.bytes],{type})));}const blocks=replaceImages(s,images);return {blocks,markdown:articleMarkdown(blocks),html:articleHTML(blocks),plain:articlePlainText(blocks)};}
 async function openReview(review){
  dispose();const canvas=document.createElement('canvas');canvas.width=900;canvas.height=383;const ctx=canvas.getContext('2d');ctx.fillStyle='#13365e';ctx.fillRect(0,0,900,383);ctx.fillStyle='#7cceff';ctx.font='28px sans-serif';ctx.fillText('ChemLens · '+review.date,52,85);ctx.fillStyle='#fff';ctx.font='bold 48px sans-serif';ctx.fillText(review.dates?.length>1?'高相关文献汇总':'高相关文献日报',52,180);ctx.font='26px sans-serif';ctx.fillText((review.dates?.length>1?'自选'+review.dates.length+'天 · ':'实验与计算 · ')+review.papers.length+' 篇精选',52,253);const blob=await new Promise(ok=>canvas.toBlob(ok,'image/jpeg',.9)),bytes=new Uint8Array(await blob.arrayBuffer()),url=URL.createObjectURL(blob),p={title:review.title,dailyReview:true,summary:{mainFindings:[review.digest]},insight:{highlight:review.digest}};
  const session={id:'daily-review',dates:[...(review.dates?.length?review.dates:[review.date])].sort(),p,figures:[{id:'daily-cover',title:'日报封面',number:'封面'}],methods:[],assets:[{id:'daily-cover',name:'images/daily-cover.jpg',bytes}],objectURLs:[url],images:new Map([['daily-cover',url]]),blocks:structuredClone(review.blocks),originalBlocks:review.blocks,ready:false,busy:false,reportOnly:true};current=session;
  modal('当天文献日报导出',`<div class="article-export-tools"><button class="button primary" data-action="article-wechat" disabled>导入公众号草稿箱</button><button class="button secondary" data-action="article-md" disabled>下载 .md 文件</button><button class="button secondary" data-action="article-copy" disabled>复制日报</button></div><div id="article-body-controls">${getAccess().authenticated&&!getAccess().staticReader?manuscriptControls():''}<aside class="wechat-preflight" data-wechat-preflight></aside>${bodyEditorHTML()}</div><div id="article-export-preview" class="article-export-preview"></div><textarea id="article-export-fallback" hidden readonly></textarea>`,{wide:true,kind:'article-export'});
  const preview=document.querySelector('#article-export-preview');
  if(!await bindArticleManuscript(session,preview,document.querySelector('#article-body-controls')))return;
  session.ready=true;
  document.querySelectorAll('.article-export-tools button[disabled]').forEach(button=>button.disabled=false);
 }
 async function action(kind){
  if(kind.startsWith('article-wechat'))return wechat.action(kind);
  if(kind==='article-return'){if(current){const id=current.id;dispose();returnToPaper(id);}return;}
  const s=current;if(!s?.ready||s.busy||!document.querySelector('#article-export-preview'))return;
  const name=s.p.dailyReview?s.p.title:articleFilename(s.p);
  if(kind==='article-md'){const rendered=await serialized(s);download(new Blob([rendered.markdown],{type:'text/markdown;charset=utf-8'}),name+'.md');toast('已下载公众号 Markdown，包含正文、图片和中文图注');return;}
  if(kind==='article-zip'){
   const images=new Map(s.assets.map(a=>[a.id,a.name])),blocks=replaceImages(s,images),files=[{name:name+'.md',data:articleMarkdown(blocks)},{name:'公众号排版预览.html',data:articleHTML(blocks,{document:true,title:name})},...s.assets.map(a=>({name:a.name,data:a.bytes}))];
   try{download(articleZIP(files),name+'-图文素材包.zip');toast('已下载 Markdown、排版稿和原图素材');}catch(error){toast(error.message);}return;
  }
  if(kind==='article-copy'){
   s.busy=true;try{
    const rendered=await serialized(s);
    if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined')throw Error('Rich clipboard unavailable');
    await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([rendered.html],{type:'text/html'}),'text/plain':new Blob([rendered.plain],{type:'text/plain'})})]);toast('已复制图文排版，可粘贴到公众号或富文本编辑器');
   }catch{
    try{await navigator.clipboard.writeText(s.markdown);toast('此浏览器仅允许复制文本，已复制完整 Markdown');}
    catch{const area=document.querySelector('#article-export-fallback');if(area){area.hidden=false;area.value=s.markdown;area.focus();area.select();toast('浏览器未允许自动复制，内容已选中，请按 Ctrl+C');}}
   }finally{s.busy=false;}
  }
 }
 return {open,openReview,action,wechatSettingsView:wechat.settingsView,bindWechatSettings:wechat.bindSettings};
}
