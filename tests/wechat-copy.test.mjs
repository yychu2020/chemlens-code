import test from 'node:test';
import assert from 'node:assert/strict';
import {handleApi} from '../server/api.mjs';
import {wechatDefaults} from '../wechat-export-ui.js';

const origin = 'https://chemlens.test';
const input = {title: '自动搜索表面反应过渡态', journal: 'npj Computational Materials',
  manuscript: '结构映射与自动路径筛选用于验证表面反应过渡态。', dailyReview: false};
const env = {AI_PROVIDER: 'zhipu', ZHIPU_MODEL: 'glm-4.6v', ZHIPU_API_KEY: 'test-key',
  CHEMLENS_AI_OWNER_ONLY: '1', CHEMLENS_OWNER_EMAIL: 'owner@example.com'};

function request({data=input, email=env.CHEMLENS_OWNER_EMAIL, from=origin}={}) {
  return new Request(origin + '/api/wechat/copy', {
    method: 'POST', headers: {'Content-Type': 'application/json', Origin: from,
      ...(email ? {'oai-authenticated-user-id': email, 'oai-authenticated-user-email': email} : {})},
    body: JSON.stringify(data),
  });
}

test('draft copy uses one Zhīpǔ request and applies the journal prefix and limits on the server', async t => {
  const digest = '结构映射用于筛选表面反应路径，候选过渡态再逐一验证。';
  const upstream = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
    const data = JSON.parse(options.body);
    assert.equal(data.model, 'glm-4.6v');
    assert.equal(JSON.parse(data.messages[1].content).manuscript, input.manuscript);
    assert.match(data.messages[0].content, /单位、比较对象及必要条件/u);
    return Response.json({choices: [{finish_reason:'stop', message:{content: JSON.stringify({options:[
      {title:'过渡态搜索如何自动化？', digest:'用路径筛选检查候选结构。'.repeat(15)+'并通过原位'},
      {title:'错写的期刊 | 过渡态搜索如何自动化？', digest},
    ]})}}]});
  });
  const response = await handleApi(request(), env);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.match(data.title, /^npj Comput\. Mater\. \| 过渡态搜索/u);
  assert.ok(data.title.length <= 64 && data.digest.length <= 120);
  assert.equal(data.digest,digest);
  assert.equal(upstream.mock.callCount(), 1);
  const review = await handleApi(request({data:{...input, dailyReview:true}}), env);
  assert.equal((await review.json()).title, '过渡态搜索如何自动化？');
});

test('Angew. draft uses a concise journal prefix and keeps the durability comparison complete',async t=>{
  const evidence='MEA循环9万次后，有序与无序PtCo的电压损失分别为28和65 mV。';
  const expected='有序PtCo抑制Co溶解。MEA循环9万次后，有序与无序PtCo的电压损失分别为28和65 mV。';
  const p={title:'有序PtCo的电化学稳定性',journal:'Angewandte Chemie International Edition'};
  const mock=t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const payload=JSON.parse(options.body);
    const data=JSON.parse(payload.messages[1].content);
    assert.equal(data.evidence,evidence);
    assert.equal(data.previousDraft,'有序PtCo催化');
    assert.match(payload.messages[0].content,/最多 49 个字符/u);
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({options:[
      {title:'有序PtCo为何更耐久？',digest:expected},
      {title:'有序PtCo更耐久',digest:evidence},
    ]})}}]});
  });
  const response=await handleApi(request({data:{...input,...p,evidence,previousDraft:'有序PtCo催化'}}),env);
  assert.equal(response.status,200);
  const copy=await response.json();
  assert.equal(copy.title,'Angew. Chem. | 有序PtCo为何更耐久？');
  assert.equal(copy.digest,expected);
  assert.deepEqual(copy.candidates,[
    {title:copy.title,digest:expected,angle:'研究发现'},
    {title:'Angew. Chem. | 有序PtCo更耐久',digest:evidence,angle:'研究问题'},
  ]);
  assert.equal(mock.mock.callCount(),1);
  const draft=wechatDefaults({...p,insight:{highlight:evidence+'再通过原位表征比较'.repeat(20)}});
  assert.equal(draft.digest,evidence);
  assert.match(draft.title,/^Angew\. Chem\. \| /u);
});

test('a model title that exceeds the allowed length is never sliced into a draft',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({choices:[{finish_reason:'stop',message:{
    content:JSON.stringify({options:[{title:'表面反应过渡态的自动筛选方法'.repeat(5),digest:'自动路径筛选用于验证候选结构。'}]})},
  }]}));
  const response=await handleApi(request(),env);
  assert.equal(response.status,502);
  assert.equal((await response.json()).error.code,'WECHAT_COPY_INVALID');
  assert.equal(mock.mock.callCount(),1);
});

test('draft copy rejects unauthorized or invalid requests and lets invalid model output fail without a retry', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({choices: [{message:{content:'{}'}}]}));
  assert.equal((await handleApi(request({email:''}), env)).status, 401);
  assert.equal((await handleApi(request({email:'member@example.com'}), env)).status, 403);
  assert.equal((await handleApi(request({from:'https://other.example'}), env)).status, 403);
  assert.equal((await handleApi(request({data:{...input, manuscript:''}}), env)).status, 400);
  assert.equal((await handleApi(request(), {...env, ZHIPU_API_KEY:''})).status, 503);
  assert.equal(upstream.mock.callCount(), 0);
  const response = await handleApi(request(), env);
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error.code, 'WECHAT_COPY_INVALID');
  assert.equal(upstream.mock.callCount(), 1);
});
