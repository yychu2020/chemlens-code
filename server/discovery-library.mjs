import {hasPaperAnalysis} from '../library-workflow.js';
import {isDiscoveryCollected} from '../paper-discovery.js';
async function readRecords(bucket,prefix){const rows=[];if(!bucket.list)return rows;let cursor;do{const page=await bucket.list({prefix,limit:1000,...(cursor?{cursor}:{})});for(let i=0;i<page.objects.length;i+=10)rows.push(...(await Promise.all(page.objects.slice(i,i+10).map(async o=>(await bucket.get(o.key))?.json()))).filter(Boolean));cursor=page.truncated?page.cursor:null;}while(cursor);return rows;}
export async function discoveryLibrary(bucket,scope,env={}){
 const [own,catalog,snapshot]=await Promise.all([readRecords(bucket,`private/${scope}/papers/`),readRecords(bucket,'catalog/v1/records/'),bucket.get(`private/${scope}/workspace-state/snapshot.json`)]);
 const saved=snapshot?(await snapshot.json()).state?.papers||[]:[];
 const analyzed=[...own,...saved].filter(p=>p&&!p.demo&&(hasPaperAnalysis(p)||p.reviewedPaperId));
 return [...(env.LIBRARY_IDENTITIES||[]),...catalog.filter(r=>r.published).map(r=>r.paper),...analyzed];
}
export async function excludeCollectedEntries(entries,bucket,scope,env={}){const library=await discoveryLibrary(bucket,scope,env),excluded=[],active=[];for(const entry of entries)(isDiscoveryCollected(entry,library)?excluded:active).push(entry);return {entries:active,excludedDOIs:excluded.map(p=>p.doi)};}
