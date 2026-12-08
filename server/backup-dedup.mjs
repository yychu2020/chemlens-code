import {paperIdentity} from '../paper-identity.js';
import {planBackupPapers} from '../backup-dedup.js';
import {claimPaperIdentity,releaseIdentityClaims,duplicateMessage} from './paper-dedupe.mjs';
async function records(bucket,prefix){const values=[];let cursor;do{const page=await bucket.list({prefix,limit:1000,...(cursor?{cursor}:{})});for(let i=0;i<page.objects.length;i+=10)values.push(...(await Promise.all(page.objects.slice(i,i+10).map(async o=>(await bucket.get(o.key))?.json()))).filter(Boolean));cursor=page.truncated?page.cursor:null;}while(cursor);return values;}
export async function backupKnownPapers(bucket,scope,env={}){
 const own=await records(bucket,`private/${scope}/papers/`),catalog=(await records(bucket,'catalog/v1/records/')).filter(x=>x.published).map(x=>({...x.paper,id:x.id})),snapshot=await bucket.get(`private/${scope}/workspace-state/snapshot.json`);
 return [...(env.LIBRARY_IDENTITIES||[]),...catalog,...own,...(snapshot?(await snapshot.json()).state?.papers||[]:[])];
}
export async function checkBackupPapers(request,bucket,scope,env={}){
 if(request.method!=='POST')return Response.json({error:{message:'请使用POST核对备份。'}},{status:405});
 try{const raw=await request.text();if(raw.length>1500000)throw Error('请分批核对备份。');const v=JSON.parse(raw);if(!Array.isArray(v.papers)||v.papers.length>500||v.papers.some(p=>!p||typeof p.id!=='string'||p.id.length>160))throw Error('备份文献清单无效。');const plan=planBackupPapers(v.papers,await backupKnownPapers(bucket,scope,env));return Response.json({acceptedIds:plan.accepted.map(p=>p.id),duplicates:plan.duplicates},{headers:{'Cache-Control':'no-store'}});}catch(e){return Response.json({error:{message:e.message||'备份查重未完成。'}},{status:400});}
}
export async function guardBackupPaper(bucket,scope,env,paper){
 const known=(await backupKnownPapers(bucket,scope,env)).filter(p=>p.id!==paper.id),plan=planBackupPapers([paper],known);
 if(plan.duplicates.length){const d=plan.duplicates[0],e=Error(`重复文献：${d.title} 已存在为“${d.existingTitle}”，已拒绝重复上传。`);e.status=409;e.code='DUPLICATE_BACKUP_PAPER';throw e;}
 const result=await claimPaperIdentity(bucket,scope,paperIdentity(paper),paper.id);
 if(result.duplicate){await releaseIdentityClaims(bucket,result.claimed,paper.id);const e=Error(duplicateMessage(result.duplicate));e.status=409;e.code='DUPLICATE_BACKUP_PAPER';throw e;}
}
