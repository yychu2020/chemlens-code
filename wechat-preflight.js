import {wechatArticleHTML} from './wechat-layout.js';
import {normalizeDOI} from './paper-identity.js';

export const WECHAT_BODY_LIMIT = 20000;
export const WECHAT_BODY_BYTES = 1024 * 1024;
export const MISSING_CAPTION = '尚未录入中文图注，请对照原文补充。';
const imagePlaceholder = 'https://mmbiz.qpic.cn/mmbiz_jpg/' + 'a'.repeat(100) + '/0?wx_fmt=jpeg';

export function wechatBodySize(html) {
 const bytes = new TextEncoder().encode(html).length;
 return {characters: html.length, bytes, tooLong: html.length >= WECHAT_BODY_LIMIT || bytes >= WECHAT_BODY_BYTES};
}

export function wechatPreflight(blocks, {reportOnly = false, cover = true} = {}) {
 const missingImages = blocks.filter(block => block.role === 'missing-image' || block.type === 'image' && !block.url);
 const captionIds = new Set(blocks.filter(block => block.role === 'caption' && block.text?.trim() && block.text.trim() !== MISSING_CAPTION).map(block => block.figureId));
 const missingCaptions = blocks.filter(block => (block.type === 'image' || block.role === 'missing-image') && block.figureId && !captionIds.has(block.figureId));
 const names = rows => rows.map(block => block.figureLabel || block.text).join('、');
 const size = wechatBodySize(wechatArticleHTML(blocks.map(block => block.type === 'image' && block.url ? {...block, url:imagePlaceholder} : block)));
 const warnings = [];
 if (!cover || missingImages.length) warnings.push({label:'缺图', detail:[!cover && '请补选封面', missingImages.length && names(missingImages)].filter(Boolean).join('；')});
 else if (!reportOnly && !blocks.some(block => block.type === 'image')) warnings.push({label:'缺图', detail:'正文没有可导出的图表'});
 if (missingCaptions.length) warnings.push({label:'缺图注', detail:names(missingCaptions)});
 if (!reportOnly) {
  if (!blocks.some(block => block.type === 'link' && normalizeDOI(block.url))) warnings.push({label:'缺 DOI', detail:'正文未包含 DOI 原文链接'});
 } else {
  const missing = blocks.filter(block => block.role === 'report-paper' && !block.doi);
  if (missing.length) warnings.push({label:'缺 DOI', detail:missing.map(block => block.text).join('、')});
 }
 if (size.tooLong) warnings.push({label:'正文超长', detail:'请精简正文或减少图表'});
 return {...size, warnings};
}
