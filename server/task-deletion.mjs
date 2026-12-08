const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const deletedTaskKey=(scope,id)=>`private/${scope}/deleted-paper-tasks/${id.toLowerCase()}.json`;
export async function deletedTask(bucket,scope,id){const o=await bucket.get(deletedTaskKey(scope,id));if(!o)return null;const v=await o.json();return v.deletedAt?v:null;}
export async function deletedTasks(bucket,scope){const out=new Map();let cursor;do{const page=await bucket.list({prefix:`private/${scope}/deleted-paper-tasks/`,limit:1000,...(cursor?{cursor}:{})});for(let i=0;i<page.objects.length;i+=10)for(const v of await Promise.all(page.objects.slice(i,i+10).map(async o=>{const stored=await bucket.get(o.key);return stored?await stored.json():null;})))if(v?.deletedAt)out.set(v.id,v);cursor=page.truncated?page.cursor:null;}while(cursor);return out;}
const reply=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
export async function handleTaskDeletion(request,bucket,scope,{load,serialize}){
 const path=new URL(request.url).pathname;
 if(path==='/api/paper-tasks/deleted'){
  if(request.method!=='GET')return reply({error:{code:'METHOD_NOT_ALLOWED',message:'请使用GET查看已删除任务。'}},405);
  const items=[];for(const [id,marker]of await deletedTasks(bucket,scope)){const p=await load(id);if(p)items.push({deletedAt:marker.deletedAt,paper:serialize({...p,taskDeletedAt:marker.deletedAt})});}return reply({items:items.sort((a,b)=>b.deletedAt.localeCompare(a.deletedAt))});
 }
 const m=/^\/api\/papers\/([^/]+)\/task$/.exec(path);if(!m)return null;
 if(!UUID.test(m[1]))return reply({error:{code:'INVALID_PAPER_ID',message:'文献标识无效。'}},400);
 if(!['DELETE','PUT'].includes(request.method))return reply({error:{code:'METHOD_NOT_ALLOWED',message:'此任务操作仅支持删除或恢复。'}},405);
 const id=m[1].toLowerCase(),p=await load(id);if(!p)return reply({error:{code:'PAPER_NOT_FOUND',message:'未找到这篇个人文献。'}},404);
 let input;try{const raw=await request.text();if(raw.length>500)throw Error();input=JSON.parse(raw||'{}');}catch{return reply({error:{code:'INVALID_INPUT',message:'任务操作格式无效。'}},400);}
 const key=deletedTaskKey(scope,id),old=await bucket.get(key),prior=old?await old.json():null,etag=old?.httpEtag||old?.etag,condition=etag?new Headers({'If-Match':etag}):!old?new Headers({'If-None-Match':'*'}):undefined;
 if(request.method==='DELETE'){
  if(input.confirm!==true)return reply({error:{code:'CONFIRM_REQUIRED',message:'请先确认删除此任务；已上传PDF与用量记录将保留。'}},400);
  if(prior?.deletedAt)return reply({deleted:true,id,deletedAt:prior.deletedAt,pdfPreserved:true});
  if(p.status==='completed'||p.analysis)return reply({error:{code:'TASK_ALREADY_COMPLETED',message:'解读已完成，请在文献库使用移除文献。'}},409);
  const marker={id,deletedAt:new Date().toISOString(),pdfPreserved:true};if(await bucket.put(key,JSON.stringify(marker),{httpMetadata:{contentType:'application/json'},...(condition?{onlyIf:condition}:{})})===null)return reply({error:{code:'TASK_CHANGED',message:'任务状态已在别处更改，请刷新后重试。'}},409);
  return reply({deleted:true,...marker});
 }
 if(input.restore!==true)return reply({error:{code:'CONFIRM_REQUIRED',message:'请确认恢复此任务。'}},400);
 if(prior?.deletedAt&&await bucket.put(key,JSON.stringify({id,deletedAt:'',restoredAt:new Date().toISOString()}),{httpMetadata:{contentType:'application/json'},...(condition?{onlyIf:condition}:{})})===null)return reply({error:{code:'TASK_CHANGED',message:'任务状态已更新，请刷新后重试。'}},409);
 return reply({restored:true,paper:serialize({...p,taskDeletedAt:''})});
}
