const PREFIX='community-ratings/v1/figures/';
const MAX_BYTES=1024*1024;
export const validRatingId=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9_:-]{0,159}$/i.test(value)&&!['__proto__','constructor','prototype'].includes(value.toLowerCase());
export const ratingHash=async text=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(v=>v.toString(16).padStart(2,'0')).join('');
class RatingError extends Error{constructor(status,message){super(message);this.status=status;}}
function json(data,status=200,request){const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};if(request?.headers.get('Origin')==='https://chemlens.example.test'){headers['Access-Control-Allow-Origin']='https://chemlens.example.test';headers.Vary='Origin';}return new Response(JSON.stringify(data),{status,headers});}
function userId(request){const value=request.headers.get('oai-authenticated-user-id');return value&&value.trim()&&value.length<=512&&!/[\u0000-\u001f\u007f]/u.test(value)?value:null;}
async function publishedPaper(id,env,cache){
 if(!validRatingId(id))return null;
 if(!cache.has(id)){
  const object=await env.BUCKET.get('catalog/v1/records/'+id+'.json'),record=object?await object.json():null;
  cache.set(id,record?.published===true?record:null);
 }
 return cache.get(id);
}
export async function publicPalettePaper(id,env,cache){
 return Object.values(env.PUBLIC_FIGURES||{}).includes(id)||Boolean(await publishedPaper(id,env,cache));
}
async function allowed({paperId,figureId},env,cache){
 return env.PUBLIC_FIGURES?.[figureId]===paperId||Boolean((await publishedPaper(paperId,env,cache))?.figures?.some(f=>f.id===figureId));
}
export function ratingSummary(votes,user,max){
 const breakdown=Array(max).fill(0);
 for(const score of Object.values(votes||{}))if(Number.isInteger(score)&&score>0&&score<=max)breakdown[score-1]++;
 const count=breakdown.reduce((a,b)=>a+b,0);
 const sum=breakdown.reduce((total,n,index)=>total+n*(index+1),0),mine=votes?.[user];
 return {rating:count?sum/count:0,sum,count,breakdown,myRating:user&&Number.isInteger(mine)&&mine>0&&mine<=max?mine:null};
}
export async function listRatingRecords(bucket,prefix){
 const rows=[],seen=new Set();let cursor;
 do{
  const page=await bucket.list({prefix,limit:500,...(cursor?{cursor}:{})});
  for(let i=0;i<page.objects.length;i+=12){
   const batch=await Promise.all(page.objects.slice(i,i+12).map(async item=>{
    const object=await bucket.get(item.key);
    return object&&!(object.size>MAX_BYTES)?object.json():null;
   }));
   rows.push(...batch.filter(Boolean));
  }
  cursor=page.truncated?page.cursor:null;
  if(page.truncated&&(!cursor||seen.has(cursor)))throw new RatingError(503,'评分列表暂未完整读取，请刷新。');
  if(cursor)seen.add(cursor);
 }while(cursor);
 return rows;
}
export async function writeCommunityRating(bucket,key,identity,user,score,max,{onlyMissing=false}={}){
 for(let attempt=0;attempt<8;attempt++){
  const object=await bucket.get(key);
  if(object?.size>MAX_BYTES)throw new RatingError(503,'评分记录超过容量。');
  const record=object?await object.json():{...identity,votes:{}};
  if(Object.entries(identity).some(([field,value])=>record[field]!==value))throw new RatingError(409,'评分对象已变更，请刷新。');
  const summary=ratingSummary(record.votes,user,max);
  if((onlyMissing&&summary.myRating)||(score||null)===summary.myRating)return summary;
  const votes={...record.votes};
  if(score)votes[user]=score;else delete votes[user];
  const raw=JSON.stringify({...record,votes,updatedAt:new Date().toISOString()});
  if(new TextEncoder().encode(raw).length>MAX_BYTES)throw new RatingError(413,'评分记录超过容量。');
  const onlyIf=object?{etagMatches:object.etag}:{etagDoesNotMatch:'*'};
  if(await bucket.put(key,raw,{onlyIf,httpMetadata:{contentType:'application/json'}}))return ratingSummary(votes,user,max);
 }
 throw new RatingError(409,'同时评分人数较多，请重试。');
}
export async function handleFigureRatings(request,env,scope=null){
 if(new URL(request.url).pathname!=='/api/figure-ratings')return null;
 try{
  const bucket=env.BUCKET,method=request.method,identity=userId(request);
  if(!bucket?.get||!bucket?.put||!bucket?.list)throw new RatingError(503,'评分服务暂不可用。');
  const user=identity?await ratingHash('chemlens-rating:'+identity):null,cache=new Map();
  const ownPrefix=scope?'private/'+scope+'/figure-ratings/':'';
  if(method==='GET'){
   const ratings={};
   const [publicRows,privateRows]=await Promise.all([listRatingRecords(bucket,PREFIX),ownPrefix?listRatingRecords(bucket,ownPrefix):[]]);
   for(const row of publicRows)if(validRatingId(row.figureId)&&await allowed(row,env,cache)){
    const score=ratingSummary(row.votes,user,5);
    if(score.count)ratings[row.figureId]=score;
   }
   for(const row of privateRows)if(validRatingId(row.figureId)&&!ratings[row.figureId]&&row.rating>0&&row.rating<=5){
    ratings[row.figureId]=ratingSummary({[user]:row.rating},user,5);
   }
   return json({ratings},200,request);
  }
  if(method!=='PUT')throw new RatingError(405,'评分接口仅支持读取与更新。');
  if(!user)throw new RatingError(401,'请登录或注册后评分。');
  if(request.headers.get('Origin')!==new URL(request.url).origin)throw new RatingError(403,'请在工作台网页中提交评分。');
  const raw=await request.text();if(raw.length>4096)throw new RatingError(413,'评分请求过大。');
  let input;try{input=JSON.parse(raw);}catch{throw new RatingError(400,'评分格式不正确。');}
  const {figureId,paperId,rating}=input||{};
  if(!validRatingId(figureId)||!validRatingId(paperId)||!Number.isInteger(rating)||rating<0||rating>5)throw new RatingError(400,'请选择 1–5 星或取消评分。');
  const file=(await ratingHash(figureId))+'.json';
  if(await allowed(input,env,cache)){
   const result=await writeCommunityRating(bucket,PREFIX+file,{figureId,paperId},user,rating,5);
   return json({figureId,...result},200,request);
  }
  if(!ownPrefix||input.personal!==true)throw new RatingError(404,'未找到可评价的图表。');
  const key=ownPrefix+file;
  if(rating){
   const saved=await bucket.put(key,JSON.stringify({figureId,paperId,rating}),{httpMetadata:{contentType:'application/json'},...(input.migrate===true?{onlyIf:{etagDoesNotMatch:'*'}}:{})});
   if(!saved){const old=await bucket.get(key);if(old)return json({figureId,...ratingSummary({[user]:(await old.json()).rating},user,5)},200,request);}
  }
  else if(await bucket.get(key))await bucket.delete(key);
  return json({figureId,...ratingSummary({[user]:rating},user,5)},200,request);
 }catch(error){return json({error:{code:'FIGURE_RATING_ERROR',message:error instanceof RatingError?error.message:'评分服务暂不可用，请稍后重试。'}},error instanceof RatingError?error.status:503,request);}
}
