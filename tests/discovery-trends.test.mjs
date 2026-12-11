import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {classifyTrendTitle,risingTrendRows,summarizeTrends,trendWindows} from '../discovery-trends.js';
import {DISCOVERY_JOURNALS} from '../paper-discovery.js';
import {handleDiscoveryTrends} from '../server/discovery-trends.mjs';
import {ensureSearchReport,recordSearchPage,progressSearchReport} from '../server/discovery-reports.mjs';

const now=Date.parse('2026-12-07T17:00:00Z'),windows=trendWindows(14,now);
const row=(doi,title,date)=>({doi:'10.1234/'+doi,title,date});

test('the windows use complete Beijing days and cover two consecutive equal periods',()=>{
 assert.deepEqual(windows,{recent:{from:'2026-11-24',until:'2026-12-07'},previous:{from:'2026-11-10',until:'2026-11-23'}});
 assert.deepEqual(classifyTrendTitle('A machine learning potential for CO₂ reduction'),{directions:['carbon'],methods:['mlp']});
 assert.deepEqual(classifyTrendTitle('SimPoly: Simulation of polymers with machine learning force fields derived from first principles').methods,['dft','mlp']);
 assert.deepEqual(classifyTrendTitle('Operando Raman spectroscopy of anion exchange membrane water electrolysis'),{directions:['water'],methods:['operando','spectra']});
});

test('trend comparison uses shares, counts DOI once and excludes an incomplete journal from both periods',()=>{
 const carbon='Operando CO2 reduction on copper',battery='Solid-state battery electrolytes',
  previous=Array.from({length:40},(_,i)=>row('old-'+i,i<8?carbon:battery,'2026-11-16')),
  recent=Array.from({length:40},(_,i)=>row('new-'+i,i<16?carbon:battery,'2026-12-02'));
 const report=summarizeTrends([
  {name:'甲刊',status:'done',rows:[...previous,...recent.slice(0,10)]},
  {name:'乙刊',status:'done',rows:[recent[0],...recent.slice(10)]},
  {name:'丙刊',status:'failed',rows:[row('ignore',carbon,'2026-12-02')]},
 ],windows);
 assert.equal(report.counts.recent.titles,40);
 assert.equal(report.counts.previous.matched,40);
 assert.deepEqual(report.coverage.map(j=>j.included),[true,true,false]);
 const [rise]=risingTrendRows(report.directions);
 assert.equal(rise.id,'carbon');assert.equal(rise.delta,20);assert.equal(rise.recent,16);
 assert.equal(new Set(rise.examples.map(item=>item.journal)).size,2);
 assert.ok(report.intersections.some(row=>row.id==='carbon/operando'));
 const little=summarizeTrends([{name:'甲刊',status:'done',rows:[recent[0],previous[0]]}],windows);
 assert.equal(little.comparable,false);
 assert.deepEqual(risingTrendRows(little.directions),[]);
});

class Bucket{
 objects=new Map();
 async list({prefix}){return {objects:[...this.objects.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key})),truncated:false};}
 async get(key){const data=this.objects.get(key);return data?{httpEtag:this.etag(data),json:async()=>JSON.parse(data)}:null;}
 etag(data){return '"'+createHash('sha256').update(data).digest('hex')+'"';}
 async put(key,data,{onlyIf}={}){assert.ok(Buffer.byteLength(key.split('/').at(-1))+41<=255,'storage uses a UUID-suffixed temporary file');const old=this.objects.get(key);if(onlyIf?.get('If-None-Match')==='*'&&old||onlyIf?.get('If-Match')&&(!old||onlyIf.get('If-Match')!==this.etag(old)))return null;this.objects.set(key,data);return true;}
}
const origin='https://trend.test';
const req=(action='',body,query='days=14')=>new Request(origin+'/api/discovery/trends'+(action?'/'+action:'')+'?'+query,body===undefined?{}:{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});

test('custom dates and selected journals summarize scoped search reports without reading Crossref, preserve legacy limits and ground AI findings',async t=>{
 const bucket=new Bucket(),env={OPENAI_API_KEY:'test-only'},scope='researcher';
 const metadata=t.mock.method(globalThis,'fetch',async()=>{throw Error('Trend must not request metadata');});
 const issns=DISCOVERY_JOURNALS.slice(0,2).map(j=>j.issn);
 const entry=(id,title,publishedDate,issn=issns[0])=>({doi:'10.1234/'+id,titleEn:title,publishedDate,issn,abstract:'Operando spectroscopy traces intermediates.'});
 const make=async(owner=scope)=>{
  const id=crypto.randomUUID(),query={from:'2026-11-15',until:'2026-12-07',journals:issns,profile:'计算催化与原位反应界面条件',threshold:8};
  await ensureSearchReport(bucket,owner,{id,query});
  await recordSearchPage(bucket,owner,id,issns[0],[
   entry('recent','Operando CO2 reduction','2026-12-04'),
   entry('old','CO2 reduction on copper','2026-11-28'),
   entry('out-of-bounds','CO2 reduction in a flow cell','2026-11-17'),
   entry('repeat','Operando CO2 reduction on gold','2026-12-05'),
  ]);
  await recordSearchPage(bucket,owner,id,issns[1],[entry('excluded','Carbon dioxide conversion','2026-12-05',issns[1])]);
  await progressSearchReport(bucket,owner,id,{completed:{issn:issns[0],from:query.from,until:query.until}});
  return id;
 };
 const id1=await make();await make();await make('different-scope');
 const recordKey=`private/${scope}/discovery-reports/${id1}.json`,legacy=await (await bucket.get(recordKey)).json();
 delete legacy.journals[issns[0]].seen['10.1234/recent'];
 legacy.journals[issns[0]].seen['10.1234/old-stored']=true;
 legacy.journals[issns[0]].seen['10.1234/old-missing']=true;
 await bucket.put(recordKey,JSON.stringify(legacy));
 await bucket.put(`private/${scope}/discovery-entries/old-stored.json`,JSON.stringify(entry('old-stored','Operando CO2 reduction on silver','2026-12-01')));
 await bucket.put(`private/${scope}/discovery-entries/unrelated.json`,JSON.stringify(entry('unrelated','Operando CO2 reduction on zinc','2026-12-01')));
 const query='from=2026-12-01&until=2026-12-07&journal='+issns[0];
 const options={now,scope,allowAI:true};
 const run=async(action,body,extra={},selection=query)=>handleDiscoveryTrends(req(action,body,selection),env,bucket,{...options,...extra});
 assert.equal((await run('start',{}, {},'from=2026-12-07&until=2026-12-01')).status,400);
 assert.equal((await run('start',{}, {},query+'&journal=invalid')).status,400);
 const done=await(await run('start',{})).json();
 assert.equal(done.report.counts.recent.titles,3);
 assert.equal(done.report.counts.previous.titles,1);
 assert.equal(done.report.sourceCount,2);
 assert.equal(done.report.unavailable,1);
 assert.equal(done.report.coverage.length,1);
 assert.equal(done.report.coverage[0].recentDays,7);
 assert.equal(done.report.comparable,false);
 assert.equal(done.report.directions[0].delta,null);
 assert.equal((await(await run('',undefined,{scope:'different-scope'})).json()).report,null);
 assert.equal((await(await run('start',{})).json()).report.id,done.report.id);
 const all=await(await run('start',{}, {},'from=2026-12-01&until=2026-12-07')).json();
 assert.equal(all.report.coverage.length,DISCOVERY_JOURNALS.length);
 assert.equal(all.report.counts.recent.titles,4);
 assert.equal(metadata.mock.callCount(),0);
 let modelCalls=0;
 const call=async(_path,body)=>{
  modelCalls++;
  const input=JSON.parse(body.input[1].content),topic=input.metrics.find(row=>row.id==='carbon');
  assert.equal(input.comparable,false);
  assert.ok(input.papers.some(p=>p.abstract.includes('intermediates')));
  return {output:[{content:[{type:'output_text',text:JSON.stringify({overview:'原位技术常见。',insights:[{
   topic:topic.id,observation:'比较题名中的研究路线。',priority:'优先对照工况测试。',gap:'需要比较电解质条件。',check:'检查气氛和运行条件。',citations:[topic.evidence[0],999999],
  }]})}]}]};
 };
 const analysis=await(await run('analysis',{id:done.report.id},{call})).json();
 assert.equal(analysis.report.analysis.insights[0].cites.length,1);
 assert.equal(analysis.report.analysis.insights[0].gap,'需要比较电解质条件。');
 assert.equal((await run('analysis',{id:done.report.id},{call})).status,200);
 assert.equal(modelCalls,1);
});
