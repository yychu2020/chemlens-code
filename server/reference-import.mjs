import {normalizeDOI} from '../paper-identity.js';
import {getDocumentProxy} from 'unpdf';
import {DEFAULT_PDF_UPLOAD_BYTES,PDF_TRANSFER_TIMEOUT_MS,pdfUploadLimit,pdfUploadLabel} from '../pdf-upload-limits.js';
const reply=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
export function publicPDFURL(value){
 const u=new URL(value);const host=u.hostname.toLowerCase();
 if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443'||u.href.length>4000||!host.includes('.')||/^[\d.]+$/.test(host)||host.includes(':')||/(?:^|\.)(?:localhost|local|internal|test|invalid|onion)$/.test(host)||host.endsWith('.arpa')||host==='metadata.google.internal')throw Error('请使用公开的 HTTPS 出版社或机构 PDF 地址。');
 return u;
}
async function json(fetcher,url){const r=await fetcher(url,{headers:{Accept:'application/json'},redirect:'manual',signal:AbortSignal.timeout(15000)});if(r.status>=300&&r.status<400)throw Error('开放获取索引发生异常跳转，请稍后重试。');if(!r.ok)throw Error('开放获取索引暂不可用，请稍后重试。');return r.json();}
function naturePublisherPDFs(doi){
 const slug=/^10\.1038\/(s\d{5}-\d{2,4}-\d+-[a-z0-9]+)$/.exec(doi)?.[1];
 if(!slug)return [];
 const article='https://www.nature.com/articles/'+slug;
 return [article+'_reference.pdf',article+'.pdf'];
}
export async function referenceAccess(doi,env,{fetcher=fetch}={}){
 doi=normalizeDOI(doi);if(!doi)throw Error('文献 DOI 无效。');
 const target=new URL('https://api.openalex.org/works/https://doi.org/'+doi);if(env.OPENALEX_API_KEY)target.searchParams.set('api_key',env.OPENALEX_API_KEY);
 const d=await json(fetcher,target),locations=[d.best_oa_location,...(d.locations||[])].filter(x=>x&&(x.is_oa||x===d.best_oa_location&&d.open_access?.is_oa)),candidates=[];
 for(const loc of locations){if(!loc.pdf_url)continue;try{const u=publicPDFURL(loc.pdf_url).href;if(!candidates.includes(u))candidates.push(u);}catch{}}
 const isOA=d.open_access?.is_oa===true;
 const publisherPDFs=isOA?naturePublisherPDFs(doi):[];
 const oaURL=d.open_access?.oa_url||'';
 if(isOA&&/^https:\/\/www\.nature\.com\/articles\/[a-z0-9-]+$/i.test(oaURL)&&!publisherPDFs.length)candidates.push(oaURL+'.pdf');
 return {doi,publicationDate:/^\d{4}-\d{2}-\d{2}$/.test(d.publication_date||'')?d.publication_date:'',isOA,status:d.open_access?.oa_status||'unknown',pdfURLs:[...new Set(candidates)].slice(0,6),canImport:isOA&&(candidates.length>0||publisherPDFs.length>0),source:'OpenAlex',landingURL:'https://doi.org/'+doi};
}
export async function fetchReferencePDF(url,{fetcher=fetch,limit=DEFAULT_PDF_UPLOAD_BYTES,deadline=Date.now()+PDF_TRANSFER_TIMEOUT_MS}={}){
 let current=publicPDFURL(url);
 const sizeError=()=>Object.assign(Error('单篇 PDF 上限为 '+pdfUploadLabel(limit)+'。'),{status:413});
 const approved=u=>{const domains=['nature.com','springer.com','springernature.com','acs.org','rsc.org','wiley.com','wiley-vch.de','science.org','sciencemag.org','pnas.org','sciencedirect.com','elsevier.com','cell.com','ncbi.nlm.nih.gov','europepmc.org','arxiv.org','biorxiv.org','medrxiv.org','chemrxiv.org','zenodo.org','figshare.com','osf.io','mdpi.com','frontiersin.org','plos.org','iop.org','aip.org','aps.org','tandfonline.com','royalsocietypublishing.org','oup.com','cambridge.org'];if(!domains.some(d=>u.hostname===d||u.hostname.endsWith('.'+d))&&!/\.(?:edu|edu\.cn|ac\.uk|ac\.jp|ac\.cn|cnrs\.fr|mpg\.de|ethz\.ch)$/.test(u.hostname))throw Error('该机构地址需通过浏览器转存工具获取。');};
 for(let hops=0;hops<6;hops++){
  const remaining=deadline-Date.now();if(remaining<=0)throw Error('读取 PDF 超时。');
  approved(current);
  const headerTimeout=new AbortController(), headerTimer=setTimeout(()=>headerTimeout.abort(),Math.min(25000,remaining));
  let r;
  try{r=await fetcher(current,{headers:{Accept:'application/pdf'},redirect:'manual',
   signal:AbortSignal.any([headerTimeout.signal,AbortSignal.timeout(remaining)])});}
  finally{clearTimeout(headerTimer);}
  if([301,302,303,307,308].includes(r.status)){await r.body?.cancel();if(!r.headers.get('Location'))throw Error('PDF 地址跳转无效。');current=publicPDFURL(new URL(r.headers.get('Location'),current).href);continue;}
  if(!r.ok){await r.body?.cancel();throw Error('出版社未允许服务器读取 PDF，请改用浏览器转存工具。');}
  if(Number(r.headers.get('Content-Length'))>limit){await r.body?.cancel();throw sizeError();}
  const reader=r.body?.getReader();if(!reader)throw Error('未收到 PDF 内容。');const chunks=[];let length=0;
  while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>limit){await reader.cancel();throw sizeError();}chunks.push(value);}
  const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  if(!new TextDecoder('latin1').decode(bytes.slice(0,1024)).includes('%PDF-'))throw Error('返回的是登录页或网页，请在有权限的浏览器中使用转存工具。');return bytes;
 }
 throw Error('PDF 地址跳转过多。');
}
export async function handleReferenceImport(request,env,{fetcher=fetch,importPDF}={}){
 try{
  const url=new URL(request.url);
  if(url.pathname==='/api/reference-access'&&request.method==='GET')return reply(await referenceAccess(url.searchParams.get('doi'),env,{fetcher}));
  if(url.pathname!=='/api/reference-import'||request.method!=='POST')return reply({error:{message:'不支持此原文获取操作。'}},405);
  const raw=await request.text();if(raw.length>12000)throw Error('转存请求过长。');const input=JSON.parse(raw),doi=normalizeDOI(input.doi);
  if(!doi||!/^\w{8}-\w{4}-\w{4}-\w{4}-\w{12}$/.test(input.requestId||''))throw Error('转存标识或 DOI 无效。');
  let access;
  try{access=await referenceAccess(doi,env,{fetcher});}
  catch(e){return reply({needsBrowser:true,error:{message:e.message||'开放获取索引暂不可用。'}},502);}
  if(!access.canImport)return reply({needsBrowser:true,error:{message:'未找到可直接获取的 OA PDF，请使用浏览器转存。'}},409);
  const publisherPDFs=naturePublisherPDFs(doi),candidates=new Set([
   ...access.pdfURLs.filter(url=>!publisherPDFs.includes(url)),...publisherPDFs,
  ]);
  const limit=pdfUploadLimit(env),deadline=Date.now()+PDF_TRANSFER_TIMEOUT_MS;
  let bytes,lastError,tooLarge;
  for(const candidate of candidates){
   try{bytes=await fetchReferencePDF(candidate,{fetcher,limit,deadline});break;}
   catch(e){lastError=e;if(e.status===413)tooLarge=e;}
  }
  if(!bytes&&tooLarge)return reply({error:{code:'FILE_TOO_LARGE',message:tooLarge.message}},413);
  if(!bytes)return reply({needsBrowser:true,error:{message:lastError?.message||'未能获取 PDF。'}},409);
  let doc,pages;try{doc=await getDocumentProxy(new Uint8Array(bytes),{verbosity:0,isEvalSupported:false,maxImageSize:16000000});pages=doc.numPages;}finally{await doc?.loadingTask.destroy();}
  if(!Number.isInteger(pages)||pages<1||pages>100)throw Error('仅支持100页以内PDF。');
  return await importPDF({bytes,pages,doi,title:String(input.title||'').slice(0,500),requestId:input.requestId,analyze:input.analyze===true});
 }catch(e){return reply({error:{code:e.code||'REFERENCE_IMPORT_FAILED',message:e.message||'PDF转存未完成。',...(e.details?{details:e.details}:{})}},e.status||400);}
}
