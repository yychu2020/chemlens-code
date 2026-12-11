import {normalizeDOI} from './paper-identity.js';

const escape=(s='')=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function paletteColors(paper){return (paper?.palette?.colors||[]).filter(c=>c&&/^#[0-9A-F]{6}$/i.test(c.hex)).slice(0,5);}
function colorUsage(papers){
 const usage=new Map();
 papers.forEach((paper,index)=>{
  const key=normalizeDOI(paper.doi)||paper.id||index;
  for(const {hex:raw} of paletteColors(paper)){
   const hex=raw.toUpperCase();
   if(!usage.has(hex))usage.set(hex,new Set());
   usage.get(hex).add(key);
  }
 });
 return usage;
}
const byFrequency=(a,b)=>b.count-a.count||a.hex.localeCompare(b.hex);
export function paletteFrequency(papers,minimum=3){
 return [...colorUsage(papers)].map(([hex,ids])=>({hex,count:ids.size})).filter(row=>row.count>=minimum).sort(byFrequency);
}
export const PALETTE_FAMILIES=['红','橙','黄','黄绿','绿','青','蓝','紫','粉','中性色'];
function colorPosition(hex) {
 const [r,g,b]=hex.slice(1).match(/../gu).map(value=>parseInt(value,16)/255)
  .map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
 const l=Math.cbrt(.41222*r+.53633*g+.05145*b);
 const m=Math.cbrt(.21190*r+.68070*g+.10740*b);
 const s=Math.cbrt(.08830*r+.28172*g+.62998*b);
 const a=1.9779985*l-2.4285922*m+.4505937*s;
 const yellow=.025904*l+.7827718*m-.8086758*s;
 const hue=(Math.atan2(yellow,a)*180/Math.PI+360)%360,chroma=Math.hypot(a,yellow);
 const band=chroma<.026?9:[41,80,116,136,166,225,280,320,347,360].findIndex(end=>hue<end);
 return {a,b:yellow,band:band===9&&chroma>=.026?0:band,hue,lightness:.2104543*l+.7936178*m-.0040720*s,chroma};
}
export function paletteGradient(papers) {
 return paletteFrequency(papers,1).map(row=>({...row,...colorPosition(row.hex)})).sort((a,b)=>
  a.band-b.band||a.lightness-b.lightness||a.hue-b.hue||a.chroma-b.chroma||a.hex.localeCompare(b.hex));
}

// Choose the most frequent real swatch as anchor; comparing to the anchor prevents chains of increasingly distant shades.
export function similarPaletteGroups(papers,minimum=3){
 const usage=colorUsage(papers),groups=[];
 const ordered=[...usage].map(([hex,ids])=>({hex,count:ids.size})).sort(byFrequency);
 for(const row of ordered){
  const pos=colorPosition(row.hex);
  let nearest=null,distance=.045;
  for(const group of groups){
   const anchor=group.position;
   const delta=Math.hypot(pos.lightness-anchor.lightness,pos.a-anchor.a,pos.b-anchor.b);
   if(delta<distance){nearest=group;distance=delta;}
  }
  if(!nearest){nearest={hex:row.hex,position:pos,ids:new Set(),members:[]};groups.push(nearest);}
  nearest.members.push(row);
  for(const id of usage.get(row.hex))nearest.ids.add(id);
 }
 return groups.map(({hex,ids,members})=>({hex,count:ids.size,members})).filter(row=>row.count>=minimum).sort(byFrequency);
}
const plotFormats={python:['Matplotlib','.py'],origin:['Origin RGB 表','.tsv'],codex:['Codex 画图提示词','.txt']};
export function formatPlotPalette(format,rows){
 if(!Object.hasOwn(plotFormats,format)||!rows.length)return '';
 const colors=rows.map(({hex})=>hex.toUpperCase());
 const labels=rows.map(({label},i)=>String(label||'').trim()||'系列 '+(i+1));
 if(format==='python')return '# Matplotlib 配色，按数据系列顺序使用\nimport matplotlib.pyplot as plt\n\ncolors = '+JSON.stringify(colors)+'\nlabels = '+JSON.stringify(labels)+'\nfig, ax = plt.subplots()\nax.set_prop_cycle(color=colors)\n# 依次调用 ax.plot(x, y, label=labels[i])，然后调用 ax.legend()';
 if(format==='origin')return ['系列\tR\tG\tB',...colors.map((hex,i)=>[labels[i].replace(/[\t\r\n]+/gu,' '),...hex.slice(1).match(/../gu).map(v=>parseInt(v,16))].join('\t'))].join('\n');
 return '请根据我提供的数据或参考图绘制科研图，按以下对应关系设置颜色：\n'+colors.map((hex,i)=>(i+1)+'. '+labels[i]+'：'+hex).join('\n')+'\n同一系列在各子图中使用相同颜色，图例顺序与上述列表一致。数据或单位缺失时请向我确认。';
}
export function plotPaletteEditor(colors){
 if(!colors.length)return '';
 return `<details class="plot-palette"><summary>用于绘图</summary><p class="helper">可调整顺序并填写每种颜色对应的数据系列。</p><div class="plot-palette-rows">${colors.map(({hex},i)=>`<div data-plot-row data-hex="${hex}"><span class="frequency-swatch" style="--swatch:${hex}"></span><code>${hex}</code><input class="input" aria-label="${hex} 的系列名称" maxlength="80" placeholder="系列名称（可选）"><button type="button" class="text-link" data-action="plot-up" aria-label="上移 ${hex}" ${i===0?'disabled':''}>上移</button><button type="button" class="text-link" data-action="plot-down" aria-label="下移 ${hex}" ${i===colors.length-1?'disabled':''}>下移</button></div>`).join('')}</div><div class="palette-actions">${Object.entries(plotFormats).map(([id,[name]])=>`<button type="button" class="button secondary" data-action="plot-copy" data-format="${id}">复制 ${name}</button>`).join('')}</div></details>`;
}
export async function handlePlotAction(action,el,copy){
 const editor=el.closest('.plot-palette');
 if(!editor)return;
 const list=editor.querySelector('.plot-palette-rows');
 if(action==='plot-copy'){
  const format=el.dataset.format;
  const rows=Array.from(list.children,row=>({hex:row.dataset.hex,label:row.querySelector('input').value}));
  const text=formatPlotPalette(format,rows);
  if(text)await copy(text,'已复制 '+plotFormats[format][0],'ChemLens-palette'+plotFormats[format][1]);
  return;
 }
 const row=el.closest('[data-plot-row]');
 if(action==='plot-up'&&row.previousElementSibling)list.insertBefore(row,row.previousElementSibling);
 if(action==='plot-down'&&row.nextElementSibling)list.insertBefore(row.nextElementSibling,row);
 Array.from(list.children).forEach((item,i)=>{
  item.querySelector('[data-action="plot-up"]').disabled=i===0;
  item.querySelector('[data-action="plot-down"]').disabled=i===list.children.length-1;
 });
 (el.disabled?row.querySelector('input'):el).focus();
}

export function createPaletteRatings({getAccess,refresh,toast,isShared}) {
 let owner='',loaded=false,loading=false,records=[],shared=new Map();
 const writing=new Set(),migrated=new Set();
 function sync(){
  const account=getAccess().authenticated?getAccess().userStorageKey:'';
  if(account!==owner){owner=account;loaded=false;loading=false;records=[];shared=new Map();writing.clear();migrated.clear();}
  return owner;
 }
 function ownRecord(paper){
  const doi=normalizeDOI(paper.doi);
  return records.find(row=>doi&&row.doi===doi)||records.find(row=>row.paperId===paper.id);
 }
 function summary(paper){
  sync();
  const group=shared.get(paper.id),level=group?.myRating??ownRecord(paper)?.level??0;
  return group?{...group,myRating:level}:{myRating:level,rating:level,count:level?1:0,sum:level};
 }
 async function api(options){
  const response=await fetch('/api/palette-ratings',{credentials:'same-origin',signal:AbortSignal.timeout(12000),...options});
  const data=await response.json();
  if(!response.ok)throw Error(data.error?.message||'色卡评分暂时无法保存。');
  return data;
 }
 function load(force=false){
  const account=sync();
  if(!account||loading||writing.size||loaded&&!force||getAccess().staticReader)return;
  loading=true;
  void api().then(data=>{if(sync()===account){records=data.records||[];shared=new Map((data.ratings||[]).map(row=>[row.paperId,row]));}})
   .catch(()=>{}).finally(()=>{if(sync()===account){loaded=true;loading=false;refresh();}});
 }
 function render(paper){
  load();
  if(!owner||getAccess().staticReader)return '';
  const group=summary(paper),level=group.myRating;
  if(loaded&&ownRecord(paper)?.level&&isShared?.(paper)&&!migrated.has(paper.id)){
   migrated.add(paper.id);
   void set(paper,level,{migrate:true});
  }
  return `<div class="palette-hearts" role="group" aria-label="喜欢这张色卡">${[1,2,3].map(n=>`<button type="button"
   data-action="palette-rate" data-id="${escape(paper.id)}" data-level="${n}" aria-pressed="${n<=level}"
   aria-label="喜欢这张色卡 ${n} 心" title="${n} 心" ${!loaded||loading||writing.has(paper.id)?'disabled':''}>${n<=level?'♥':'♡'}</button>`).join('')}${group.count?`<span class="rating-tally" title="平均 ${Number(group.rating.toFixed(2))} 心${group.breakdown?.map((count,i)=>' · '+(i+1)+' 心 '+count+' 人').join('')||''}">平均 ${Number(group.rating.toFixed(1))} 心 · ${group.count} 人 · 累计 ${group.sum} 心</span>`:''}</div>`;
 }
 async function set(paper,level,{migrate=false}={}){
  const account=sync();
  if(!account||!paper||loading||writing.has(paper.id)||![1,2,3].includes(level))return;
  writing.add(paper.id);
  try{
   const {record,rating}=await api({method:'PUT',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({paperId:paper.id,doi:paper.doi||'',level:!migrate&&level===summary(paper).myRating?0:level,migrate})});
   if(sync()!==account)return;
   records=records.filter(row=>row.paperId!==record.paperId&&(!record.doi||row.doi!==record.doi));
   if(rating){if(rating.count)shared.set(paper.id,rating);else shared.delete(paper.id);}
   else if(record.level)records.push(record);
  }catch(error){if(sync()===account&&!migrate)toast(error.message);}
  finally{if(sync()===account){writing.delete(paper.id);refresh();}}
 }
 return {load,render,summary,set,group:paper=>{sync();return shared.get(paper.id);}};
}
export function renderPaperPalette(paper,{compact=false,ratings=''}={}){
 const colors=paletteColors(paper),id=escape(paper.id);
 if(compact)return colors.length?`<div class="paper-palette-mini"><span>图表配色</span><div>${colors.map(c=>`<button type="button" class="mini-swatch" data-action="copy-color" data-hex="${c.hex}" style="--swatch:${c.hex}" aria-label="复制配色 ${c.hex}" title="复制 ${c.hex}"></button>`).join('')}</div><button type="button" class="text-link" data-action="paper-palette" data-id="${id}">查看色卡</button>${ratings}</div>`:'';
 return `<section class="paper-palette" data-palette-id="${id}" tabindex="-1" aria-label="论文五色参考"><div class="palette-heading"><div><span class="palette-eyebrow">本地取色</span><h3>论文五色参考</h3></div><div class="palette-actions">${colors.length?`<button type="button" class="button secondary" data-action="copy-palette" data-id="${id}">复制 HEX 色卡</button>`:''}${paper.releaseAccess?.originalPdf===false&&paper.releaseAccess?.figureImages===false?'':`<button type="button" class="button ghost" data-action="extract-palette" data-id="${id}">${colors.length?'重新取色':'提取配色'}</button>`}</div></div>${colors.length?`<div class="palette-swatches">${colors.map((c,i)=>`<button type="button" class="palette-swatch" data-action="copy-color" data-hex="${c.hex}" aria-label="复制颜色 ${c.hex}"><span class="palette-color" style="--swatch:${c.hex}"><span>0${i+1}</span></span><strong>${c.hex.toUpperCase()}</strong><small>${Number.isFinite(c.share)?(c.share*100).toFixed(1)+'% 色簇占比':'代表色'}</small></button>`).join('')}</div>${plotPaletteEditor(colors)}<p class="palette-source">${paper.palette.sourceFigures?.length?'来源：'+escape(paper.palette.sourceFigures.join('、'))+' · ':''}${paper.palette.sourcePages?.length?'PDF 第 '+escape(paper.palette.sourcePages.join('、'))+' 页':''}</p>`:'<p class="palette-annotation">可优先从已收集图表取色，也可抽样 PDF 页面。色卡最多保留五种可区分的颜色。</p>'}</section>`;
}
