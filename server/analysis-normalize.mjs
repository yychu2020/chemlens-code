import {applyCaptionTranslations} from '../caption-translations.js';
// JSON-mode models may return null or numeric strings. Normalize only format;
// never invent scientific content or change an evidence page's numeric value.
export function normalizeAnalysisDraft(value){
 if(!value||typeof value!=='object'||Array.isArray(value))return value;
 const strings=(obj,keys)=>{if(!obj||typeof obj!=='object')return;for(const key of keys)if(obj[key]===null||obj[key]===undefined)obj[key]='';};
 strings(value.metadata,['shortTitle','englishTitle','journal','year','volume','issue','pages','doi','url']);
 if(value.metadata){for(const key of ['year','volume','issue','pages'])if(typeof value.metadata[key]==='number'&&Number.isFinite(value.metadata[key]))value.metadata[key]=String(value.metadata[key]);if(value.metadata.authors===null)value.metadata.authors=[];}
 for(const key of ['ideas','warnings'])if(value[key]===null||value[key]===undefined)value[key]=[];
 if(Array.isArray(value.figures))for(const figure of value.figures){if(!figure||typeof figure!=='object')continue;strings(figure,['caption','captionZh','question','reading','finding','limits','method']);if(!('bbox' in figure))figure.bbox=null;if(typeof figure.page==='string'&&/^\d+$/.test(figure.page))figure.page=Number(figure.page);}
 if(Array.isArray(value.computationalSteps))for(const step of value.computationalSteps){if(!step||typeof step!=='object')continue;strings(step,['software','parameters','evidenceText','description']);if(step.evidencePage===undefined||step.evidencePage==='')step.evidencePage=null;else if(typeof step.evidencePage==='string'&&/^\d+$/.test(step.evidencePage))step.evidencePage=Number(step.evidencePage);}
 applyCaptionTranslations(value);return value;
}
export function validationMessage(error){
 const message=String(error?.message||'');const field=message.match(/^analysis(?:\.[A-Za-z]+|\[\d+\])+/)?.[0];
 const reason=/non-existent PDF page/.test(message)?'证据页码超过 PDF 实际页数':/Chinese title/.test(message)?'缺少有效中文标题':field?`${field.replace(/^analysis\./,'')} 的格式不符合要求`:'模型返回的 JSON 或必要字段不完整';
 return `AI 结果校验未通过：${reason}。可点击“恢复 AI 解读”，优先检查原任务结果；仍无法恢复时使用已保存 PDF 重试。`;
}
