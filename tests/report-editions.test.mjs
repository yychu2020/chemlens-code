import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fridayWindow,weeklySource,handleEdition} from '../server/report-editions.mjs';
import {personalServices} from '../deploy/node28/personal-services.mjs';

test('Friday cutoff is 09:00 Beijing, including year rollover',()=>{
 assert.equal(fridayWindow(Date.parse('2027-01-01T00:59:59Z')).id,'2026-12-25');
 assert.deepEqual(fridayWindow(Date.parse('2027-01-01T01:00:00Z')),{id:'2027-01-01',from:'2026-12-25T01:00:00.000Z',until:'2027-01-01T01:00:00.000Z'});
});

test('both main journals, half-open interval, persisted translations, shared reading and personal email',async()=>{
 const records=new Map();
 const bucket={get:async k=>records.has(k)?{json:async()=>JSON.parse(records.get(k))}:null,put:async(k,v)=>records.set(k,v)};
 const window=fridayWindow(),calls=[];
 await weeklySource(bucket,window,async url=>{
  const issn=url.pathname.split('/')[2];calls.push(issn);
  const make=(d,t)=>({DOI:'10.1000/'+issn+d,title:['Energy storage'],created:{'date-time':t},published:{'date-parts':[[2026,12,8]]}});
  return Response.json({message:{items:[make('a',window.from),make('b',window.until)]}});
 });
 assert.deepEqual(calls,['0028-0836','0036-8075']);
 const messages=[],mails=[];
 const env={AI_PROVIDER:'zhipu',SEND_REPORT:async(...args)=>mails.push(args)};
 const action=async(name,owner=true,data=null)=>handleEdition(new Request('https://test.invalid/api/report-editions/'+name+'?kind=weekly&id='+window.id,{method:name==='read'?'GET':'POST',...(data?{body:JSON.stringify(data)}:{})}),env,bucket,'scope',{owner,allowed:true,call:async(path,body)=>{
  messages.push(body);
  if(!body.response_format)return {choices:[{message:{content:'本期两篇文章涉及储能技术，比较了研究方向；题录不足以推断全年趋势。'}}]};
  return {choices:[{message:{content:messages.length===1?'malformed':JSON.stringify(messages.length<=3?{titles:[{i:0,zh:messages.length===2?'储能甲':'储能乙'}],insight:'比较两项储能研究'}:{analysis:'两篇文章提供了储能研究的证据。'})}}]};
 }});
 assert.equal((await action('step',false)).status,403);
 assert.equal((await (await action('prepare')).json()).total,2);
 assert.equal((await (await action('step')).json()).processed,0);
 assert.equal((await (await action('step')).json()).processed,1);
 assert.equal((await (await action('step')).json()).processed,2);
 assert.equal((await (await action('step')).json()).ready,true);
 const {doc}=await (await action('read',false)).json();assert.equal(doc.rows.length,2);assert.ok(doc.analysis);assert.ok(doc.rows.every(p=>p.zh&&p.date&&p.journal));
 assert.equal((await action('mail',false,{to:'group@example.org'})).status,200);
 assert.match(mails[0][2],/储能乙/);assert.match(mails[0][2],/Science/);assert.match(mails[0][2],/Nature/);
 assert.equal(messages.length,4);
});

test('concurrent mail and AI settings remain encrypted and account-isolated across restart',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'chemlens-account-'));
 try{
  const service=personalServices(dir,'test-secret','unused');
  await Promise.all([service.save('alice',{kind:'ai',provider:'zhipu',model:'test-model',key:'test-private-key'}),service.save('alice',{kind:'mail',email:'sample@qq.com',password:'test-private-mail'})]);
  const fresh=personalServices(dir,'test-secret','unused'),profile=await fresh.get('alice');
  assert.equal(profile.ai.key,'test-private-key');assert.equal(profile.mail.email,'sample@qq.com');assert.deepEqual(await fresh.get('bob'),{});
  const files=await readdir(join(dir,'account-services'));assert.equal(files.length,1);assert.ok(!(await readFile(join(dir,'account-services',files[0]))).includes('test-private'));
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('daily report includes low-scoring retrieved titles and legacy retained papers only in the selected account and days',async()=>{
 const id='7d76d1ca-1eba-4000-8000-07fab42fe9d0',scope='alice',day='2026-12-08',issn='0028-0836',files=new Map();
 const bucket={get:async k=>files.has(k)?{json:async()=>JSON.parse(files.get(k))}:null,put:async(k,v)=>files.set(k,v),list:async({prefix})=>({objects:[...files.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),truncated:false})};
 const store=(k,v)=>bucket.put(k,JSON.stringify(v));
 await store('private/alice/discovery-reports/index/1.json',{id,from:day,until:day});
 await store('private/alice/discovery-reports/'+id+'.json',{id,query:{from:day,until:day,journals:[issn]},mode:'manual',status:'completed',createdAt:day,journals:{[issn]:{seen:{'10.1000/low':[day,'Low score paper','']},completed:[]}},batches:{},failures:{}});
 const legacy={doi:'10.1000/legacy',titleEn:'Earlier retained paper',titleZh:'旧文献',score:6,journal:'Science',publishedDate:'2024-12-01',screeningDates:[day]};
 await store('private/alice/discovery-entries/legacy.json',legacy);
 await store('private/alice/discovery-entries/other-day.json',{...legacy,doi:'10.1000/other-day',screeningDates:['2026-12-09']});
 await store('private/bob/discovery-entries/another.json',{...legacy,doi:'10.1000/other-account'});
 const action=(name,method)=>handleEdition(new Request('https://example.org/api/report-editions/'+name+'?kind=daily&id='+day,{method}),{},bucket,scope,{owner:false,allowed:true});
 assert.equal((await (await action('prepare','POST')).json()).total,2);
 const {doc}=await (await action('read','GET')).json();
 assert.deepEqual(doc.rows.map(p=>p.doi),['10.1000/legacy','10.1000/low']);
});
