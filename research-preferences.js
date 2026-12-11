export const FIGURE_PURPOSES=['组会背景','技术路线','机理证据','排版参考'];
export const RECOMMENDATION_VOTES=['值得读','方向相关但不值得读','方向不符'];
export function weekOfScreening(at=Date.now()){
 const day=new Date(Number(new Date(at))+8*3600000);
 day.setUTCDate(day.getUTCDate()-(day.getUTCDay()+6)%7);
 return day.toISOString().slice(0,10);
}
export function suggestedDirection(records){
 const groups=RECOMMENDATION_VOTES.map(vote=>records.filter(r=>r.vote===vote)
  .sort((a,b)=>b.at.localeCompare(a.at)).slice(0,2).map(r=>'《'+r.title.slice(0,75)+'》'));
 return groups.map((examples,i)=>examples.length?['优先推荐与','涉及与','降低与'][i]+examples.join('、')+
  ['相近的研究问题或方法。','相似的主题时，优先选择有直接方法或证据可借鉴的工作。','相近但偏离当前方向的工作的优先级。'][i]:'').filter(Boolean).join('\n');
}
