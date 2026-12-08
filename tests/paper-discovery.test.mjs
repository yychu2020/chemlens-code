import test from 'node:test';import assert from 'node:assert/strict';
import {validateDiscoveryQuery,discoveryPlan,discoveryScope,highScoreEntries,discoveryBackup,crossrefEntry,filterFiguresByJournal,figureJournalFacets,discoveryCSV,dateDay} from '../paper-discovery.js';
import {discoveryScoreInput,validateDiscoveryScores,handlePaperDiscovery,readDiscoveryUsage} from '../server/paper-discovery.mjs';
import {handleApi} from '../server/api.mjs';
const q={from:'2026-11-01',until:'2026-11-10',journals:['2041-1723'],threshold:8,profile:'电催化OER、DFT和机器学习势研究方向'},issn=q.journals[0];
const entry={doi:'10.1234/example',titleEn:'Machine learning for electrocatalysis',issn,journal:'Nature Communications',publishedDate:'2026-11-01',abstract:'Electrocatalysis and machine learning potentials.',authors:['A. Author']};
const history=(from,until,status='completed',query=q)=>({id:from+until,issn,from,until,status,scope:discoveryScope(query,issn),at:'2026-11-23T00:00:00Z',screened:3,kept:1});
test('completed overlapping intervals are unioned; only genuinely unsearched inclusive dates are planned',()=>{
 const h=[history('2026-11-02','2026-11-04'),history('2026-11-04','2026-11-06'),history('2026-11-08','2026-11-09')];
 assert.deepEqual(discoveryPlan(q,h).map(x=>[x.from,x.until]),[['2026-11-01','2026-11-01'],['2026-11-07','2026-11-07'],['2026-11-10','2026-11-10']]);
 assert.equal(discoveryPlan(q,[history(q.from,q.until)]).length,0);
});
test('failed or interrupted searches never hide a range, and profile, threshold and journal changes form new scopes',()=>{
 for(const status of ['failed','interrupted'])assert.equal(discoveryPlan(q,[history(q.from,q.until,status)]).length,1);
 const h=[history(q.from,q.until)];for(const changed of [{...q,threshold:7},{...q,profile:q.profile+'，燃料电池'},{...q,journals:['2058-7546']}])assert.equal(discoveryPlan(changed,h).length,1);
});
test('date validation handles leap days and disallows invalid, reversed and unbounded research requests',()=>{
 assert.ok(Number.isFinite(dateDay('2024-02-29')));assert.throws(()=>dateDay('2026-02-29'));
 for(const v of [{...q,from:'2026-12-01'},{...q,until:'2027-11-03'},{...q,journals:['https://evil.test']},{...q,threshold:11}])assert.throws(()=>validateDiscoveryQuery(v));
});
test('only qualifying high scores are retained, DOI deduplication survives URL and case variations',()=>{
 const p={...entry,score:8,titleZh:'机器学习用于电催化',reason:'与电催化直接相关',isRelevant:true};
 const m=highScoreEntries([p],[{...p,doi:'https://doi.org/10.1234/EXAMPLE',score:9},{...p,doi:'10.1234/low',score:7},{...p,doi:'10.1234/no',score:10,isRelevant:false}],{threshold:8,profile:q.profile});
 assert.equal(m.entries.length,1);assert.equal(m.added,0);assert.equal(m.entries[0].score,9);assert.equal(m.entries[0].url,'https://doi.org/10.1234/example');
 const backup=discoveryBackup({version:1,entries:m.entries,history:[history(q.from,q.until)]});assert.equal(backup.entries.length,1);assert.ok(discoveryCSV([{...p,titleZh:'=HYPERLINK("evil")'}]).includes('\t=HYPERLINK'));
 assert.throws(()=>discoveryBackup({version:1,entries:[{...p,score:99}],history:[]}));
});
test('Crossref metadata is cleaned without asking a model to invent source facts, and missing abstracts stay explicit',()=>{
 const p=crossrefEntry({DOI:'10.1234/Test','title':['O<sub>2</sub> &amp; H<sup>+</sup> transport'],published:{'date-parts':[[2023,7,1]]},author:[{given:'A',family:'Author'}]},issn);
 assert.equal(p.doi,'10.1234/test');assert.equal(p.titleEn,'O2 & H+ transport');assert.equal(p.evidence,'title-only');assert.equal(p.publishedDate,'2023-07-01');assert.equal(crossrefEntry({title:['No DOI']},issn),null);
});
test('journal facets count unique figures and the journal selection composes with other figure filters',()=>{
 const p=[{id:'p1',journal:'Nature Energy'},{id:'p2',journal:'JACS'}],f=[{id:'f1',paperId:'p1'},{id:'f2',paperId:'p1'},{id:'f3',paperId:'p2'}];
 assert.deepEqual(figureJournalFacets([...f,f[0]],p),[{journal:'JACS',count:1},{journal:'Nature Energy',count:2}]);assert.deepEqual(filterFiguresByJournal(f,p,'Nature Energy').map(x=>x.id),['f1','f2']);assert.equal(filterFiguresByJournal(f,p,'').length,3);
});
const requestId='ab000000-0000-4000-8000-000000000001',input=()=>({requestId,profile:q.profile,threshold:8,entries:[entry,{...entry,doi:'10.1234/low'}]});
const scores={results:[{index:0,score:9,is_relevant:true,title_zh:'机器学习用于电催化',reason:'电催化和机器学习势与研究方向高度相关'},{index:1,score:4,is_relevant:false,title_zh:'其他研究',reason:'与研究方向关联有限'}]};
test('every input must receive one valid score; missing and duplicate rows cannot silently mark searches complete',()=>{
 const i=discoveryScoreInput(input());assert.equal(validateDiscoveryScores(scores,i).entries.length,1);for(const result of [{results:[scores.results[0]]},{results:[scores.results[0],scores.results[0]]},{results:[{...scores.results[0],score:11},scores.results[1]]}])assert.throws(()=>validateDiscoveryScores(result,i));
});
class Bucket{objects=new Map();async get(k){const s=this.objects.get(k);return s?{json:async()=>JSON.parse(s)}:null;}async put(k,s,o={}){if(o.onlyIf?.get('If-None-Match')==='*'&&this.objects.has(k))return null;this.objects.set(k,s);return {};}async list({prefix=''}){return{objects:[...this.objects.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),truncated:false};}}
const req=(body=input())=>new Request('https://test.invalid/api/discovery/score',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
test('GLM scoring is owner-gated, idempotent and returns only high scores while keeping actual receipts separate',async()=>{
 const bucket=new Bucket(),env={AI_PROVIDER:'zhipu'},calls=[];const options={allowed:true,call:async(path,body)=>{calls.push([path,body]);return {choices:[{finish_reason:'stop',message:{content:JSON.stringify(scores)}}],usage:{prompt_tokens:420,completion_tokens:90,total_tokens:510}};}};
 assert.equal((await handlePaperDiscovery(req(),env,bucket,'owner',{...options,allowed:false})).status,403);assert.equal(calls.length,0);
 let r=await handlePaperDiscovery(req(),env,bucket,'owner',options),d=await r.json();assert.equal(r.status,200);assert.equal(d.entries.length,1);assert.equal(d.excluded,1);assert.equal(d.event.usage.totalTokens,510);assert.equal(calls.length,1);
 d=await(await handlePaperDiscovery(req(),env,bucket,'owner',options)).json();assert.equal(d.cached,true);assert.equal(calls.length,1);
 assert.equal((await handlePaperDiscovery(req({...input(),threshold:6}),env,bucket,'owner',options)).status,409);assert.equal((await readDiscoveryUsage(bucket,'owner')).length,1);assert.equal((await readDiscoveryUsage(bucket,'other')).length,0);
 const persisted=[...bucket.objects.values()].join('');assert.ok(!persisted.includes('10.1234/low'));assert.ok(!persisted.includes('Authorization'));assert.equal(calls[0][1].messages.some(m=>JSON.stringify(m).includes('image_url')),false);
});
test('source proxy fixes the upstream host, preserves cursor pagination and never calls the scoring model',async()=>{
 let fetched;const url='https://test.invalid/api/discovery/works?'+new URLSearchParams({issn,from:q.from,until:q.until,cursor:'opaque cursor value'});const r=await handlePaperDiscovery(new Request(url),{},new Bucket(),'owner',{allowed:false,call:()=>{throw Error('No AI');},fetchMetadata:async u=>{fetched=u;return Response.json({message:{'total-results':1,items:[{DOI:entry.doi,title:[entry.titleEn]}]}});}});assert.equal(r.status,200);assert.equal(fetched.origin,'https://api.crossref.org');assert.equal(fetched.searchParams.get('cursor'),'opaque cursor value');assert.equal(fetched.searchParams.get('sort'),'indexed');assert.equal((await r.json()).nextCursor,null);
});
test('hosted discovery requires sign-in and ordinary members cannot use the paid score endpoint',async()=>{
 const r=await handleApi(new Request('https://test.invalid/api/discovery/works'),{BUCKET:new Bucket()});assert.equal(r.status,401);
 const member=new Request(req(),{headers:{'Content-Type':'application/json','oai-authenticated-user-id':'member','oai-authenticated-user-email':'member@test.invalid'}});assert.equal((await handleApi(member,{BUCKET:new Bucket(),AI_PROVIDER:'zhipu',ZHIPU_API_KEY:'inert',CHEMLENS_AI_OWNER_ONLY:'1',CHEMLENS_OWNER_EMAIL:'owner@test.invalid'})).status,403);
});

const singleReq=(action,data)=>new Request('https://test.invalid/api/discovery/'+action,
 {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
const singleWork={DOI:'10.1038/s41467-026-79619-x',type:'journal-article',
 title:['Active surface phases of Ni-based water splitting electrodes'],
 'container-title':['Nature Communications'],ISSN:['2041-1723'],
 published:{'date-parts':[[2026,12,1]]},abstract:'In situ measurements of electrode phases.'};

test('single lookup resolves exact DOI and Nature or ACS original URLs and offers Crossref title matches',async()=>{
 const bucket=new Bucket(),acs='10.1021/acs.jctc.6c01914';
 const seen=[];
 const options={allowed:false,fetchMetadata:async url=>{
  seen.push(url);
  assert.equal(url.hostname,'api.crossref.org');
  if(url.pathname==='/works'){
   assert.equal(url.searchParams.get('query.title'),'Active surface phases');
   return Response.json({message:{items:[singleWork]}});
  }
  const doi=decodeURIComponent(url.pathname.slice('/works/'.length));
  return Response.json({message:doi===acs?{...singleWork,DOI:acs}:singleWork});
 }};
 for(const [query,expected] of [
  [singleWork.DOI,singleWork.DOI],
  ['https://doi.org/'+singleWork.DOI,singleWork.DOI],
  ['https://www.nature.com/articles/s41467-026-79619-x_reference.pdf',singleWork.DOI],
  ['https://pubs.acs.org/jctcce/article-pdf/doi/'+acs+'/69386289/acs.jctc.6c01914.pdf',acs],
  ['Active surface phases',singleWork.DOI],
 ]){
  const response=await handlePaperDiscovery(singleReq('lookup',{query}),{},bucket,'owner',options);
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.entries[0].doi,expected);
  assert.equal(result.entries[0].alreadyCollected,false);
 }
 assert.equal(seen.length,5);
});

test('single publisher lookup reads citation metadata while keeping arbitrary hosts and redirects outside the fetch path',async()=>{
 const seen=[];
 const options={allowed:false,fetchMetadata:async url=>{
  seen.push(url.href);
  if(url.hostname==='www.sciencedirect.com'){
   assert.equal(url.search,'');
   if(url.pathname.endsWith('/redirect'))return new Response(null,{status:302,headers:{Location:'https://127.0.0.1/private'}});
   return new Response('<meta content="'+singleWork.DOI+'" name="citation_doi">',
    {headers:{'Content-Type':'text/html'}});
  }
  assert.equal(url.hostname,'api.crossref.org');
  return Response.json({message:singleWork});
 }};
 const bucket=new Bucket();
 const lookup=async query=>(await handlePaperDiscovery(singleReq('lookup',{query}),{},bucket,'owner',options)).json();
 assert.equal((await lookup('https://www.sciencedirect.com/science/article/pii/example?token=private')).entries[0].doi,singleWork.DOI);
 assert.deepEqual((await lookup('https://www.sciencedirect.com/redirect')).entries,[]);
 assert.deepEqual((await lookup('https://other.example/no-doi')).entries,[]);
 assert.equal(seen.length,3);
 assert.ok(seen.every(url=>!url.includes('127.0.0.1')&&!url.includes('token')));
});

test('manual selection scores confirmed metadata outside the journal presets and saves even a low relevance score only once',async()=>{
 const b=new Bucket(),env={AI_PROVIDER:'zhipu'};
 const work={...singleWork,ISSN:['1234-5678'],'container-title':['An unlisted chemistry journal']};
 let scoresCalled=0;
 const options={allowed:true,fetchMetadata:async url=>{
  assert.equal(decodeURIComponent(url.pathname),'/works/'+work.DOI);
  return Response.json({message:work});
 },call:async()=>{
  scoresCalled++;
  return {choices:[{message:{content:JSON.stringify({results:[{index:0,score:2,is_relevant:false,title_zh:'镍基水分解电极的活性表面相',reason:'与当前研究方向关联有限'}]})}}]};
 }};
 const input={doi:work.DOI,profile:q.profile,requestId};
 const r=await handlePaperDiscovery(singleReq('add',input),env,b,'owner',options);
 assert.equal(r.status,200);
 const saved=(await r.json()).entries[0];
 assert.equal(saved.score,2);
 assert.equal(saved.isRelevant,false);
 assert.equal(saved.manualAdded,true);
 assert.equal(saved.journal,'An unlisted chemistry journal');
 assert.equal(saved.retentionThreshold,0);
 const lookup=await handlePaperDiscovery(singleReq('lookup',{query:work.DOI}),env,b,'owner',options);
 assert.equal((await lookup.json()).entries[0].alreadyCollected,true);
 const repeated=await handlePaperDiscovery(singleReq('add',{...input,requestId:crypto.randomUUID()}),env,b,'owner',options);
 assert.equal((await repeated.json()).skipped,1);
 assert.equal(scoresCalled,1);
 assert.equal([...b.objects.keys()].filter(key=>key.includes('/discovery-entries/')).length,1);
});
