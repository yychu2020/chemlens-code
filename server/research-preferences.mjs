import {normalizeDOI} from '../paper-identity.js';
import {FIGURE_PURPOSES,RECOMMENDATION_VOTES,weekOfScreening} from '../research-preferences.js';
import {recordHash} from './workspace-records.mjs';

const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const read=async(bucket,key)=>(await bucket.get(key))?.json();

async function list(bucket,prefix){
 const rows=[];let cursor;
 do{
  const page=await bucket.list({prefix,limit:200,...(cursor?{cursor}:{})});
  for(let i=0;i<page.objects.length;i+=16){
   const records=await Promise.all(page.objects.slice(i,i+16).map(o=>read(bucket,o.key)));
   rows.push(...records.filter(Boolean));
  }
  cursor=page.truncated?page.cursor:null;
 }while(cursor);
 return rows;
}
async function edit(bucket,key,change){
 for(let attempt=0;attempt<8;attempt++){
  const object=await bucket.get(key),old=object?await object.json():null;
  const next=change(old);
  if(next===old)return old;
  const onlyIf=object?{'If-Match':object.httpEtag||object.etag}:{'If-None-Match':'*'};
  if(await bucket.put(key,JSON.stringify(next),{onlyIf:new Headers(onlyIf),httpMetadata:{contentType:'application/json'}})!==null)return next;
 }
 throw Error('记录正在更新，请重试。');
}
export async function sampleBelowThreshold(bucket,scope,input,pairs,at){
 if(input.manual||!input.threshold)return;
 const week=weekOfScreening(at);
 const batch=await Promise.all([...pairs].filter(([,row])=>row?.score===input.threshold-1).map(async([i,row])=>{
  const paper=input.entries[i];
  return {doi:paper.doi,title:String(row.title_zh||paper.titleEn||paper.doi).slice(0,500),journal:paper.journal,score:row.score,
   threshold:input.threshold,reason:String(row.reason||'').slice(0,450),order:await recordHash(week+'|'+paper.doi)};
 }));
 if(!batch.length)return;
 await edit(bucket,'private/'+scope+'/screening-samples/'+week+'.json',old=>{
  const rows=old?.rows||[],known=new Set(rows.map(p=>p.doi));
  const extra=[];
  for(const paper of batch.sort((a,b)=>a.order.localeCompare(b.order))){
   if(rows.length+extra.length>=5)break;
   if(!known.has(paper.doi)){known.add(paper.doi);extra.push(paper);}
  }
  return extra.length?{week,rows:[...rows,...extra]}:old;
 });
}
export async function handleResearchPreferences(request,bucket,scope){
 const path=new URL(request.url).pathname,figures=path==='/api/figure-purposes';
 const root='private/'+scope+'/',prefix=root+(figures?'figure-purposes/':'screening-feedback/');
 if(request.method==='GET'){
  const records=await list(bucket,prefix);
  if(figures)return reply({records});
  const week=weekOfScreening();
  return reply({records:records.filter(r=>r.vote),week,samples:(await read(bucket,root+'screening-samples/'+week+'.json'))?.rows||[]});
 }
 if(request.method!=='PUT')return reply({error:{message:'不支持此操作。'}},405);
 let value;try{const raw=await request.text();if(raw.length>3000)throw Error();value=JSON.parse(raw);}catch{return reply({error:{message:'记录格式不正确。'}},400);}
 if(!value||typeof value!=='object')return reply({error:{message:'缺少记录。'}},400);
 if(figures){
  const {id,purpose,selected,saved}=value;
  if(typeof id!=='string'||!id.trim()||id.length>240||
      !(FIGURE_PURPOSES.includes(purpose)&&typeof selected==='boolean'&&saved===undefined||typeof saved==='boolean'&&purpose===undefined))return reply({error:{message:'请选择有效图表和用途。'}},400);
  const record=await edit(bucket,prefix+await recordHash(id)+'.json',old=>{
   const tags=new Set(old?.tags||[]);
   if(purpose){if(selected)tags.add(purpose);else tags.delete(purpose);}
   if(saved===false)tags.clear();
   return {id,saved:saved??(selected||old?.saved===true),tags:FIGURE_PURPOSES.filter(t=>tags.has(t))};
  });
  return reply({record});
 }
 const doi=normalizeDOI(value.doi),vote=value.vote;
 if(!doi||doi.length>240||(!RECOMMENDATION_VOTES.includes(vote)&&vote!=='')||typeof value.title!=='string'||!value.title.trim()||value.title.length>600)return reply({error:{message:'请选择有效的推荐反馈。'}},400);
 const record={doi,vote,title:value.title.trim(),at:new Date().toISOString()};
 const key=prefix+await recordHash(doi)+'.json';
 if(vote)await bucket.put(key,JSON.stringify(record),{httpMetadata:{contentType:'application/json'}});else await bucket.delete(key);
 return reply({record});
}
