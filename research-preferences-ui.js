import {FIGURE_PURPOSES,RECOMMENDATION_VOTES,suggestedDirection} from './research-preferences.js';

export function createFigurePurposes({esc,getAccess,refresh,toast}){
 let owner='',rows=new Map(),loaded=false,loading=null,filter='',failure='';
 const writes=new Set();
 function account(){
  const key=getAccess().userStorageKey||'';
  if(key!==owner){owner=key;rows=new Map();loaded=false;loading=null;filter=failure='';writes.clear();}
  return key;
 }
 async function request(options){
  const r=await fetch('/api/figure-purposes',{credentials:'same-origin',cache:'no-store',...options});
  if(!r.ok)throw Error('图表用途暂未同步，请重试。');
  return r.json();
 }
 function load(retry=false){
  const key=account();if(!key||getAccess().staticReader||loaded||loading||(failure&&!retry))return loading;
  loading=request().then(({records})=>{if(key===owner){rows=new Map(records.map(r=>[r.id,r]));loaded=true;failure='';}})
   .catch(e=>{if(key===owner)failure=e.message;}).finally(()=>{if(key===owner){loading=null;refresh();}});
  return loading;
 }
 function saved(f){account();return rows.get(f.id)?.saved??!!f.saved;}
 const tags=f=>rows.get(f.id)?.tags||[];
 async function write(f,value){
  const key=account();if(!key||writes.has(f.id))return;
  if(!loaded)await load(true);
  if(writes.has(f.id))return;
  if(!loaded||owner!==key)throw Error('请先同步个人收藏，再修改。');
  writes.add(f.id);
  try{
   const {record}=await request({method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:f.id,...value})});
   if(owner===key){rows.set(f.id,record);refresh();}
  }finally{if(owner===key)writes.delete(f.id);}
 }
 function controls(f){
  if(!getAccess().authenticated||getAccess().staticReader||!getAccess().online||!saved(f))return '';
  return `<div class="figure-purpose-tags" role="group" aria-label="私人用途"><span>私人用途</span>${FIGURE_PURPOSES.map(t=>`<button type="button" class="tag" data-action="figure-purpose" data-id="${esc(f.id)}" data-purpose="${t}" aria-pressed="${tags(f).includes(t)}">${t}</button>`).join('')}</div>`;
 }
 function filters(){
  return `<div class="figure-purpose-tags" role="group" aria-label="按我的用途筛选">${['',...FIGURE_PURPOSES].map(t=>`<button class="tag" data-action="purpose-filter" data-purpose="${t}" aria-pressed="${t===filter}">${t||'全部用途'}</button>`).join('')}${failure?'<button class="text-link" data-action="purpose-refresh">重新同步用途</button>':''}</div>`;
 }
 return {saved,controls,filters,load,match:f=>!filter||tags(f).includes(filter),setFilter:t=>{filter=t;},
  toggleTag:(f,t)=>write(f,{purpose:t,selected:!tags(f).includes(t)}),
  async toggleSaved(f){await load(true);const value=!saved(f);await write(f,{saved:value});toast(value?'已收藏，可选择私人用途':'已取消收藏');}};
}

export function createRecommendationFeedback({api,esc,refresh,toast,getAccess,getProfile,adopt}){
 let owner='',rows=new Map(),samples=[],week='',loaded=false,loading=false,error='',editing=null,pending=false;
 function sync(){
  const key=getAccess().userStorageKey||'';
  if(key!==owner){owner=key;rows=new Map();samples=[];week=error='';editing=null;loaded=loading=pending=false;}
  return key;
 }
 async function load(force=false){
  const key=sync();if(!key||loading||(!force&&(loaded||error)))return;
  loading=true;
  try{const data=await api('/api/discovery/feedback');if(key!==owner)return;
   rows=new Map(data.records.map(r=>[r.doi,r]));samples=data.samples;week=data.week;loaded=true;error='';
  }catch(e){if(key===owner)error=e.message;}
  finally{if(key===owner){loading=false;refresh();}}
 }
 function buttons(p){
  sync();
  if(!getAccess().authenticated||!p?.doi)return '';
  const title=(p.titleZh||p.title||p.titleEn||p.doi).slice(0,600);
  return `<div class="recommendation-votes" aria-label="我的推荐反馈" data-vote-doi="${esc(p.doi)}" data-vote-title="${esc(title)}">${RECOMMENDATION_VOTES.map(v=>`<button type="button" class="tag" data-recommendation-vote="${v}" aria-pressed="${rows.get(p.doi)?.vote===v}" ${!loaded||pending?'disabled':''}>${v}</button>`).join('')}</div>`;
 }
 function panel(){
  sync();
  const records=[...rows.values()];
  return `<section class="panel feedback-panel"><div class="section-header"><h2>本周漏检抽查</h2><button class="button secondary" data-feedback-refresh>刷新抽查</button></div>
   <p class="helper">${week?esc(week)+' 起 · ':''}北京时间每周一换期，抽取本周评分中比当次收录线低 1 分的论文，最多 5 篇。</p>
   ${error?`<p role="status">${esc(error)}</p>`:''}
   ${samples.map(p=>`<article><a href="https://doi.org/${esc(p.doi)}" target="_blank" rel="noopener noreferrer">${esc(p.title)}</a><p class="helper">${esc(p.journal)} · ${p.score} 分 · 当次收录线 ${p.threshold} 分</p>${p.reason?`<p>${esc(p.reason)}</p>`:''}${buttons(p)}</article>`).join('')||`<p>${loading?'正在读取抽查记录…':'本周暂无可复核的临界论文。完成筛选后会自动出现。'}</p>`}
   <h3>我的推荐反馈</h3><p>${RECOMMENDATION_VOTES.map(v=>v+' '+records.filter(r=>r.vote===v).length+' 篇').join(' · ')}</p>
   ${editing?`<label class="field">研究方向草案<textarea class="textarea" data-feedback-profile maxlength="2000" rows="6">${esc(editing.text)}</textarea></label><button class="button primary" data-feedback-apply>确认应用研究方向</button> <button class="button secondary" data-feedback-cancel>取消</button>`:
   `<button class="button secondary" data-feedback-propose ${records.length?'':'disabled'}>根据反馈拟定研究方向</button>`}
   ${records.length?`<details><summary>查看并修改已有反馈</summary>${records.sort((a,b)=>b.at.localeCompare(a.at)).map(p=>`<article><a href="https://doi.org/${esc(p.doi)}" target="_blank" rel="noopener noreferrer">${esc(p.title)}</a>${buttons(p)}</article>`).join('')}</details>`:''}
   </section>`;
 }
 function bind(root,ready){
  if(!ready)return;
  void load();
  root.querySelector('[data-feedback-profile]')?.addEventListener('input',e=>{if(editing)editing.text=e.target.value;});
  // Delegate to the stable results container across filtering and pagination.
  root.onclick=async event=>{
   const target=event.target.closest('[data-feedback-refresh],[data-feedback-cancel],[data-feedback-propose],[data-feedback-apply],[data-recommendation-vote]');if(!target||pending||!root.contains(target))return;
   const key=sync();if(!key)return;
   try{
    if(target.hasAttribute('data-feedback-refresh')){await load(true);return;}
    if(target.hasAttribute('data-feedback-cancel')){editing=null;refresh();return;}
    if(target.hasAttribute('data-feedback-propose')){
     pending=true;const previous=await getProfile();if(key!==owner)return;
     editing={previous,text:[previous,suggestedDirection([...rows.values()])].filter(Boolean).join('\n')};return;
    }
    if(target.hasAttribute('data-feedback-apply')&&editing){
     const text=editing.text.trim();if(text.length<10||text.length>2000)throw Error('请将研究方向调整为 10–2000 字。');
     pending=true;await adopt(text,editing.previous);if(key!==owner)return;editing=null;toast('已应用研究方向');return;
    }
    if(!target.hasAttribute('data-recommendation-vote'))return;
    const {voteDoi:doi,voteTitle:title}=target.closest('[data-vote-doi]').dataset;
    const vote=target.dataset.recommendationVote===rows.get(doi)?.vote?'':target.dataset.recommendationVote;
    pending=true;target.disabled=true;
    const {record}=await api('/api/discovery/feedback',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({doi,title,vote})});
    if(key!==owner)return;if(vote)rows.set(doi,record);else rows.delete(doi);
   }catch(e){toast(e.message);}finally{if(key===owner&&pending){pending=false;refresh();}}
  };
 }
 return {panel,buttons,bind,load};
}
