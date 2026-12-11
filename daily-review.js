import {DISCOVERY_JOURNALS,discoveryStudyType} from './paper-discovery.js';
import {acsCitation} from './paper-citations.js';
export const DEFAULT_DAILY_THRESHOLD=9;
export const isDailyThreshold=value=>Number.isInteger(value)&&value>=0&&value<=10;
export const dailyThreshold=value=>isDailyThreshold(value)?value:DEFAULT_DAILY_THRESHOLD;
export const dailyThresholdLabel=threshold=>threshold===0?'不限分数':`${threshold} 分及以上`;
export const reviewDay=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
export function recentReviewDays(today=reviewDay()){
 const stamp=Date.parse(today+'T00:00:00Z');if(!Number.isFinite(stamp)||new Date(stamp).toISOString().slice(0,10)!==today)throw Error('日报日期无效。');
 return Array.from({length:7},(_,i)=>new Date(stamp-i*86400000).toISOString().slice(0,10));
}
const flagshipJournals=new Set(['0028-0836','1095-9203']);
const leadingJournals=new Set(['2041-1723','0002-7863','1521-3773','2058-7546','2520-1158',
 '2375-2548','1748-3387','1755-4330','1476-1122','2731-0582','2731-6084','1759-5045','2522-5839','2662-8457']);

export function dailyReadingRecommendation(papers) {
 return papers.filter(p=>Number.isFinite(p.score)).map(paper=>{
  const journal=DISCOVERY_JOURNALS.find(item=>item.issn===paper.issn||item.name===paper.journal);
  const quality=!journal?6:flagshipJournals.has(journal.issn)?10:leadingJournals.has(journal.issn)?9:8;
  return {paper,quality,relevance:paper.score,score:(quality+paper.score)/2};
 }).sort((a,b)=>b.score-a.score||b.relevance-a.relevance||
  String(a.paper.doi||'').localeCompare(String(b.paper.doi||'')))[0]||null;
}
export function reviewForDays(entries,selected=[reviewDay()],{today=reviewDay(),threshold=DEFAULT_DAILY_THRESHOLD}={}){
 const allowed=recentReviewDays(today);if(!Array.isArray(selected)||selected.some(d=>!allowed.includes(d)))throw Error('请选择最近7天内的筛选日期。');
 const dates=[...new Set(selected)].sort(),date=dates.length===1?dates[0]:today,period=dates.length===1?date:'所选'+dates.length+'天',title=dates.length===1?date+' 高相关文献日报':today+' 自选'+dates.length+'日文献汇总';
 const day=value=>{try{return value?new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date(value)):'';}catch{return '';}};
 threshold=dailyThreshold(threshold);
 const seen=new Set(),papers=entries.filter(p=>p.score>=threshold&&(dates.includes(day(p.retainedAt))||(p.screeningDates||[]).some(d=>dates.includes(d)))&&!seen.has(p.doi)&&seen.add(p.doi)).sort((a,b)=>b.score-a.score||a.doi.localeCompare(b.doi));
 const recommendation=dailyReadingRecommendation(papers);
 const groups=[['计算文章',papers.filter(p=>discoveryStudyType(p)==='纯计算')],['实验文章',papers.filter(p=>discoveryStudyType(p)!=='纯计算')]],blocks=[{type:'heading',level:1,text:title},{type:'paragraph',text:papers.length?`${period}共收录 ${papers.length} 篇文献（${dailyThresholdLabel(threshold)}），其中计算文章 ${groups[0][1].length} 篇、实验文章 ${groups[1][1].length} 篇。以下根据题名、摘要和评分理由整理。`:dates.length?`所选日期尚无符合当前分数线的文献（${dailyThresholdLabel(threshold)}）。`:'请至少选择一个筛选日期。'}];
 if(dates.length)blocks.push({type:'paragraph',text:'统计收录／补筛日期：'+dates.join('、')+'（北京时间）；同一DOI只计一次。'});
 if(recommendation){
  const {paper,quality,relevance,score}=recommendation;
  blocks.push({type:'label',label:dates.length===1?'当日荐读':'所选日期荐读',
   text:`${paper.titleZh||paper.titleEn}（${paper.journal||'期刊待补充'}）\n综合 ${score}/10 · 站内期刊优先级 ${quality}/10 · 相关性 ${relevance}/10，各占 50%。${paper.doi?' DOI: '+paper.doi:''}`});
 }
 for(const [title,list]of groups)if(list.length){
  blocks.push({type:'heading',level:2,text:title});
  for(const p of list){
   const citation=acsCitation(p);
   blocks.push({type:'heading',level:3,text:(p.journal||'')+' | '+(p.titleZh||p.titleEn),role:'report-paper',doi:p.doi||''},
    {type:'paragraph',text:`相关性${p.score}/10。${p.reason||'请结合原文判断可借鉴之处。'}`},
    {type:'paragraph',text:'发表日期：'+(p.publishedDate||'待核实')});
   if(citation)blocks.push({type:'label',label:'原文引用（ACS）',text:citation});
  }
 }
 if(papers.length)blocks.push({type:'paragraph',text:'建议优先查看与当前反应、材料或方法直接相关的工作，再对照原文记录可迁移的思路。此日报仅据检索题录与初筛结果生成，未将摘要判断视为全文结论。'});
 return {date,dates,papers,blocks,title,recommendation,digest:`${period}收录${papers.length}篇文献，计算${groups[0][1].length}篇、实验${groups[1][1].length}篇。`,dailyReview:true};
}
export const dailyReview=(entries,date=reviewDay())=>reviewForDays(entries,[date],{today:date});
