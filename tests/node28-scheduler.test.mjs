import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createDailyScheduler} from '../deploy/node28/daily-scheduler.mjs';
import {dailyWindow} from '../server/daily-discovery.mjs';

test('Node 28 starts due screening and drains the OA queue without a web session', async () => {
  const scope = 'owner';
  const root = 'private/owner/daily-discovery/';
  const records = new Map([[root+'settings.json',{enabled:true,profile:'Saved research profile'}]]);
  const bucket = {
    get: async key => records.has(key) ? {json:async () => records.get(key)} : null,
    put: async (key, value) => records.set(key,JSON.parse(value)),
  };
  let now = Date.parse('2026-12-07T08:59:59+08:00');
  let queue = {pending:0,imported:0};
  const calls = [];
  const scheduler = createDailyScheduler({
    bucket, getOwner:() => ({scope,available:true}), now:() => now, wait:async () => {},
    async invoke(owner, path, method, body) {
      assert.equal(owner,scope);
      calls.push([path,method]);
      if (path === '/api/discovery/daily/step') {
        assert.deepEqual(body,{mode:'auto'});
        assert.equal(records.get(root+'settings.json').profile,'Saved research profile');
        records.set(root+'auto.json',{id:'job',date:'2026-12-07',status:'completed',journalIndex:21,screened:3,saved:1});
        queue = {pending:1,imported:0};
      }
      if (path === '/api/oa-pipeline/step') queue = {pending:0,imported:1};
      return Response.json(queue);
    },
  });
  await scheduler.tick();
  assert.deepEqual(calls,[['/api/oa-pipeline','GET']]);
  assert.equal(await scheduler.status(scope),undefined);
  now += 1000;
  await scheduler.tick();
  assert.deepEqual(calls.slice(1),[
    ['/api/discovery/daily/step','POST'],
    ['/api/oa-pipeline','GET'],
    ['/api/oa-pipeline/step','POST'],
  ]);
  const receipt = await scheduler.status(scope);
  assert.equal(receipt.source,'node28-server');
  assert.equal(receipt.scheduledAt,'2026-12-07T01:00:00.000Z');
  assert.equal(receipt.phase,'completed');
  assert.equal(receipt.saved,1);
  assert.equal(receipt.journalsDone,21);
  assert.deepEqual(receipt.oa,{pending:0,imported:1,needsAttention:0});
  await scheduler.tick();
  assert.deepEqual(calls.slice(4),[['/api/oa-pipeline','GET']]);
  assert.deepEqual(await scheduler.status(scope),receipt);
  scheduler.close();
});

test('catch-up screening uses the same 24-hour window as the scheduled run', () => {
  assert.deepEqual(dailyWindow('auto',Date.parse('2026-12-07T16:20:00+08:00')),{
    date:'2026-12-07',from:'2026-12-06T01:00:00',until:'2026-12-07T01:00:00',
  });
});
