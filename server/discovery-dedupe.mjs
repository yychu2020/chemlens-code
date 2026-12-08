import {normalizeDOI,paperIdentity} from '../paper-identity.js';
import {recordHash} from './workspace-records.mjs';
const snapshots=new WeakMap();
async function collect(bucket,prefix,accept){
 const out=new Set();if(!bucket.list)return out;
 let cursor;const seen=new Set();do{const page=await bucket.list({prefix,limit:1000,...(cursor?{cursor}:{})});
  for(let i=0;i<page.objects.length;i+=10)await Promise.all(page.objects.slice(i,i+10).map(async x=>{const o=await bucket.get(x.key);if(!o)return;const v=o.json?await o.json():JSON.parse(await o.text()),p=accept(v);if(p){const doi=paperIdentity(p).doi;if(doi)out.add(doi);}}));
  cursor=page.truncated?page.cursor:null;if(cursor&&seen.has(cursor))throw Error('文献查重分页异常，请重试。');if(cursor)seen.add(cursor);
 }while(cursor);return out;
}
async function libraryDOIs(bucket,scope){
 let cache=snapshots.get(bucket);if(!cache){cache=new Map();snapshots.set(bucket,cache);}
 const old=cache.get(scope);if(old&&old.at>Date.now()-30000)return old.promise;
 const promise=Promise.all([collect(bucket,'catalog/v1/records/',v=>v.published?v.paper:null),collect(bucket,`private/${scope}/papers/`,v=>v)]).then(rows=>new Set(rows.flatMap(s=>[...s])));
 cache.set(scope,{at:Date.now(),promise});try{return await promise;}catch(e){cache.delete(scope);throw e;}
}
export async function filterNewDiscoveryEntries(entries,bucket,scope,env){
 const library=await libraryDOIs(bucket,scope);for(const p of env.LIBRARY_IDENTITIES||[]){const doi=paperIdentity(p).doi;if(doi)library.add(doi);}
 const results=[];
 for(let i=0;i<entries.length;i+=12)results.push(...await Promise.all(entries.slice(i,i+12).map(async p=>{const doi=normalizeDOI(p.doi);if(library.has(doi))return null;const key=await recordHash(doi),[saved,claimed]=await Promise.all([bucket.get(`private/${scope}/discovery-entries/${key}.json`),bucket.get(`private/${scope}/paper-identities/doi/${key}.json`)]);let owned=false;if(claimed){const v=claimed.json?await claimed.json():JSON.parse(await claimed.text());owned=!v.released;}return saved||owned?null:p;})));
 return {entries:results.filter(Boolean),skipped:results.filter(p=>!p).length};
}
