function articleLinks({html,url,doi}) {
  const document = new DOMParser().parseFromString(html,'text/html');
  const declared = document.querySelector('meta[name="citation_doi" i]')?.content.trim().toLowerCase()
    .replace(/^https:\/\/(?:dx\.)?doi\.org\//,'');
  if (declared && declared !== doi) return [];

  const article = new URL(url), links = new Set();
  const articlePath = article.pathname.replace(/\/$/,'');
  const natureArticle = /^(?:www\.)?nature\.com$/.test(article.hostname) &&
    /^10\.1038\/s\d{5}-\d{2,4}-\d+-[a-z0-9]+$/.test(doi) &&
    articlePath === '/articles/'+doi.split('/')[1];
  const add = href => {
    if (href && URL.canParse(href,article)) links.add(new URL(href,article).href);
  };
  add(document.querySelector('meta[name="citation_pdf_url" i]')?.content);
  add(document.querySelector('link[rel~="alternate"][type="application/pdf" i]')?.getAttribute('href'));

  for (const anchor of document.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href');
    if (!URL.canParse(href,article)) continue;
    const pdf = new URL(href,article);
    if (pdf.origin !== article.origin || !/\.pdf$|\/(?:pdf|pdfdirect|epdf|downloadpdf)(?:\/|$)/i.test(pdf.pathname) ||
        /supplement|supporting|suppl|\.s\d+\.pdf$/i.test(pdf.pathname)) continue;
    let path;
    try {path=decodeURIComponent(pdf.pathname).toLowerCase();}
    catch {continue;}
    const acsPDF=article.origin==='https://pubs.acs.org'&&path.match(/\/article-pdf\/doi\/(10\.1021\/[a-z0-9._-]+)\/\d+\/[^/]+\.pdf$/)?.[1]===doi;
    const numbered=article.origin==='https://pubs.acs.org'&&
      path.match(/^\/[a-z0-9-]+\/article-pdf\/(?:[a-z0-9._-]+\/){3}\d+\/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.\d[a-z]\d{4,})\.pdf$/)?.[1];
    if (path.endsWith('/'+doi) || path.endsWith('/'+doi+'.pdf') || pdf.pathname===articlePath+'.pdf' ||
        acsPDF || numbered&&'10.1021/'+numbered===doi || (natureArticle && pdf.pathname===articlePath+'_reference.pdf')) add(href);
  }
  return [...links];
}

chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(message?.type!=='READ_ARTICLE_PDF_LINKS'||sender.id!==chrome.runtime.id||sender.tab)return;
  reply({links:articleLinks(message)});
});
