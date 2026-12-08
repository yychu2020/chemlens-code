import {setTimeout as sleep} from 'node:timers/promises';

const formatter = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai'});
const minute = 60_000;
const iso = time => new Date(time).toISOString();
const dailyPath = scope => `private/${scope}/daily-discovery/`;
const receiptKey = scope => dailyPath(scope) + 'background-run.json';
const read = async (bucket, key) => (await bucket.get(key))?.json();
const queueCounts = value => ({pending:value?.pending || 0, imported:value?.imported || 0, needsAttention:value?.needsAttention || 0});

export function beijingSchedule(time) {
  const date = formatter.format(time);
  return {date, startsAt:Date.parse(date + 'T09:00:00+08:00')};
}

export function createDailyScheduler({bucket, getOwner, invoke, now=Date.now, wait=sleep, stepLimit=64, onError=console.error}) {
  let active=false, closed=false, timer;
  const status = scope => read(bucket,receiptKey(scope));

  async function tick() {
    if (closed || active) return;
    active=true;
    try {
      const {scope, available} = getOwner();
      if (!available || (await read(bucket,dailyPath(scope)+'settings.json'))?.enabled !== true) return;
      const {date,startsAt} = beijingSchedule(now());
      const saved = await status(scope);
      let job = await read(bucket,dailyPath(scope)+'auto.json');
      const due = now() >= startsAt;
      const retryable = error => String(error || '').startsWith('Crossref 题录服务暂未响应');
      const retries = saved?.date===date ? saved.retries || 0 : 0;
      const recover = job?.status==='paused' && retryable(job.error) && retries<2;
      const runScreening = due && (job?.date!==date || !['completed','paused'].includes(job.status) ||
        (recover && (Date.parse(saved?.updatedAt ?? '') || 0) + minute <= now()));
      const request = async (path, method='GET', body) => {
        const response = await invoke(scope,path,method,body);
        const data = await response.json();
        return {ok:response.ok,data};
      };
      let queue = queueCounts(saved?.oa);
      let receipt;
      const publish = async (phase, detail='') => {
        receipt = {...receipt,phase,detail,updatedAt:iso(now()),oa:queue,
          ...(job ? {jobId:job.id,screened:job.screened || 0,saved:job.saved || 0,journalsDone:job.journalIndex || 0} : {})};
        await bucket.put(receiptKey(scope),JSON.stringify(receipt));
      };
      const begin = () => ({source:'node28-server',date,scheduledAt:iso(startsAt),
        startedAt:saved?.date===date && saved.startedAt ? saved.startedAt : iso(now()),
        retries:retries+(runScreening&&job?.date===date&&recover?1:0)});

      if (runScreening) {
        receipt=begin();
        await publish('screening');
        for (let step=0;step<stepLimit&&!closed;step++) {
          const {ok,data}=await request('/api/discovery/daily/step','POST',{mode:'auto'});
          if (data.busy || data.disabled) break;
          job=await read(bucket,dailyPath(scope)+'auto.json');
          if (data.pipeline) queue=queueCounts(data.pipeline);
          if (!ok || job?.status==='paused') {await publish('paused',job?.error || data.error?.message || '筛选暂未完成。');break;}
          await publish('screening');
          if (job?.status==='completed') break;
          if (step+1<stepLimit) await wait(1000,undefined,{ref:false});
        }
      }

      if (closed) return;
      const {ok,data}=await request('/api/oa-pipeline');
      if (!ok) return;
      queue=queueCounts(data);
      if (!receipt && !queue.pending) return;
      receipt ??= begin();
      for (let step=0;queue.pending&&step<stepLimit&&!closed;step++) {
        await publish('oa');
        const result=await request('/api/oa-pipeline/step','POST',{});
        if (!result.ok || result.data.busy) break;
        queue=queueCounts(result.data);
        if (queue.pending) await wait(Math.min(15000,Math.max(1000,result.data.retryAfterMs || 5000)),undefined,{ref:false});
      }
      if (closed) return;
      if (job?.status==='paused') await publish('paused',job.error);
      else if (queue.pending) await publish('oa');
      else if (job?.date===date && job.status==='completed') await publish('completed');
      else await publish('waiting');
    } finally {active=false;}
  }

  function start() {
    if (timer || closed) return;
    const run = () => {
      if (closed) return;
      timer=setTimeout(run,minute-now()%minute);
      timer.unref();
      void tick().catch(onError);
    };
    run();
  }

  function close() {closed=true;clearTimeout(timer);}
  return {status,tick,start,close};
}
