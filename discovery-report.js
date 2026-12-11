import {DISCOVERY_JOURNALS,dateDay,dayDate} from './paper-discovery.js';

// A paper can match more than one direction. These are sample statistics, not journal scope claims.
export const SEARCH_TOPICS=[
 ['电催化与电化学',/electrocatal|electrochem|electroly|oxygen reduction|oxygen evolution|co2 reduction|电催化|电化学/i],
 ['催化与反应机理',/catalys|catalyt|reaction mechan|reaction pathway|催化|反应机理/i],
 ['理论计算与模拟',/density functional|\bdft\b|molecular dynamics|simulation|computational|theoretical|量子|计算|模拟/i],
 ['机器学习与数据方法',/machine learning|deep learning|neural network|artificial intelligence|data.driven|机器学习|神经网络/i],
 ['能源与储能',/batter|supercapac|energy storage|fuel cell|hydrogen|photovolta|solar cell|电池|储能|氢能/i],
 ['材料结构与表征',/crystal|nanostruct|microscop|spectroscop|characterization|defect|interface|材料|晶体|表征|界面/i],
 ['合成与有机化学',/synthesis|synthetic|organic|polymer|合成|有机|聚合物/i],
 ['生物与环境',/protein|enzyme|biolog|biomed|pollut|environment|生物|环境|污染/i]
];
export function searchTopics(entry){const text=(entry.titleEn||'')+' '+(entry.abstract||'');const topics=SEARCH_TOPICS.filter(([,pattern])=>pattern.test(text)).map(([name])=>name);return topics.length?topics:['其他或信息不足'];}
const TITLE_HOTSPOTS=[
 ['氧还原与氧析出',/\b(?:orr|oer)\b|oxygen (?:reduction|evolution)|氧还原|氧析出/iu],
 ['二氧化碳转化',/co[₂2] (?:reduction|electroreduction|conversion)|carbon dioxide (?:reduction|conversion)|二氧化碳转化|二氧化碳还原/iu],
 ['析氢与水电解',/\bher\b|hydrogen evolution|water splitting|water electrolysis|析氢|水电解/iu],
 ['机器学习势与原子模拟',/machine.learn(?:ing|ed) potential|neural network potential|interatomic potential|机器学习势|原子势/iu],
 ['单原子与团簇催化',/single.atom|dual.atom|atomic clusters?|单原子|双原子|团簇/iu],
 ['界面与原位表征',/interfaces?|operando|in situ|界面|原位/iu],
 ['反应路径与过渡态',/reaction path|transition state|reaction network|反应路径|过渡态|反应网络/iu],
 ['电池与电解质',/batter|electrolyte|电池|电解质/iu],
];
export function titleHotspots(entry){
 const text=[entry.titleEn,entry.titleZh].filter(Boolean).join(' ').trim();
 if(!text)return [];
 return [...TITLE_HOTSPOTS,...SEARCH_TOPICS].filter(([,pattern])=>pattern.test(text)).map(([name])=>name);
}
const SYSTEMS=[
 ['锂电与钠电',/lithium|sodium.ion|li.ion|锂电|钠离子/iu],
 ['钙钛矿与光伏',/perovskite|photovoltaic|solar cell|钙钛矿|光伏/iu],
 ['燃料电池与氧反应',/fuel cell|oxygen reduction|oxygen evolution|燃料电池|氧还原|氧析出/iu],
 ['二氧化碳电转化',/co[₂2].{0,12}(?:reduction|electrolysis|conversion)|carbon dioxide reduction|二氧化碳(?:电)?(?:还原|转化)/iu],
 ['析氢与水电解',/hydrogen evolution|water splitting|water electrolysis|析氢|水电解/iu],
 ['单原子与原子团簇',/single.atom|dual.atom|atomic clusters?|单原子|双原子|团簇/iu],
 ['固态电池与固态电解质',/solid.state (?:battery|batteries|electrolyte)|固态电池|固态电解质/iu],
];
const QUESTIONS=[
 ['界面与传输',/interface|interphase|mass transport|ion transport|charge transfer|界面|传输|电荷转移/iu],
 ['结构演化与运行稳定性',/degrad|durab|stabilit|reconstruct|cycling|衰减|耐久|稳定性|重构|循环/iu],
 ['活性、选择性与反应路径',/selectiv|activit|reaction pathway|mechanism|活性|选择性|反应路径|机理/iu],
 ['原位表征与机理验证',/operando|in situ|time.resolved|spectroscop|原位|时间分辨|光谱/iu],
 ['计算模拟与数据驱动',/density functional|\bdft\b|molecular dynamics|machine learning|interatomic potential|密度泛函|分子动力学|机器学习/iu],
 ['器件工程与规模化',/scalab|large.area|commercial|manufactur|module|器件|模块|规模化/iu],
];
export function researchIntersections(entry){
 const title=[entry.titleEn,entry.titleZh].filter(Boolean).join(' ');
 return SYSTEMS.filter(([,pattern])=>pattern.test(title)).flatMap(([system])=>
  QUESTIONS.filter(([,pattern])=>pattern.test(title)).map(([question])=>system+' × '+question));
}
export function mergeSearchRanges(ranges){const sorted=ranges.map(r=>({from:r.from,until:r.until})).sort((a,b)=>a.from.localeCompare(b.from)),out=[];for(const r of sorted){const last=out.at(-1);if(last&&dateDay(r.from)<=dateDay(last.until)+1)last.until=last.until>r.until?last.until:r.until;else out.push({...r});}return out;}
export function remainingSearchRanges(query,completed){let start=query.from;const out=[];for(const r of mergeSearchRanges(completed)){if(r.until<start||r.from>query.until)continue;if(r.from>start)out.push({from:start,until:dayDate(dateDay(r.from)-1)});start=dayDate(dateDay(r.until)+1);if(start>query.until)break;}if(start<=query.until)out.push({from:start,until:query.until});return out;}
export const reportTime=value=>{const d=new Date(value);return Number.isFinite(+d)?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short',hour12:false}).format(d):'未记录';};
export const REPORT_STATUS={running:'进行中',paused:'已暂停',completed:'已完成',ended:'手动结束'};
function rankedCounts(counts){return [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));}
export function searchReportView(record){
 const allTitleTopics=new Map(),allIntersections=new Map();
 const journals=record.query.journals.map(issn=>{
  const j=record.journals[issn]||{};
  for(const [topic,n] of Object.entries(j.titleTopics||{}))allTitleTopics.set(topic,(allTitleTopics.get(topic)||0)+n);
  for(const [pattern,n] of Object.entries(j.intersections||{}))allIntersections.set(pattern,(allIntersections.get(pattern)||0)+n);
  return {issn,name:DISCOVERY_JOURNALS.find(x=>x.issn===issn)?.name||issn,
   titleSampleCount:j.titleSampleCount||0,titleTopics:rankedCounts(Object.entries(j.titleTopics||{})),
   retrieved:Object.keys(j.seen||{}).length,topics:rankedCounts(Object.entries(j.topics||{})),
   completed:mergeSearchRanges(j.completed||[]),remaining:remainingSearchRanges(record.query,j.completed||[])};
 }),batches=Object.values(record.batches||{});
 const {id,mode,query,createdAt,updatedAt,status}=record;
 const analysis=record.deepAnalysis;
 const deepAnalysis=analysis?.status==='completed'?analysis:analysis?.status==='running'?{status:'running'}:
  analysis?.status==='failed'?{status:'failed',message:analysis.message}:null;
 return {id,mode,query,createdAt,updatedAt,status,error:record.error||'',legacy:!!record.legacy,journals,
  retrieved:journals.reduce((n,j)=>n+j.retrieved,0),screened:batches.reduce((n,b)=>n+b.screened,0),
  retained:batches.reduce((n,b)=>n+b.retained,0),skipped:batches.reduce((n,b)=>n+b.skipped,0),
  pendingFailures:Object.keys(record.failures||{}).length,source:'Crossref',window:record.window||null,
  titleSampleCount:journals.reduce((n,j)=>n+j.titleSampleCount,0),titleTopics:rankedCounts(allTitleTopics),
  intersections:rankedCounts(allIntersections),deepAnalysis};
}

export function deepReportMarkdown(analysis){
 if(analysis?.status!=='completed')return [];
 return ['## 研究热点深读',analysis.overview,'题名样本 '+analysis.sampleCount+' 条'+(analysis.legacySample?'（取自旧报告可恢复的评分记录）':''),
  ...analysis.themes.flatMap(theme=>['### '+theme.title,theme.analysis,'对照阅读问题：'+theme.readingQuestion,
   ...theme.citations.map(row=>'- ['+row.title.replaceAll('[','［').replaceAll(']','］')+'](https://doi.org/'+encodeURIComponent(row.doi)+') · '+row.journal)]),analysis.limitations].filter(Boolean);
}
export function searchReportMarkdown(r){const ranges=rs=>rs.length?rs.map(x=>`${x.from} 至 ${x.until}`).join('；'):'无';return [`# 文献检索报告`,`${reportTime(r.createdAt)}（北京时间） · ${REPORT_STATUS[r.status]||r.status}`,`检索范围：${r.query.from} 至 ${r.query.until}；收录门槛：${r.query.threshold}/10。`,`研究方向：${r.query.profile}`,`获取 ${r.retrieved} 条题录；评分完成 ${r.screened} 条；达标 ${r.retained} 条；跳过已有题录 ${r.skipped} 条；待补评分 ${r.pendingFailures} 条。`,...(r.window?[`每日更新窗口（UTC）：${r.window.from} 至 ${r.window.until}`]:[]),...(r.legacy?['旧任务仅记录启用报告后的进度，较早进度未追溯。']:[]),...(r.titleSampleCount?[`## 标题研究热点`,`根据 ${r.titleSampleCount} 条题名统计：${r.titleTopics.map(([topic,n])=>topic+' '+n+' 条').join('、')||'暂无明确热点'}。`]:[]),...r.journals.flatMap(j=>[`## ${j.name}`,`本次获取 ${j.retrieved} 条；研究方向：${j.topics.map(([t,n])=>`${t} ${n}条`).join('、')||'尚无样本'}。`,`完整完成：${ranges(j.completed)}`,`未完整完成：${ranges(j.remaining)}`]),`方向统计基于本次获取题名与摘要的关键词匹配，同一论文可计入多个方向；不代表期刊整体定位。数据源：Crossref。`,...deepReportMarkdown(r.deepAnalysis),...(r.error?[`当前提示：${r.error}`]:[])].join('\n\n');}
