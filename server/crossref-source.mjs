// Retry only metadata reads; paid model submissions use their own receipts.
const headers={Accept:'application/json','User-Agent':'ChemLens/1.1 (https://chemlens.example.test)'};

export async function crossrefWork(doi,{fetcher=fetch}={}){
 const url=new URL('https://api.crossref.org/works/'+encodeURIComponent(doi));
 const response=await fetcher(url,{headers,signal:AbortSignal.timeout(14000)});
 if(response.status===404)return null;
 if(!response.ok)throw Error('Crossref 暂时无法读取这条题录。');
 const raw=await response.text();
 if(raw.length>6000000)throw Error('Crossref 返回的题录过大。');
 const item=JSON.parse(raw).message;
 if(typeof item?.DOI!=='string'||item.DOI.toLowerCase()!==doi.toLowerCase())return null;
 return item;
}

export async function crossrefPage(target,{fetcher=fetch,requireTotal=false,wait=ms=>new Promise(r=>setTimeout(r,ms)),attempts=3}={}){
 let failure;
 for(let attempt=0;attempt<attempts;attempt++){
  try{
   const r=await fetcher(target,{headers,signal:AbortSignal.timeout(12000)});
   if(!r.ok){const e=Error('Crossref HTTP '+r.status);e.retryable=[408,429,500,502,503,504].includes(r.status);throw e;}
   const raw=await r.text();if(raw.length>6000000)throw Error('Metadata response too large');
   const data=JSON.parse(raw).message;
   if(!Array.isArray(data?.items)||requireTotal&&!Number.isFinite(data['total-results']))throw Error('Invalid metadata response');
   return data;
  }catch(e){failure=e;if(e.retryable===false)break;if(attempt<attempts-1)await wait(500*(attempt+1));}
 }
 const error=Error('Crossref 题录服务暂未响应，已自动重试。已保存结果；点击“继续未完成任务”即可从断点重试。');error.cause=failure;throw error;
}
