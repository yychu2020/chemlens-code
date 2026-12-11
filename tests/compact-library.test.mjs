import test from 'node:test';
import assert from 'node:assert/strict';
import {paletteFrequency,paletteGradient,similarPaletteGroups,formatPlotPalette} from '../palette-view.js';
import {paginateItems} from '../gallery-tools.js';
import {dailyReadingRecommendation,reviewForDays} from '../daily-review.js';
import {rankLibraryCandidates} from '../library-search-ui.js';
import {handleLibrarySearch} from '../server/library-search.mjs';
import {backupSHA256,createBackupZIP,legacyBackupRestorable,mergeBackupState,
 readBackupZIP,validateBackupManifest,validateBackupState} from '../workspace-backup.js';

test('frequent colors count once per paper and the mosaic also includes rare colors',()=>{
 const papers=Array.from({length:4},(_,i)=>({palette:{colors:i<3?
  [{hex:'#aabbcc'},{hex:'#AABBCC'},{hex:'#223344'}]:[{hex:'#223344'},{hex:'#123456'}]}}));
 assert.deepEqual(paletteFrequency(papers),[{hex:'#223344',count:4},{hex:'#AABBCC',count:3}]);
 assert.deepEqual(new Set(paletteGradient(papers).map(row=>row.hex)),new Set(['#223344','#AABBCC','#123456']));
});

test('nearby shades count distinct papers and retain the exact source colors',()=>{
 const paper=(id,colors)=>({id,palette:{colors:colors.map(hex=>({hex}))}});
 const papers=[paper('a',['#112233','#112234']),paper('b',['#112234']),paper('c',['#112235']),paper('d',['#FFE900'])];
 assert.deepEqual(paletteFrequency(papers),[]);
 const groups=similarPaletteGroups(papers);
 assert.equal(groups.length,1);assert.equal(groups[0].hex,'#112234');assert.equal(groups[0].count,3);
 assert.deepEqual(groups[0].members.map(r=>r.count),[2,1,1]);
 assert.deepEqual(similarPaletteGroups([...papers].reverse()),groups);
});
test('plot exports preserve color order and roles across all formats',()=>{
 const rows=[{hex:'#aabbcc',label:'对照组'},{hex:'#0011ff',label:''}];
 assert.match(formatPlotPalette('python',rows),/colors = \["#AABBCC","#0011FF"\]/u);
 assert.equal(formatPlotPalette('origin',rows),'系列\tR\tG\tB\n对照组\t170\t187\t204\n系列 2\t0\t17\t255');
 assert.match(formatPlotPalette('codex',rows),/对照组：#AABBCC\n2\. 系列 2：#0011FF/u);
 assert.equal(formatPlotPalette('invalid',rows),'');
});

test('method pages cap at fifty and clamp after a filter changes the result count',()=>{
 const items=Array.from({length:113},(_,i)=>i+1);
 assert.deepEqual(paginateItems(items,1,50).items,items.slice(0,50));
 assert.deepEqual(paginateItems(items,2,50).items,items.slice(50,100));
 assert.equal(paginateItems(items,12,50).items.length,13);
});

test('daily reading combines relevance and journal priority equally and retains other papers',()=>{
 const date='2026-12-08';
 const papers=[
  {titleEn:'Study A',doi:'10.1234/a',journal:'Nature',score:8,screeningDates:[date]},
  {titleEn:'Study B',doi:'10.1234/b',journal:'JCTC',score:10,screeningDates:[date]},
  {titleEn:'Study C',doi:'10.1234/c',journal:'Other',score:9,screeningDates:[date]},
 ];
 assert.equal(dailyReadingRecommendation(papers).paper.doi,'10.1234/b');
 const result=reviewForDays(papers,[date],{today:date,threshold:7});
 assert.equal(result.papers.length,3);
 assert.equal(result.recommendation.score,9);
 assert.ok(result.blocks.some(block=>block.label==='当日荐读'));
});

test('library AI expansion sends only the user query, and related entries are selected locally',async()=>{
 const request=new Request('https://test.invalid/api/library-search',{method:'POST',
  body:JSON.stringify({query:'自由能变化趋势图',privateTitle:'private fixture'})});
 const result=await handleLibrarySearch(request,{AI_PROVIDER:'zhipu',ZHIPU_API_KEY:'test-key'},{
  allowed:true,call:async(path,body)=>{
   assert.equal(path,'/chat/completions');
   assert.deepEqual(JSON.parse(body.messages.at(-1).content),{query:'自由能变化趋势图'});
   return {choices:[{finish_reason:'stop',message:{content:'{"terms":["free energy diagram","自由能图"]}'}}]};
  },
 });
 assert.equal(result.status,200);
 const {terms}=await result.json();
 const matches=rankLibraryCandidates([
  {id:'good',title:'Free energy diagram',context:'Electrocatalysis'},
  {id:'other',title:'Diffusion barriers',context:'Kinetic simulation'},
 ],'自由能变化趋势图',terms);
 assert.deepEqual(matches.map(row=>row.id),['good']);
});

test('a v1 backup may have no optional collections or index and may be wrapped in its backup folder',async()=>{
 const zip=createBackupZIP(),workspace=new Blob(['{"papers":[{"id":"old"}]}']);
 const manifest={format:'chemlens-folder-backup',version:1,scope:'a'.repeat(40),files:[
  {path:'workspace.json',kind:'workspace',size:workspace.size,sha256:await backupSHA256(workspace)},
 ]};
 await zip.add('old/manifest.json',new Blob([JSON.stringify(manifest)]));
 await zip.add('old/workspace.json',workspace);
 const files=await readBackupZIP(zip.finish());
 const old=validateBackupManifest(JSON.parse(await (await files.get('manifest.json')()).text()));
 const incoming=validateBackupState(JSON.parse(await (await files.get('workspace.json')()).text()));
 assert.deepEqual(old.papers,[]);
 assert.deepEqual(incoming.notes,[]);
 assert.deepEqual(mergeBackupState({},incoming).papers,[{id:'old'}]);
 assert.equal(legacyBackupRestorable('reading-lists/lists.json'),false);
 assert.equal(legacyBackupRestorable('papers/old.json'),true);
});

test('evidence excerpts include the matching passage and omit unrelated context',()=>{
 const [row]=rankLibraryCandidates([{title:'原位谱学',context:'样品制备。'.repeat(40)+'检测到羟基中间体。'}],'羟基',[]);
 assert.ok(row.excerpt.includes('检测到羟基中间体'));
 assert.ok(row.excerpt.length<row.context.length);
});

test('draft history describes revisions and screening distinguishes incomplete and empty runs',async()=>{
 const {manuscriptChanges}=await import('../wechat-manuscript-ui.js');
 const {screeningOutcome}=await import('../daily-discovery-ui.js');
 const before={fields:{title:'文章',digest:'原摘要'},blocks:[{type:'text',text:'原文'}]};
 const after={fields:{title:'文章',digest:'改后摘要'},blocks:[{type:'text',text:'改后正文'}]};
 assert.deepEqual(manuscriptChanges(before,after),['摘要已改','正文改动 1 处']);
 assert.equal(screeningOutcome({retrieved:0},true),'检索范围内未发现题录');
 assert.equal(screeningOutcome({status:'paused',retrieved:0},false),'筛选未完成，已保留断点');
 assert.match(screeningOutcome({screened:4,retrieved:5,saved:0},true),/没有新增达标/);
});
