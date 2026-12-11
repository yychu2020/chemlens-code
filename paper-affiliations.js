export const AFFILIATION_TEXT_LIMIT=2200;
export const AFFILIATION_EVIDENCE_LIMIT=14000;

const cleanLine=value=>typeof value==='string'?value.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/gu,' ').replace(/\s+/gu,' ').trim():'';
export const affiliationSource=value=>cleanLine(value).replace(/\u00ad/gu,'').replace(/-\s+/gu,'-').toLowerCase();

export function normalizeAffiliations(values,pages=100){
 const rows=[],seen=new Set();
 if(!Array.isArray(values))return rows;
 for(const entry of values){
  const original=cleanLine(entry?.original),translation=cleanLine(entry?.translation),page=Number(entry?.page),key=affiliationSource(original);
  if(!original||original.length>300||/@|[<>]/u.test(original)||!Number.isInteger(page)||page<1||page>pages||seen.has(key))continue;
  seen.add(key);
  const knownName=translation.length<=220&&/\p{Script=Han}/u.test(translation)&&!/[<>@]|^(?:未知|不详|无|待核对|无法)/u.test(translation);
  rows.push({original,translation:knownName?translation:'',page});
  if(rows.length===24)break;
 }
 return rows;
}

export function paperAffiliationRows(paper){
 return normalizeAffiliations(paper?.affiliations?.length?paper.affiliations:paper?.analysis?.metadata?.affiliations,paper?.pages||100);
}

export function paperAffiliationText(paper){
 if(typeof paper?.affiliationText==='string')return paper.affiliationText.trim();
 return [...new Set(paperAffiliationRows(paper).map(row=>row.translation||row.original))].join('；');
}

export function paperAffiliationSource(paper){
 return [paper?.sourceSha256,paper?.requestHash,paper?.catalogRevision].find(value=>typeof value==='string'&&/^[\w.:-]{1,128}$/u.test(value))||'';
}

const ORGANIZATION=/\b(?:universit[\p{L}]*|institut[\p{L}]*|laborator[\p{L}]*|academ[\p{L}]*|department|faculty|school of|(?:research|national) cent(?:er|re)|corporation|gmbh|ltd\b|inc\b)\b|大学|研究所|研究院|研究中心|实验室|科学院|学院/iu;
const AUTHOR_SECTION=/^(?:[■▪]\s*)?(?:author information|author(?:s? and)? affiliations?|affiliations?|author details|author addresses|作者信息|作者单位)\b|^(?:作者信息|作者单位)/iu;
const CONTACT_SECTION=/^(?:[■▪]\s*)?(?:corresponding authors?|correspondence(?: and requests)?|通讯作者)\b/iu;
const OTHER_SECTION=/^(?:[■▪]\s*)?(?:abstract|introduction|acknowledg(?:e)?ments?|references|associated content|competing interests|conflicts? of interest|author contributions|data availability|supporting information)\b|^(?:摘要|引言|致谢|参考文献|作者贡献|利益冲突)/iu;

export function affiliationExcerpt(text,{front=false}={}){
 const lines=String(text).split(/\r?\n/u).map(cleanLine).filter(Boolean);
 const section=lines.findIndex(line=>AUTHOR_SECTION.test(line)||CONTACT_SECTION.test(line));
 const affiliationStart=front?lines.findIndex(line=>OTHER_SECTION.test(line)):-1;
 const header=front?lines.slice(0,affiliationStart<0?70:Math.min(affiliationStart,70)):[];
 const blocks=[];
 if(header.some(line=>ORGANIZATION.test(line)))blocks.push(header.join('\n').slice(0,3200));
 if(section>=0){
  const block=[];
  for(const line of lines.slice(section,section+65)){
   if(block.length>0&&OTHER_SECTION.test(line))break;
   block.push(line);
  }
  if(block.some(line=>ORGANIZATION.test(line)))blocks.push(block.join('\n').slice(0,3600));
 }
 return [...new Set(blocks)].join('\n').replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/giu,'').slice(0,4100).trim();
}
