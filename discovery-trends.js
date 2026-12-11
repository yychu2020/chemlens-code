import {dateDay,dayDate} from './paper-discovery.js';

export const TREND_DAYS=[7,14,30,60,90,180,365];
const dateInBeijing=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});

export function trendWindows(days,now=Date.now()){
 const end=dateDay(dateInBeijing.format(new Date(now)))-1;
 return trendDateWindows(dayDate(end-days+1),dayDate(end));
}

export function trendDateWindows(from,until){
 const start=dateDay(from),end=dateDay(until),days=end-start+1;
 if(days<1||start-days<dateDay('0001-01-01'))throw Error('请选择有效的起止日期。');
 return {recent:{from,until},previous:{from:dayDate(start-days),until:dayDate(start-1)}};
}

const DIRECTIONS=[
 ['water','水电解与析氢析氧',/water (?:splitting|electrolys|electrolyz)|hydrogen evolution|oxygen evolution|water oxidation|水分解|水电解|析氢|析氧/iu],
 ['fuel','氧还原与燃料电池',/oxygen reduction|fuel cell|氧还原|燃料电池/iu],
 ['carbon','二氧化碳转化',/(?:co[₂2]|carbon dioxide)[-\s]*(?:electro)?(?:reduction|conversion|hydrogenation|capture|electrolys)|co[₂2]rr|二氧化碳(?:还原|转化|电解|捕集)/iu],
 ['organic','有机电合成与生物质增值',/electrosynthesis|electroorganic|paired electrolysis|biomass (?:valorization|conversion)|glycerol oxidation|propylene oxidation|有机电合成|配对电解|生物质增值|甘油氧化|丙烯氧化/iu],
 ['nitrogen','氮转化与氨合成',/nitrogen fixation|nitrogen reduction|nitrate (?:reduction|conversion)|ammonia (?:synthesis|production|oxidation)|固氮|氮还原|硝酸根还原|合成氨|氨氧化/iu],
 ['battery','电池与储能',/\bbatter(?:y|ies)\b|(?:lithium|sodium|zinc)[ -]ion|solid[ -]state electrolyt|supercapacitor|电池|储能|固态电解质/iu],
 ['sites','原子级催化位点',/single[ -]atom|dual[ -]atom|atomically dispersed|\bm[-–]n[-–]c\b|atomic clusters?|单原子|双原子|原子级分散/iu],
 ['porous','多孔框架与分离材料',/metal[ -]organic framework|covalent organic framework|\b(?:mofs?|cofs?|zeolites?)\b|porous membrane|分子筛|沸石|有机框架|多孔膜/iu],
 ['solar','光伏与光催化',/photovoltaics?|photocataly|solar cells?|太阳能电池|光伏|光催化/iu],
];
const METHODS=[
 ['dft','DFT 与第一性原理',/density functional|\bdft\b|\bab initio\b|first[ -]principles?|密度泛函|第一性原理/iu],
 ['mlp','机器学习势与原子模拟',/machine[ -]learn(?:ing|ed)[ -](?:based[ -])?(?:interatomic )?(?:potentials?|force[ -]fields?)|neural[ -]network (?:potentials?|force[ -]fields?)|foundation interatomic|机器学习(?:势|力场)|神经网络势/iu],
 ['dynamics','分子动力学与增强采样',/molecular dynamics|metadynamics|umbrella sampling|enhanced sampling|分子动力学|元动力学|伞形采样|增强采样/iu],
 ['data','数据驱动设计与高通量筛选',/\b(?:active|interactive) learning\b|(?:machine learning|neural networks?).{0,60}(?:predict|design|discover|screen)|(?:predict|design|discover|screen).{0,60}machine learning|data[ -]driven (?:design|discovery|screening)|high[ -]throughput (?:screening|computation|experiment)|autonomous (?:laborator|discover)|主动学习|交互学习|机器学习.{0,15}(?:筛选|预测|设计|发现)|高通量筛选|数据驱动(?:设计|发现)/iu],
 ['operando','原位与工况表征',/\boperando\b|\bin[ -]situ\b.{0,50}\b(?:spectroscop|microscop|diffraction|characteriz)|原位(?:光谱|表征|显微|衍射)|工况表征/iu],
 ['spectra','光谱与同位素示踪',/x[ -]ray absorption|infrared spectroscop|raman spectroscop|mass spectrometr|isotop(?:e|ic) (?:label|tracking|tracing)|同步辐射|红外光谱|拉曼光谱|质谱|同位素(?:标记|示踪)/iu],
 ['microscopy','原子分辨显微与成像',/atomic[ -]resolution|electron microscopy|scanning tunnell?ing|transmission electron|原子分辨|电子显微|扫描隧道/iu],
 ['device','膜电极、流动电解与器件验证',/membrane electrode assembl|flow (?:cell|electrolyz)|gas diffusion electrode|stack (?:performance|operation)|pilot[ -]scale|膜电极|流动电解|气体扩散电极|器件验证/iu],
];

function matches(entries,title){return entries.filter(([, ,pattern])=>pattern.test(title)).map(([id])=>id);}
export function classifyTrendTitle(title){
 const directions=matches(DIRECTIONS,title),methods=matches(METHODS,title);
 if(methods.includes('mlp')&&methods.includes('data')&&!/\b(?:active|interactive) learning\b|high[ -]throughput|screening|discovery|主动学习|交互学习|高通量|筛选/iu.test(title))methods.splice(methods.indexOf('data'),1);
 return {directions,methods};
}

function collect(groups,id,row,window){
 const group=groups.get(id)||{recent:0,previous:0,journals:new Set(),examples:[]};
 group[window]++;
 if(window==='recent'){
  if(group.examples.length<3){
   if(!group.journals.has(row.journal))group.examples.unshift(row);else group.examples.push(row);
  }else if(!group.journals.has(row.journal)){
   const repeated=group.examples.findIndex((example,i)=>group.examples.findIndex(p=>p.journal===example.journal)<i);
   if(repeated>=0)group.examples.splice(repeated,1,row);
  }
  group.journals.add(row.journal);
 }
 groups.set(id,group);
}

export function summarizeTrends(journals,windows,{consistentCoverage=true}={}){
 const counts={recent:{titles:0,matched:0},previous:{titles:0,matched:0}},seen=new Set();
 const directions=new Map(),methods=new Map(),pairs=new Map(),coverage=[];
 for(const journal of journals){
  const included=journal.status==='done';
  const summary={name:journal.name,included,recent:0,previous:0,...(included?{}:{message:journal.error||'尚未完整读取'})};
  if(included)for(const row of journal.rows){
   if(seen.has(row.doi))continue;
   const period=row.date>=windows.recent.from&&row.date<=windows.recent.until?'recent':row.date>=windows.previous.from&&row.date<=windows.previous.until?'previous':null;
   if(!period)continue;
   seen.add(row.doi);summary[period]++;counts[period].titles++;
   const selected=classifyTrendTitle(row.title);
   if(!selected.directions.length&&!selected.methods.length)continue;
   counts[period].matched++;
   const example={...row,journal:journal.name};
   for(const key of selected.directions)collect(directions,key,example,period);
   for(const key of selected.methods)collect(methods,key,example,period);
   for(const direction of selected.directions)for(const method of selected.methods)collect(pairs,direction+'/'+method,example,period);
  }
  coverage.push(summary);
 }
 const comparable=consistentCoverage&&counts.recent.matched>=30&&counts.previous.matched>=30;
 function metrics(id,label,item){
  const recentShare=counts.recent.matched?100*item.recent/counts.recent.matched:0;
  const previousShare=counts.previous.matched?100*item.previous/counts.previous.matched:0;
  const delta=comparable?recentShare-previousShare:null;
  return {id,label,recent:item.recent,previous:item.previous,recentShare,previousShare,delta,journals:item.journals.size,examples:item.examples};
 }
 const list=(rules,groups)=>rules.filter(([id])=>groups.has(id)).map(([id,label])=>metrics(id,label,groups.get(id)))
  .sort((a,b)=>b.recent-a.recent||b.previous-a.previous||a.id.localeCompare(b.id));
 const directionNames=new Map(DIRECTIONS.map(([id,label])=>[id,label])),methodNames=new Map(METHODS.map(([id,label])=>[id,label]));
 const intersections=[...pairs].filter(([,row])=>row.recent>=2).map(([id,item])=>{
  const [direction,method]=id.split('/');return metrics(id,directionNames.get(direction)+' × '+methodNames.get(method),item);
 }).sort((a,b)=>b.recent-a.recent||a.id.localeCompare(b.id)).slice(0,8);
 return {windows,counts,comparable,coverage,directions:list(DIRECTIONS,directions),methods:list(METHODS,methods),intersections};
}

export function risingTrendRows(rows){
 return rows.filter(row=>row.delta!==null&&row.delta>=2&&row.recent>=5&&row.recent+row.previous>=8&&row.journals>=2)
  .sort((a,b)=>b.delta-a.delta||b.recent-a.recent);
}
