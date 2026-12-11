const workspace = new URL(chrome.runtime.getManifest().homepage_url);
const maxPdfBytes = 45 * 1024 * 1024; // Base64 stays below Chromium's 64 MiB message limit.
const pdfTimeoutMs = 240000;
const pdfTooLarge = '单篇 PDF 上限为 45 MiB。';
const maxArticleBytes = 3 * 1024 * 1024;
const pdfMime = 'application/pdf,*/*;q=0.8';
const wileyOrigin = 'https://onlinelibrary.wiley.com';
const acsOrigin = 'https://pubs.acs.org';
const acsNumberedPDF = /^\/([a-z0-9-]+)\/article-pdf\/((?:[a-z0-9._-]+\/){3})\d+\/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.\d[a-z]\d{4,})\.pdf$/i;
const acsNumberedArticle = /^\/[a-z0-9-]+\/article(?:-abstract)?\/(?:[a-z0-9._-]+\/){3}\d+(?:\/|$)/i;
let parserCreation;
const publishers = new Set([
  'www.nature.com', 'nature.com', 'link.springer.com', 'pubs.acs.org',
  'onlinelibrary.wiley.com', 'www.science.org', 'science.org',
  'pubs.rsc.org', 'www.pnas.org', 'pnas.org', 'www.sciencedirect.com',
]);
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function isWorkspace(value) {
  return typeof value === 'string' && URL.canParse(value) && new URL(value).origin === workspace.origin;
}

function publisherUrl(value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && publishers.has(url.hostname);
}

function wileyDoi(value) {
  if (!URL.canParse(value)) return '';
  const url = new URL(value);
  if (url.origin !== wileyOrigin || url.username || url.password) return '';
  try {
    const path = decodeURIComponent(url.pathname).toLowerCase();
    return /^\/doi\/(?:abs\/|full\/|epdf\/|pdfdirect\/|pdf\/)?(10\.\d{4,9}\/[a-z0-9._;():+%-]+(?:\/[a-z0-9._;():+%-]+)*)\/?$/.exec(path)?.[1] || '';
  } catch {
    return '';
  }
}

function wileyPdfUrls(doi) {
  const path = doi.split('/').map(encodeURIComponent).join('/');
  return [wileyOrigin+'/doi/pdfdirect/'+path+'?download=true',wileyOrigin+'/doi/pdf/'+path];
}

function acsDoi(value) {
  if (!URL.canParse(value)) return '';
  const url = new URL(value);
  if (url.origin!==acsOrigin || url.username || url.password) return '';
  try {
    const path=decodeURIComponent(url.pathname).toLowerCase(),numbered=path.match(acsNumberedPDF);
    return numbered?'10.1021/'+numbered[3]:path.match(/\/doi\/(?:abs\/|full\/|pdf\/|epdf\/)?(10\.1021\/[a-z0-9._-]+)(?=\/|$)/i)?.[1]||'';
  }
  catch {return '';}
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const kind = message?.type;
  if (kind !== 'IMPORT_ACTIVE_PDF' && kind !== 'IMPORT_REFERENCE') return;
  const task = kind === 'IMPORT_ACTIVE_PDF' ? importActive() : importReference(message, sender);
  void task.then(() => reply({ok:true}), error => reply({ok:false,error:error.message}));
  return true;
});

// Chrome serializes this function and runs it in the publisher's tab.
function findPdfLink(expectedDoi) {
  const pdfPath = value => /\.pdf(?:[?#]|$)|downloadpdf|\/(?:pdf|pdfdirect)(?:\/|\?|$)/i.test(value);
  const identifier = document.querySelector('meta[name="citation_doi" i]')?.content.trim().toLowerCase()
    .replace(/^https:\/\/(?:dx\.)?doi\.org\//, '');
  if (expectedDoi && identifier && identifier !== expectedDoi) return '';
  if (document.contentType === 'application/pdf' || /\.pdf(?:[?#]|$)/i.test(location.href)) return location.href;
  const meta = document.querySelector('meta[name="citation_pdf_url" i]')?.content;
  if (meta) return new URL(meta, location.href).href;
  const links = [...document.querySelectorAll('a[href]')].map(a => a.href).filter(href=>typeof href==='string'&&URL.canParse(href));
  const sameOrigin = links.filter(href => new URL(href).origin === location.origin && pdfPath(href));
  if (!expectedDoi) return sameOrigin[0] || links.find(href => /\.pdf(?:[?#]|$)/i.test(href)) || '';
  return sameOrigin.find(href => {
    const path = new URL(href).pathname;
    if (/supplement|supporting|suppl/i.test(path)) return false;
    try {return decodeURIComponent(path).toLowerCase().endsWith('/' + expectedDoi);}
    catch {return false;}
  }) || '';
}

// Runs in a publisher's article page using its normal same-origin session.
async function readPublisherPagePDF(doi, links, limit, deadline, origin, numberedPDFPattern) {
  const acs = origin==='https://pubs.acs.org';
  const articlePath = acs ? /\/doi\/(?:abs\/|full\/|pdf\/|epdf\/)?(10\.1021\/[a-z0-9._-]+)(?=\/|$)/ :
    /^\/doi\/(?:(?:abs|full|epdf|pdfdirect|pdf)\/)?(.+?)\/?$/;
  const fromPath=decodeURIComponent(location.pathname).toLowerCase().match(articlePath)?.[1];
  const declared=acs?document.querySelector?.('meta[name="citation_doi" i]')?.content
    .trim().toLowerCase().replace(/^https:\/\/(?:dx\.)?doi\.org\//,''):'';
  if (location.origin !== origin || (declared||fromPath)!==doi) {
    return {error:'出版社页面已切换，请回到所选论文后重试。'};
  }
  const pdfPaths = new Set(['/doi/pdfdirect/'+doi,'/doi/pdf/'+doi]);
  const numberedPDF=acs&&numberedPDFPattern?new RegExp(numberedPDFPattern,'i'):null;
  const candidates = new Set();
  const controls = document.querySelectorAll('a[href], link[rel~="alternate"][type="application/pdf" i]');
  for (const control of controls) {
    const href = control.getAttribute('href');
    if (!href || !URL.canParse(href,location.href)) continue;
    const url = new URL(href,location.href);
    if (url.origin !== origin || url.username || url.password) continue;
    try {
      const path=decodeURIComponent(url.pathname).toLowerCase();
      const acsPDF=acs&&/\/article-pdf\/doi\/10\.1021\/[a-z0-9._-]+\/\d+\/[^/]+\.pdf$/.test(path)&&path.match(articlePath)?.[1]===doi;
      const numberedDoi=numberedPDF?path.match(numberedPDF)?.[3]:'';
      const supporting=/(?:supplement|supporting|suppl|\.s\d+\.pdf$)/i.test(path);
      if (!supporting&&(pdfPaths.has(path)||acsPDF||numberedDoi&&'10.1021/'+numberedDoi===doi)) candidates.add(url.href);
    } catch {}
    if (candidates.size >= 2) break;
  }
  for (const url of links) candidates.add(url);

  for (const url of candidates) {
    const remaining = deadline-Date.now();
    if (remaining<=0) break;
    try {
      const headersTimeout=new AbortController();
      const timer=setTimeout(()=>headersTimeout.abort(),Math.min(25000,remaining));
      let response;
      try {
        response=await fetch(url,{mode:'same-origin',credentials:'same-origin',
          headers:{Accept:'application/pdf,*/*;q=0.8'},
          signal:AbortSignal.any([headersTimeout.signal,AbortSignal.timeout(remaining)])});
      } finally {clearTimeout(timer);}
      if (!response.ok || !response.body ||
          /text\/html|application\/xhtml\+xml/i.test(response.headers.get('content-type')||'')) {
        await response.body?.cancel();
        continue;
      }
      if (Number(response.headers.get('content-length'))>limit) {
        await response.body.cancel();
        return {tooLarge:true};
      }
      const reader=response.body.getReader(), chunks=[];
      let size=0;
      while (true) {
        const {done,value}=await reader.read();
        if (done) break;
        size+=value.length;
        if (size>limit) {await reader.cancel();return {tooLarge:true};}
        chunks.push(value);
      }
      const file=new Blob(chunks,{type:'application/pdf'});
      const prefix=await file.slice(0,1024).text();
      if (!prefix.includes('%PDF-')) continue;
      const base64=await new Promise((resolve,reject)=>{
        const converter=new FileReader();
        converter.onload=()=>resolve(converter.result.split(',',2)[1]);
        converter.onerror=()=>reject(converter.error);
        converter.readAsDataURL(file);
      });
      return {base64};
    } catch {}
  }
  return {};
}

async function readInWileyTab(tabId,doi,deadline) {
  return readInPublisherTab(tabId,doi,wileyPdfUrls(doi),deadline,wileyOrigin);
}

async function readInPublisherTab(tabId,doi,links,deadline,origin) {
  const [frame] = await chrome.scripting.executeScript({target:{tabId},func:readPublisherPagePDF,
    args:[doi,links,maxPdfBytes,deadline,origin,origin===acsOrigin?acsNumberedPDF.source:'']});
  if (frame?.result?.tooLarge) throw Error(pdfTooLarge);
  if (frame?.result?.base64) return frame.result.base64;
  throw Error(frame?.result?.error||'出版社未在当前机构会话中返回可下载的 PDF。');
}

function isAcsPDF(value) {
  if (!acsDoi(value)) return false;
  return /\/article-pdf\/|\/doi\/(?:e?pdf)\/|\.pdf$/i.test(new URL(value).pathname);
}

async function readAcsViewerPDF(viewer,doi,deadline) {
  let directFailure;
  try {return await readPdf(viewer.url,{strict:true,deadline});}
  catch(error) {if(error.message===pdfTooLarge)throw error;directFailure=error;}
  const path=doi.split('/').map(encodeURIComponent).join('/');
  const numbered=new URL(viewer.url).pathname.match(acsNumberedPDF);
  const tabs=await chrome.tabs.query({url:acsOrigin+'/*'});
  let tab=tabs.find(tab=>{
    if(!tab.id||!publisherUrl(tab.url)||new URL(tab.url).origin!==acsOrigin||isAcsPDF(tab.url))return false;
    const articlePath=new URL(tab.url).pathname;
    return acsDoi(tab.url)===doi||numbered&&(articlePath.startsWith('/'+numbered[1]+'/article/'+numbered[2])||
      articlePath.startsWith('/'+numbered[1]+'/article-abstract/'+numbered[2]));
  });
  let temporary;
  try {
    if(!tab){
      temporary=await chrome.tabs.create({url:acsOrigin+'/doi/'+path,active:false});
      const until=Math.min(deadline,Date.now()+20000);
      while(Date.now()<until){
        const page=await chrome.tabs.get(temporary.id);
        if(page.status==='complete'&&page.url&&page.url!=='about:blank'&&!page.pendingUrl){
          if(publisherUrl(page.url)&&new URL(page.url).origin===acsOrigin&&!isAcsPDF(page.url)&&
              (acsDoi(page.url)===doi||acsNumberedArticle.test(new URL(page.url).pathname)))tab=page;
          break;
        }
        await delay(400);
      }
    }
    if(tab) return await readInPublisherTab(tab.id,doi,[viewer.url],deadline,acsOrigin);
  } catch(error) {
    if(error.message===pdfTooLarge)throw error;
  } finally {
    if(temporary?.id){
      const page=await chrome.tabs.get(temporary.id).catch(()=>null);
      if(page&&!page.active)await chrome.tabs.remove(page.id).catch(()=>{});
    }
  }
  const status=directFailure?.httpStatus;
  throw Error((status?`ACS 对扩展的取件请求返回 HTTP ${status}。`:'ACS 未在当前浏览器会话中返回原件。')+
    '若原文已打开，可用 PDF 阅读器右上角下载，再上传到研图。');
}

async function readBody(response, limit, preview=false) {
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    const error=Error(`出版社未返回 PDF（HTTP ${response.status}）。`);
    error.httpStatus=response.status;
    throw error;
  }
  if (!preview && Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel().catch(() => {});
    throw Error(pdfTooLarge);
  }
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    if (size + value.length > limit) {
      await reader.cancel().catch(() => {});
      if (!preview) throw Error(pdfTooLarge);
      chunks.push(value.subarray(0,limit-size));
      size = limit;
      break;
    }
    size += value.length;
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk,offset);
    offset += chunk.length;
  }
  return bytes;
}

function pdfBytes(bytes) {
  return new TextDecoder('latin1').decode(bytes.subarray(0,1024)).includes('%PDF-');
}

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i,i+32768));
  return btoa(binary);
}

async function fetchAuthorized(url, accept, deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw Error('读取原文超时，请重试。');
  const headerTimeout = new AbortController();
  const timer = setTimeout(() => headerTimeout.abort(),Math.min(25000,remaining));
  try {
    return await fetch(url,{credentials:'include',headers:{Accept:accept},
      signal:AbortSignal.any([headerTimeout.signal,AbortSignal.timeout(remaining)])});
  } finally {
    clearTimeout(timer);
  }
}

async function readPdf(url, {strict=false,deadline=Date.now()+pdfTimeoutMs}={}) {
  const response = await fetchAuthorized(url,pdfMime,deadline);
  if (strict && !publisherUrl(response.url)) {
    await response.body?.cancel().catch(() => {});
    throw Error('原文跳转到了暂不支持的下载站点。');
  }
  const bytes = await readBody(response,maxPdfBytes);
  if (!pdfBytes(bytes)) throw Error('出版社返回的是网页或登录页，当前浏览器未获得正文 PDF。');
  return toBase64(bytes);
}

async function readPublisherPDFs(candidates,deadline) {
  for (const url of candidates) {
    try {return await readPdf(url,{strict:true,deadline});}
    catch (error) {if (error.message===pdfTooLarge) throw error;}
  }
  return '';
}

async function deliver(tabId, packet, waitMs = 15000) {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    try {
      const result = await chrome.tabs.sendMessage(tabId,{...packet,type:'DELIVER_PDF'});
      if (!result?.ok) throw Error(result?.error || '研图尚未就绪');
      return;
    } catch (error) {
      if (!/Receiving end|connection|尚未就绪/i.test(error.message)) throw error;
    }
    await delay(650);
  }
  throw Error('请在研图登录，刷新页面后再转存。');
}

async function importActive() {
  const [active] = await chrome.tabs.query({active:true,currentWindow:true});
  if (!active?.id || !/^https:\/\//.test(active.url||'') || isWorkspace(active.url)) {
    throw Error('请先打开已获访问权限的出版社论文或 PDF 页面。');
  }
  const wiley = wileyDoi(active.url);
  const doi = wiley || acsDoi(active.url);
  let base64;
  if (wiley) {
    const deadline=Date.now()+pdfTimeoutMs;
    try {base64=await readInWileyTab(active.id,doi,deadline);}
    catch (error) {
      if(error.message===pdfTooLarge)throw error;
      base64=await readPublisherPDFs(wileyPdfUrls(doi),deadline);
      if(!base64)throw Error('Wiley 未在当前机构会话中返回可下载的 PDF。请试用阅读器右上角的下载按钮。');
    }
  } else if(doi&&isAcsPDF(active.url)){
    base64=await readAcsViewerPDF(active,doi,Date.now()+pdfTimeoutMs);
  } else {
    let pdf = active.url;
    try {
      const [found] = await chrome.scripting.executeScript({target:{tabId:active.id},func:findPdfLink,args:['']});
      if (found?.result) pdf = found.result;
    } catch {}
    if (!/^https:\/\//.test(pdf)) throw Error('请先打开该论文的 PDF，再点击转存。');
    base64 = await readPdf(pdf);
  }
  const openTabs = await chrome.tabs.query({url:workspace.origin+'/*'});
  let tab = openTabs.find(candidate => isWorkspace(candidate.url));
  if (!tab) tab = await chrome.tabs.create({url:new URL('#pending',workspace).href,active:true});
  else await chrome.tabs.update(tab.id,{active:true});
  const filename=doi?doi.replace(/[^a-z0-9._-]/gi,'_')+'.pdf':'institution-paper.pdf';
  await deliver(tab.id,{requestId:crypto.randomUUID(),filename,base64},45000);
}

async function findInArticle(html, url, doi) {
  const path = 'article-parser.html';
  parserCreation ??= (async () => {
    const contexts = await chrome.runtime.getContexts({
      contextTypes:['OFFSCREEN_DOCUMENT'], documentUrls:[chrome.runtime.getURL(path)],
    });
    if (contexts.length) return;
    await chrome.offscreen.createDocument({url:path,reasons:['DOM_PARSER'],
      justification:'Read the full-text PDF link from the selected publisher article.'});
  })().finally(() => {parserCreation = undefined;});
  await parserCreation;
  const result = await chrome.runtime.sendMessage({type:'READ_ARTICLE_PDF_LINKS',html,url,doi});
  return Array.isArray(result?.links) ? result.links.filter(publisherUrl).slice(0,3) : [];
}

async function resolveReference(doi, deadline) {
  const resolver = 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');
  const response = await fetchAuthorized(resolver,'text/html,application/pdf;q=0.9,*/*;q=0.8',deadline);
  if (!publisherUrl(response.url)) {
    await response.body?.cancel().catch(() => {});
    throw Error('原文入口要求机构登录，或出版社暂不支持一键转存。');
  }
  const isArticle = /(?:text\/html|application\/xhtml\+xml)/i.test(response.headers.get('content-type')||'');
  const bytes = await readBody(response,isArticle?maxArticleBytes:maxPdfBytes,isArticle);
  if (!isArticle && pdfBytes(bytes)) return {pdf:toBase64(bytes)};
  const html = new TextDecoder().decode(bytes.subarray(0,maxArticleBytes));
  return {links:await findInArticle(html,response.url,doi),wiley:wileyDoi(response.url)===doi};
}

async function readReference(doi) {
  const deadline = Date.now()+pdfTimeoutMs;
  if(doi.startsWith('10.1021/')){
    const tabs=await chrome.tabs.query({url:acsOrigin+'/*'});
    const viewer=tabs.find(tab=>tab.id&&acsDoi(tab.url)===doi&&isAcsPDF(tab.url));
    if(viewer)return readAcsViewerPDF(viewer,doi,deadline);
  }
  const natureSlug = /^10\.1038\/(s\d{5}-\d{2,4}-\d+-[a-z0-9]+)$/.exec(doi)?.[1];
  const tabs=await chrome.tabs.query({url:wileyOrigin+'/*'});
  const wileyTab=tabs.find(tab=>tab.id&&wileyDoi(tab.url)===doi);
  let wileyError;
  if (wileyTab) {
    try {return await readInWileyTab(wileyTab.id,doi,deadline);}
    catch (error) {
      if (error.message===pdfTooLarge) throw error;
      wileyError=error;
    }
  }
  let wiley=/^10\.1002\//.test(doi);
  const candidates = new Set();
  try {
    const result = await resolveReference(doi, deadline);
    if (result.pdf) return result.pdf;
    wiley ||= result.wiley;
    if(wiley)for(const url of wileyPdfUrls(doi))candidates.add(url);
    for (const url of result.links) candidates.add(url);
  } catch (error) {
    if (error.message===pdfTooLarge || !natureSlug&&!wiley&&!wileyError) throw error;
    if(wiley||wileyError)for(const url of wileyPdfUrls(doi))candidates.add(url);
  }
  if (natureSlug) {
    const article = 'https://www.nature.com/articles/'+natureSlug;
    candidates.add(article+'.pdf');
    candidates.add(article+'_reference.pdf');
  }
  const base64=await readPublisherPDFs(candidates,deadline);
  if(base64)return base64;
  if(wileyError)throw wileyError;
  if(wiley)throw Error('请在同一浏览器打开已获机构授权的 Wiley 论文页，再重试转存。');
  throw Error('当前浏览器未取得正文 PDF。请确认机构访问权限，并在扩展管理页确认转存工具已更新。');
}

async function importReference(message,sender) {
  if (!sender.tab?.id || sender.frameId !== 0 || !isWorkspace(sender.url)) throw Error('请从研图文献卡片发起转存。');
  const doi = typeof message.doi === 'string' ? message.doi.toLowerCase() : '';
  if (doi.length > 240 || !/^10\.\d{4,9}\/[a-z0-9._;():/+%-]+$/.test(doi) ||
      !/^[a-f0-9-]{36}$/i.test(message.requestId || '')) throw Error('文献 DOI 无效。');

  const base64 = await readReference(doi);
  await deliver(sender.tab.id,{
    requestId:message.requestId,filename:doi.replace(/[^a-z0-9._-]/gi,'_')+'.pdf',
    doi,base64,
  });
}
