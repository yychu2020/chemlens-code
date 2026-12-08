import {figureDescription} from './gallery-tools.js';
import {linkReviewedUploads,restoreCuratedRecords} from './library-workflow.js';
import {curatedPalettes} from './paper-palettes.js';
import {getFigureTags,normalizeTags} from './figure-tags.js';
export const categories = ['全部图表','自由能与路径','电子结构','结构模型','电荷分析','分子动力学','反应机理','结构与表征','催化性能','原位表征','稳定性与放大','表征与谱学','其他图表'];
export const seed={version:5,showDemo:false,removedPaperIds:[],papers:[],figures:[],notes:[],methods:[]};
export const workflow = [
  {title:'建立模型',caption:'从晶面、超胞和吸附构型开始',details:'记录表面晶面、超胞、真空层、覆盖度、固定原子、初始磁矩和结构文件。'},
  {title:'收敛测试',caption:'确认数值设置的可靠性',details:'记录截断能与 k 点收敛依据。缺少原文证据的参数应写“待核实”。'},
  {title:'结构优化',caption:'保存方法与几何收敛条件',details:'记录软件版本、泛函、赝势、自旋、色散、U 值、能量和力收敛阈值。'},
  {title:'性质与路径',caption:'围绕研究问题组织计算',details:'按需记录PDOS、电荷分析、NEB、振动频率和AIMD设置，并关联具体图表。'},
  {title:'后处理与复核',caption:'将结果转换成可追溯的证据',details:'记录零点能、熵和溶剂修正的定义、温压与电位条件，保留原文或SI页码。'}
];

export function migrateState(saved) {
  if (!saved) return structuredClone(seed);
  const result = structuredClone(saved);
  result.figureVisibility=saved.figureVisibility&&typeof saved.figureVisibility==='object'?structuredClone(saved.figureVisibility):{};
  result.removedPaperIds=[...new Set((Array.isArray(saved.removedPaperIds)?saved.removedPaperIds:[]).filter(id=>typeof id==='string'&&id.trim()).map(id=>id.trim()))];
  const removed=new Set(result.removedPaperIds);
  for (const key of ['papers','figures','methods','notes']) {
    if (!Array.isArray(result[key])) result[key] = [];
    const ids = new Set(result[key].map(item=>item.id));
    const additions = seed[key].filter(item => !ids.has(item.id) && !removed.has(item.paperId || item.id));
    result[key].unshift(...structuredClone(additions));
  }
  const originals = new Map(seed.figures.map(f=>[f.id,f]));
  for (const figure of result.figures) {
    const original = originals.get(figure.id);
    if (!Array.isArray(figure.tags)) {
      const tags = original?.tags || getFigureTags(figure);
      if (tags.length) figure.tags = structuredClone(tags);
    }
    if (original?.captionZh && typeof figure.captionZh !== 'string' && !figure.captionEdited) {
      figure.captionZh = original.captionZh;
    }
    if (original?.image && !figure.image) figure.image = original.image;
  }
  for (const p of result.papers) {
    const reference = curatedPalettes[p.id];
    const usesOldReference = p.palette?.sampling?.kind === 'curated-figure-images'
      && p.palette.method === 'chromatic-lab-v1' && !p.palette.userSelectedSource;
    if (reference && (!p.palette || usesOldReference)) p.palette = structuredClone(reference);
  }
  const curatedPapers=new Map(seed.papers.map(p=>[p.id,p]));
  for(const p of result.papers){
    const base=curatedPapers.get(p.id);
    if(base?.shortTitle&&!p.shortTitleEdited)p.shortTitle=base.shortTitle;
    if (base?.releaseAccess) {
      if (base.releaseAccess.originalPdf && base.pdfUrl && !p.pdfUrl) p.pdfUrl = base.pdfUrl;
      if (base.siteDisplayPermission && p.siteDisplayPermission !== base.siteDisplayPermission) {
        for (const key of ['siteDisplayPermission', 'assetVisibility', 'publicDisplayMode', 'publicPdfRedistributionAuthorized', 'publicFigureRedistributionAuthorized', 'accessPolicy', 'rightsEvidence', 'attribution', 'caveats']) {
          if (base[key] !== undefined) p[key] = structuredClone(base[key]);
        }
      }
      p.releaseAccess = structuredClone(base.releaseAccess);
    }
    if (!p.scientificAnswer && base?.scientificAnswer) p.scientificAnswer = base.scientificAnswer;
    if(!p.taxonomyEdited&&(!Array.isArray(p.researchFields)||!p.researchFields.length)){if(base?.researchFields)p.researchFields=structuredClone(base.researchFields);}
    if(!p.insight&&base?.insight)p.insight=structuredClone(base.insight);
    if(p.status==='已核对示例')p.status='原文已核对';
  }
  if ((saved.version || 1) < 5) result.showDemo = false;
  result.version = 5;
  for(const f of result.figures)if(!f.description||/^(添加中文解释|留下你的阅读发现)/.test(f.description)){const description=figureDescription(f,{caption:f.captionZh});if(description)f.description=description;}
  return restoreCuratedRecords(result,seed);
}
