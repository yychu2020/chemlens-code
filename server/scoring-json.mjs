// Repair punctuation only outside strings. Scientific text is never rewritten.
export function repairScoringJSON(text){
 const s=String(text||'').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''),start=s.indexOf('{'),end=s.lastIndexOf('}');if(start<0||end<start)return s;
 const source=s.slice(start,end+1);let out='',quoted=false,escape=false,last='';
 for(let i=0;i<source.length;i++){const c=source[i];if(quoted){out+=c;if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')quoted=false;continue;}if(c==='"'){quoted=true;out+=c;last=c;continue;}if(c===','&&/[}\]]/.test(source.slice(i+1).trimStart()[0]||''))continue;if(/[\[{]/.test(c)&&/[}\]]/.test(last))out+=',';out+=c;if(!/\s/.test(c))last=c;}
 return out;
}
export function parseScoringRows(text){
 const fixed=repairScoringJSON(text);try{const data=JSON.parse(fixed);if(Array.isArray(data.results))return data.results;}catch{}
 // A malformed row must not discard other independently valid rows.
 const rows=[],starts=[];let quoted=false,escape=false;
 for(let i=0;i<fixed.length;i++){const c=fixed[i];if(quoted){if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')quoted=false;continue;}if(c==='"'){quoted=true;continue;}if(c==='{')starts.push(i);if(c==='}'&&starts.length){const begin=starts.pop();try{const row=JSON.parse(fixed.slice(begin,i+1));if(Number.isInteger(row.index))rows.push(row);}catch{}}}
 return rows;
}
