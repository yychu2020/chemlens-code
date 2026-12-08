import {ownerUsageEvents} from '../server/owner-usage-events.mjs';
// Explicit publication applies only to the curated article manifest.
// User-owned uploads, notes and provider receipts keep their separate private scope.
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {paperStudyType} from '../study-types.js';

const papers = new Map();
const byDirectory = new Map([...papers.values()].map(policy => [policy.directory, policy]));
const dictionaries = new Map();
const privatePdfFields = new Set(['pdfUrl', 'localPdfUrl', 'officialPdfUrl', 'officialOpenAccessPdfUrl','supplementPdfUrl']);

export function getLibraryBuildProfile(config) {
  if (!['hybrid', 'r2'].includes(config.assetStorage)) throw new Error('Unsupported asset storage profile');
  const libraryAccess = config.libraryAccess ?? 'public';
  if (!['owner', 'public'].includes(libraryAccess)) throw new Error('Unsupported library access profile');
  if(config.assetAdminUpload!==undefined&&typeof config.assetAdminUpload!=='boolean')throw new Error('assetAdminUpload must be a boolean');
  if (config.assetStaging !== undefined && typeof config.assetStaging !== 'boolean') throw new Error('assetStaging must be a boolean');
  const ownerOnly = libraryAccess === 'owner', assetStaging = config.assetStaging === true;
  if (assetStaging && !ownerOnly) throw new Error('Asset staging requires an owner-only library build and a confirmed owner-private Site audience');
  if(config.publicOriginals!==undefined&&typeof config.publicOriginals!=='boolean')throw new Error('publicOriginals must be a boolean');
  if(config.publicOriginals&&ownerOnly)throw new Error('publicOriginals requires a public library profile');
  return {libraryAccess, ownerOnly, assetStaging};
}

export function isPublishedPaperAsset(path, {ownerOnly = false,publicOriginals=false} = {}) {
  const match = /^\/assets\/papers\/([^/]+)\/([^/]+)$/.exec(path);
  if (!match) return false;
  const policy = byDirectory.get(match[1]);
  if (!policy) return false;
  return ((ownerOnly || publicOriginals || policy.originalPdf) && match[2] === 'paper.pdf')
    || ((ownerOnly || publicOriginals) && policy.supplementPdf && match[2] === 'supplement.pdf')
    || ((ownerOnly || publicOriginals || policy.figureImages) && /^figure-\d+\.webp$/.test(match[2]));
}

export function useInlinePaperAsset(path, {ownerOnly = false, assetStaging,publicOriginals=false} = {}) {
  // All configured owner builds use verified R2 copies. Preserve the legacy
  // unconfigured profile and public build delivery for compatibility.
  // Newly curated originals may use the verified inline delivery while the
  // existing object-store copies keep their immutable hashes.
  if(publicOriginals)return byDirectory.get(path.split('/')[3])?.publicInline===true;
  return byDirectory.get(path.split('/')[3])?.delivery === 'inline' && (!ownerOnly || assetStaging === undefined);
}

export async function projectLibraryModule(filename, fullPath, {ownerOnly = false,publicOriginals=false} = {}) {
  const rules = papers.get(filename);
  const fullOriginals=ownerOnly||publicOriginals;
  const policy = rules && fullOriginals ? {...rules, originalPdf: true, figureImages: true, captions: true} : rules;
  const captionPrefix = dictionaries.get(filename);
  if (!policy && !captionPrefix) return null;
  const source = await import(pathToFileURL(fullPath).href);
  const serial = [];
  for (const [name, value] of Object.entries(source)) {
    let item = value;
    if (captionPrefix) {
      if (!fullOriginals) item = Object.fromEntries(Object.entries(value).filter(([id]) => id.startsWith(captionPrefix)));
    } else if (name.endsWith('Paper')) {
      item = {...value, releaseAccess: {originalPdf: policy.originalPdf, figureImages: policy.figureImages}};
      delete item.pageTexts;
      delete item.abstractZh;
      if(!ownerOnly)for(const key of ['usage','preflight','usageRecordId','usageObservedAt','aiProvider','model','analysisAttempts'])delete item[key];
      if (!policy.originalPdf) {
        delete item.filename;
      }
    } else if(name.endsWith('Notes')&&!ownerOnly){item=[];
    } else if (name.endsWith('Figures')) {
      item = value.map(figure => {
        const copy = {...figure};
        if (!policy.figureImages) {
          delete copy.image;
          delete copy.crop;
          delete copy.bbox;
        }
        if (!policy.captions) {
          delete copy.caption;
          delete copy.captionZh;
          delete copy.captionZhSource;
        }
        return copy;
      });
    }
    const omitPrivatePdf = policy && !policy.originalPdf;
    const publishedJson = JSON.stringify(item, (key, entry) => omitPrivatePdf && privatePdfFields.has(key) ? undefined : entry);
    serial.push(`export const ${name} = ${publishedJson};`);
  }
  return Buffer.from(serial.join('\n') + '\n');
}

export async function ownerLibraryRecords(root){
 const result={papers:[],notes:[],events:structuredClone(ownerUsageEvents),publicFigures:{}};
 for(const filename of papers.keys()){
  const source=await import(pathToFileURL(join(root,filename)).href);
  for(const [name,value] of Object.entries(source)){
   if(name.endsWith('Paper')){const item={id:value.id};for(const key of ['usage','preflight','usageRecordId','usageObservedAt','aiProvider','model','analysisAttempts'])if(value[key]!==undefined)item[key]=value[key];result.papers.push(item);}
   else if(name.endsWith('Figures'))for(const f of value)result.publicFigures[f.id]=f.paperId;
   else if(name.endsWith('Notes'))result.notes.push(...structuredClone(value));
  }
 }
 return result;
}

export async function reviewedLibraryAnalyses(root){const result={};for(const filename of papers.keys()){const source=await import(pathToFileURL(join(root,filename)).href),entries=Object.entries(source),p=entries.find(([name])=>name.endsWith('Paper'))?.[1];if(!p?.sourceSha256||!p.summary||!p.insight)continue;const fs=entries.find(([name])=>name.endsWith('Figures'))?.[1]||[],ms=entries.find(([name])=>name.endsWith('Methods'))?.[1]||[];result[p.sourceSha256]={paperId:p.id,provider:p.aiProvider,model:p.model,analysis:{studyType:paperStudyType(p),metadata:{titleZh:p.chineseTitle||p.title,shortTitle:p.shortTitle||p.short||p.title,englishTitle:p.englishTitle,authors:p.authors,journal:p.journal,year:p.year,volume:p.volume||'',issue:p.issue||'',pages:p.sourcePages||'',doi:p.doi,url:p.url},researchFields:p.researchFields,insight:p.insight,summary:p.summary,figures:fs.map(f=>({...f,bbox:f.crop||null,geometryVerified:'source'})),computationalSteps:ms.map(m=>({title:m.title,software:m.software,categories:m.categories,parameters:m.parameters,evidencePage:m.page,evidenceText:m.evidence||'',description:m.title})),ideas:[],warnings:['已按相同PDF指纹关联经过核对的文献解读；本次关联未重复调用AI，原上传与历史记录保留。']}};}return result;}

export async function libraryIdentities(root){const result=[];for(const file of papers.keys()){const source=await import(pathToFileURL(join(root,file)).href);const p=Object.entries(source).find(([k])=>k.endsWith('Paper'))?.[1];if(p&&(p.summary||p.example||p.reviewedAnalysis))result.push({id:p.id,title:p.title,sourceSha256:p.sourceSha256,doi:p.doi,englishTitle:p.englishTitle,year:p.year,documentIdentity:p.documentIdentity});}return result;}
