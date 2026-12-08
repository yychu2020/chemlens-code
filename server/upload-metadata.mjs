// Informational client-side preparation; never trusted as provider usage.
export function uploadMetadata(value,pageCount){
 if(value==null)return {};if(typeof value!=='string'||value.length>100000)throw new Error('上传附加信息过大。');
 let input;try{input=JSON.parse(value);}catch{throw new Error('上传附加信息格式无效。');}
 if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('上传附加信息格式无效。');
 const out={};
 if(input.url){const url=new URL(input.url);if(!['http:','https:'].includes(url.protocol)||url.href.length>2000)throw new Error('来源链接无效。');out.url=url.href;}
 if(input.preflight){const f=input.preflight;
  for(const key of ['sourceTextTokens','preparedTextTokens','processedPages','totalPages'])if(!Number.isSafeInteger(f[key])||f[key]<0||f[key]>10000000)throw new Error('预估计数无效。');
  if(f.totalPages!==pageCount||f.processedPages!==pageCount)throw new Error('预处理页数不匹配。');
  out.preflight={version:1,encoding:'o200k_base',modelCalls:0,sourceTextTokens:f.sourceTextTokens,preparedTextTokens:f.preparedTextTokens,processedPages:pageCount,totalPages:pageCount,canUsePacket:f.canUsePacket===true,mode:f.mode==='text-and-figure-pages'?'text-and-figure-pages':'original-pdf',scope:'仅统计提取文字；提示词、图像、输出及推理另计，非实际账单。'};
 }
 if(input.palette){const p=input.palette;if(!Array.isArray(p.colors)||p.colors.length>5||p.colors.some(c=>!/^#[0-9a-f]{6}$/i.test(c.hex)||!Number.isFinite(c.share)||c.share<0||c.share>1))throw new Error('配色信息无效。');out.palette=p;}
 return out;
}
