import {createBibliography} from '../bibliography-ui.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {calendarDate,publicationDateFromText,journalAbbreviation} from '../paper-publication.js';
import {dailyReview} from '../daily-review.js';
import {enqueueOAPapers,oaPipelineRows,stepOAPipeline} from '../server/oa-pipeline.mjs';
import {handleBibliography,saveBibliography} from '../server/bibliography.mjs';
import {handlePaperDiscovery,discoveryScoreInput} from '../server/paper-discovery.mjs';
import {recordHash} from '../server/workspace-records.mjs';
import {DISCOVERY_RULE,DISCOVERY_JOURNALS} from '../paper-discovery.js';
import {wechatDefaults} from '../wechat-export-ui.js';
import {articleBlocks} from '../article-export.js';
import {wechatDraftInput,wechatContent} from '../server/wechat.mjs';
class Bucket{
 objects=new Map();async get(k){const v=this.objects.get(k);return v===undefined?null:{json:async()=>JSON.parse(v),text:async()=>v,etag:createHash('sha256').update(v).digest('hex')};}
 async put(k,v,o={}){const old=await this.get(k);if(o.onlyIf?.get('If-None-Match')==='*'&&old||o.onlyIf?.get('If-Match')&&o.onlyIf.get('If-Match')!==old?.etag)return null;this.objects.set(k,String(v));return {etag:'ok'};}
 async list({prefix=''}){return {objects:[...this.objects.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),truncated:false};}async delete(k){this.objects.delete(k);}
}
const item=(n,score=9)=>({doi:'10.1234/'+n,titleEn:'Computational electrode research '+n,titleZh:'电极计算方法研究'+n,abstract:'DFT simulations',issn:'1549-9618',journal:'JCTC',score,isRelevant:true,reason:'与电极计算方法直接相关',publishedDate:'2026-11-24',retainedAt:'2026-11-24T01:00:00Z'});
test('dates prefer PDF publication, accepted and then received without misreading placeholders or invalid dates',()=>{
 assert.equal(calendarDate('February 29, 2024'),'2024-02-29');assert.equal(calendarDate('29 February 2023'),'');assert.equal(calendarDate('2026-13-01'),'');
 assert.deepEqual(publicationDateFromText('Received: 3 May 2025 Accepted: 21 June 2025 Published online: 2 July 2025'),{publicationDate:'2025-07-02',dateKind:'published',dateSource:'pdf'});
 assert.equal(publicationDateFromText('Published online: xx xx xxxx Accepted: November 2, 2026').dateKind,'accepted');assert.equal(publicationDateFromText('收稿日期：2025年3月2日').publicationDate,'2025-03-02');assert.equal(publicationDateFromText('Copyright 2026. References 2023.'),null);
});
test('JCTC is a selectable journal and draft headings preserve a journal abbreviation within the title limit',()=>{
 assert.equal(DISCOVERY_JOURNALS.find(j=>j.name==='JCTC').issn,'1549-9618');assert.equal(journalAbbreviation('Nature Chemistry'),'Nat. Chem.');
 const d=wechatDefaults({journal:'Nature Chemistry',title:'界面反应机理的研究以及较长标题中文内容测试'.repeat(4)});assert.ok(d.title.startsWith('Nat. Chem. | '));assert.ok(d.title.length>32&&d.title.length<=64);assert.equal(wechatDefaults({title:'文'.repeat(80),dailyReview:true}).title.length,64);
});
test('daily reviews contain only Shanghai-today scores above eight, retain collected citations, and have no stored report',()=>{
 const r=dailyReview([item('a'),item('b',8),{...item('c'),retainedAt:'2026-11-23T01:00:00Z'},{...item('d'),retainedAt:'2026-11-23T17:00:00Z',studyType:'实验'},item('a')],'2026-11-24');assert.equal(r.papers.length,2);assert.equal(r.dailyReview,true);assert.ok(r.blocks.some(b=>b.text==='计算文章'));assert.ok(r.blocks.some(b=>b.text==='实验文章'));assert.ok(r.blocks.some(b=>b.label==='原文引用（ACS）'&&b.text?.includes('DOI: 10.1234/a')));
});
test('OA pipeline queues only 9–10 and is account-scoped, idempotent and continues the same PDF through analysis',async()=>{
 const b=new Bucket();await enqueueOAPapers(b,'owner',[item('a'),item('b',8)]);await enqueueOAPapers(b,'owner',[item('a')]);assert.equal((await oaPipelineRows(b,'owner')).length,1);assert.equal((await oaPipelineRows(b,'other')).length,0);
 const calls=[];let status='pending';const invoke=async(path,body)=>{calls.push({path,body});if(path==='/api/reference-import')return Response.json({paper:{id:'stored-paper',status:'pending'}});if(path.endsWith('/analyze')){status='processing';return Response.json({paper:{id:'stored-paper',status}});}return Response.json({paper:{id:'stored-paper',status}});};
 const env={},options={invoke,fetcher:async()=>Response.json({publication_date:'2026-11-24',open_access:{is_oa:true},best_oa_location:{is_oa:true,pdf_url:'https://www.nature.com/a.pdf'}}),now:Date.now()};
 let d=await stepOAPipeline(b,'owner',env,options);assert.equal(d.last.status,'ready');d=await stepOAPipeline(b,'owner',env,options);assert.equal(d.last.status,'stored');assert.equal(calls[0].body.analyze,false);d=await stepOAPipeline(b,'owner',env,options);assert.equal(d.last.status,'analyzing');status='completed';d=await stepOAPipeline(b,'owner',env,{...options,now:options.now+6000});assert.equal(d.pending,0);assert.equal(d.imported,1);assert.equal(calls.filter(c=>c.path.endsWith('/analyze')).length,1);assert.equal(calls.filter(c=>c.path==='/api/reference-import').length,1);
});
test('OA metadata failures become actionable and an uncertain model task is never automatically resubmitted',async()=>{
 const b=new Bucket();await enqueueOAPapers(b,'x',[item('a')]);let r=(await oaPipelineRows(b,'x'))[0];await b.put(r.key,JSON.stringify({...r,status:'analyze-sending',paperId:'p'}));let writes=0;
 const d=await stepOAPipeline(b,'x',{}, {invoke:async(path,body)=>{if(body)writes++;return Response.json({paper:{id:'p',status:'failed',error:{code:'AI_START_UNCERTAIN',message:'模型提交状态未知'}}});}});assert.equal(d.needsAttention,1);assert.equal(writes,0);assert.equal(d.last.status,'needs-review');
});
test('website bibliography is account-scoped and index updates cannot replace a PDF date',async()=>{
 const b=new Bucket(),p=item('a');await saveBibliography(b,'owner','p',p.doi,{publicationDate:'2026-10-02',dateKind:'accepted',dateSource:'pdf'});await saveBibliography(b,'owner','p',p.doi,{publicationDate:'2026-11-24',dateKind:'published',dateSource:'index',isOA:true});
 const r=await(await handleBibliography(new Request('https://test.invalid/api/paper-bibliography'),{},b,'owner')).json();assert.equal(r.records[0].publicationDate,'2026-10-02');assert.equal(r.records[0].isOA,true);assert.equal((await(await handleBibliography(new Request('https://test.invalid/api/paper-bibliography'),{},b,'other')).json()).records.length,0);
});
test('a stale scoring receipt recovers cached rows and returns only genuinely missing rows without another paid request',async()=>{
 const b=new Bucket(),entries=[item('a'),item('b')],input={requestId:crypto.randomUUID(),entries,threshold:9,profile:'电催化与DFT计算方法研究方向'},query={...input,entries:entries.map(p=>({doi:p.doi,titleEn:p.titleEn,journal:'JCTC',issn:p.issn,abstract:p.abstract,publishedDate:p.publishedDate,authors:[],url:'https://doi.org/'+p.doi,evidence:'title-and-abstract'}))};
 const inputHash=createHash('sha256').update(JSON.stringify({...discoveryScoreInput(input),requestId:undefined})).digest('hex');await b.put('private/owner/discovery-usage/'+input.requestId+'.json',JSON.stringify({inputHash,status:'processing',event:{at:'2026-01-01T00:00:00Z'}}));
 const hash=await recordHash(JSON.stringify([DISCOVERY_RULE,entries[0].doi,input.profile,entries[0].titleEn,entries[0].abstract]));await b.put('private/owner/discovery-assessments/'+hash+'.json',JSON.stringify({index:0,score:9,is_relevant:true,title_zh:'电极计算方法研究',reason:'与电极计算方法直接相关'}));let paid=0;
 const r=await handlePaperDiscovery(new Request('https://test.invalid/api/discovery/score',{method:'POST',body:JSON.stringify(input)}),{AI_PROVIDER:'zhipu'},b,'owner',{allowed:true,call:()=>{paid++;throw Error();}}),d=await r.json();assert.equal(r.status,200);assert.equal(d.recovered,true);assert.equal(d.entries.length,1);assert.equal(d.failedEntries.length,1);assert.equal(d.failedEntries[0].doi,entries[1].doi);assert.equal(paid,0);
});
test('real article-export blocks including labels and source links validate before a WeChat draft is sent',()=>{
 const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9YKZl1sAAAAASUVORK5CYII=',p={title:'催化机理研究',journal:'Nature Chemistry',doi:'10.1234/test',summary:{researchQuestion:'反应如何发生？',mainFindings:['发现界面作用']},insight:{highlight:'界面作用影响催化'}},blocks=articleBlocks(p,[],[],{readingURL:'https://test.invalid/#papers'}),d=wechatDraftInput({requestId:crypto.randomUUID(),title:'Nat. Chem. | 催化机理研究',digest:'相关研究',author:'',images:[],cover:png,blocks});assert.ok(d.blocks.some(b=>b.type==='label'));assert.ok(wechatContent(d.blocks).includes('反应如何发生'));assert.throws(()=>wechatDraftInput({requestId:crypto.randomUUID(),title:'x',digest:'',author:'',images:[],cover:png,blocks:[{type:'link',url:'javascript:alert(1)',text:'bad'}]}),/链接无效/);
});

test('OA enrichment preserves PDF-derived dates from the published library in both server and UI',async t=>{
 const p={id:'public-paper',doi:'10.1234/public'},pdf={paperId:p.id,doi:p.doi,publicationDate:'2026-06-03',dateKind:'accepted',dateSource:'pdf'},b=new Bucket();
 const r=await handleBibliography(new Request('https://test.invalid/api/paper-bibliography',{method:'POST',body:JSON.stringify({paperId:p.id,doi:p.doi})}),{LIBRARY_BIBLIOGRAPHY:[pdf]},b,'owner',{fetcher:async()=>Response.json({publication_date:'2026-11-24',open_access:{is_oa:true}})});assert.equal((await r.json()).record.publicationDate,pdf.publicationDate);
 t.mock.method(globalThis,'fetch',async(url,options)=>Response.json(String(url).includes('library-bibliography')?{records:[pdf]}:options?.method==='POST'?{record:{...p,paperId:p.id,isOA:true,publicationDate:'2026-11-24',dateSource:'index'}}:{records:[{paperId:p.id,doi:p.doi,isOA:true,publicationDate:'2026-11-24',dateSource:'index'}]}));
 const ui=createBibliography({getAccess:()=>({authenticated:true}),getPapers:()=>[],refresh:()=>{}});await ui.load();assert.equal(ui.apply(p).publicationDate,pdf.publicationDate);assert.equal(ui.apply(p).isOA,true);await ui.ensure(p);assert.equal(ui.apply(p).publicationDate,pdf.publicationDate);
});

test('deleting a task stops its durable OA pipeline without starting analysis or downloading again',async()=>{
 const b=new Bucket();await enqueueOAPapers(b,'owner',[item('deleted')]);const row=(await oaPipelineRows(b,'owner'))[0];await b.put('private/owner/deleted-paper-tasks/'+row.requestId+'.json',JSON.stringify({id:row.requestId,deletedAt:new Date().toISOString()}));let calls=0;
 const d=await stepOAPipeline(b,'owner',{}, {invoke:()=>{calls++;throw Error();},fetcher:()=>{calls++;throw Error();}});assert.equal(d.last.status,'deleted');assert.equal(d.pending,0);assert.equal(calls,0);
});
