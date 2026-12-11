import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createBucket} from '../deploy/node28/storage.mjs';
import {handleResearchPreferences,sampleBelowThreshold} from '../server/research-preferences.mjs';
import {handleDailyDiscovery} from '../server/daily-discovery.mjs';
import {suggestedDirection,weekOfScreening} from '../research-preferences.js';

async function store(t){
 const dir=await mkdtemp(join(tmpdir(),'chemlens-pref-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return createBucket(dir);
}
const req=(path,method='GET',value)=>new Request('https://test.invalid'+path,{method,body:value&&JSON.stringify(value)});
const fig='/api/figure-purposes',feedback='/api/discovery/feedback';

test('private bookmarks merge simultaneous purposes and unbookmarking clears them',async t=>{
 const b=await store(t);
 const set=(user,value)=>handleResearchPreferences(req(fig,'PUT',{id:'fig1',...value}),b,user);
 const get=async user=>(await (await handleResearchPreferences(req(fig),b,user)).json()).records;
 await Promise.all([set('a',{purpose:'机理证据',selected:true}),set('a',{purpose:'组会背景',selected:true})]);
 assert.deepEqual((await get('a'))[0],{id:'fig1',saved:true,tags:['组会背景','机理证据']});
 assert.deepEqual(await get('b'),[]);
 await set('b',{purpose:'排版参考',selected:true});
 await set('a',{saved:false});
 assert.deepEqual((await get('a'))[0].tags,[]);
 assert.deepEqual((await get('b'))[0].tags,['排版参考']);
});
test('votes are personal, editable and retractable; proposals use actual titles',async t=>{
 const b=await store(t);
 const set=(who,vote)=>handleResearchPreferences(req(feedback,'PUT',{doi:'10.1234/abc',title:'原位监测反应中间体',vote}),b,who);
 const get=async who=>(await (await handleResearchPreferences(req(feedback),b,who)).json()).records;
 await set('a','值得读');await set('b','方向不符');await set('a','方向相关但不值得读');
 assert.match(suggestedDirection(await get('a')),/原位监测反应中间体/);
 assert.equal((await get('a')).length,1);await set('a','');assert.deepEqual(await get('a'),[]);
 assert.equal((await get('b'))[0].vote,'方向不符');
});
test('weekly sampling is distinct, bounded, stable on retries, and scoped to the threshold and Beijing week',async t=>{
 const b=await store(t),at='2026-12-06T16:00:00Z',week=weekOfScreening(at);
 assert.equal(week,'2026-12-07');assert.equal(weekOfScreening('2026-12-06T15:59:59Z'),'2026-11-30');
 const entries=Array.from({length:12},(_,i)=>({doi:'10.1234/'+Math.max(1,i),titleEn:'Paper '+i,journal:'JACS'}));
 const pairs=entries.map((p,i)=>[i,{score:i<2?3:i===2?7:6}]);
 const input={entries,threshold:7};
 const key='private/a/screening-samples/'+week+'.json';
 await sampleBelowThreshold(b,'a',{...input,manual:true},pairs,at);assert.equal(await b.get(key),null);
 await sampleBelowThreshold(b,'a',input,pairs,at);const original=(await (await b.get(key)).json()).rows;
 assert.equal(original.length,5);assert.equal(new Set(original.map(p=>p.doi)).size,5);assert.ok(original.every(p=>p.score===6));
 await sampleBelowThreshold(b,'a',input,pairs.toReversed(),at);
 assert.deepEqual((await (await b.get(key)).json()).rows,original);
 assert.equal(await b.get(key.replace('private/a/','private/b/')),null);
});
test('only explicit profile application updates the direction while preserving scheduler settings',async t=>{
 const b=await store(t),profile='研究电催化中的反应中间体与传质过程',next=profile+'，关注原位表征';
 const send=(method,data,allowed=true)=>handleDailyDiscovery(req('/api/discovery/daily/settings',method,data),{},b,'admin',{allowed});
 await send('PUT',{profile,enabled:false,threshold:7});
 assert.equal((await send('PATCH',{previous:profile,profile:next},false)).status,403);
 assert.equal((await send('PATCH',{previous:'过时的方向',profile:next})).status,409);
 assert.equal((await send('PATCH',{previous:profile,profile:next})).status,200);
 assert.deepEqual(await (await b.get('private/admin/daily-discovery/settings.json')).json(),{enabled:false,threshold:7,profile:next});
});
