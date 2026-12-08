import {getDocumentProxy} from 'unpdf';
import {normalizeDOI} from '../paper-identity.js';
import {publicationDateFromText} from '../paper-publication.js';
import {referenceAccess} from './reference-import.mjs';
const hash=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');
export const bibliographyKey=async(scope,id)=>`private/${scope}/bibliography/${await hash(id)}.json`;
export async function pdfPublicationDate(bytes){let pdf;try{pdf=await getDocumentProxy(new Uint8Array(bytes),{verbosity:0,isEvalSupported:false,maxImageSize:1000000});const pages=[...new Set([1,2,pdf.numPages-1,pdf.numPages].filter(n=>n>0&&n<=pdf.numPages))],texts=[];for(const n of pages){const t=await(await pdf.getPage(n)).getTextContent();texts.push(t.items.map(x=>x.str||'').join(' '));}return publicationDateFromText(texts.join('\n'));}finally{await pdf?.loadingTask.destroy();}}
export async function saveBibliography(bucket,scope,paperId,doi,patch){const key=await bibliographyKey(scope,doi||paperId),o=await bucket.get(key),old=o?await o.json():{};const value={...old,...patch,paperId,doi,updatedAt:new Date().toISOString()};if(old.dateSource==='pdf'&&patch.dateSource!=='pdf')for(const k of ['publicationDate','dateKind','dateSource'])value[k]=old[k];await bucket.put(key,JSON.stringify(value),{httpMetadata:{contentType:'application/json'}});return value;}
export async function handleBibliography(request,env,bucket,scope,{fetcher=fetch}={}){
 if(request.method==='GET'){const records=[];let cursor;do{const list=await bucket.list({prefix:`private/${scope}/bibliography/`,limit:1000,...(cursor?{cursor}:{})});for(let i=0;i<list.objects.length;i+=10)records.push(...(await Promise.all(list.objects.slice(i,i+10).map(async o=>{const v=await bucket.get(o.key);return v?await v.json():null;}))).filter(Boolean));cursor=list.truncated?list.cursor:null;}while(cursor);return Response.json({records});}
 if(request.method!=='POST')return Response.json({error:{message:'不支持此操作。'}},{status:405});
 let input;try{const raw=await request.text();if(raw.length>5000)throw Error();input=JSON.parse(raw);if(typeof input.paperId!=='string'||!input.paperId||input.paperId.length>160)throw Error();}catch{return Response.json({error:{message:'文献标识无效。'}},{status:400});}
 const {paperId}=input,doi=normalizeDOI(input.doi),key=await bibliographyKey(scope,doi||paperId),o=await bucket.get(key),old=o?await o.json():null;
 if(old?.checkedAt&&Date.now()-Date.parse(old.checkedAt)<7*86400000&&old.pdfDateChecked)return Response.json({record:old});
 const patch={checkedAt:new Date().toISOString()};
 if(doi)try{const a=await referenceAccess(doi,env,{fetcher});Object.assign(patch,{isOA:a.isOA,oaStatus:a.isOA?'oa':'closed',pdfURLs:a.pdfURLs,...(a.publicationDate?{publicationDate:a.publicationDate,dateKind:'published',dateSource:'index'}:{})});}catch{if(!old)Object.assign(patch,{isOA:null,oaStatus:'unknown'});patch.checkedAt='';}
 let date=null;const p=await bucket.get(`private/${scope}/pdfs/${paperId}.pdf`);if(p)try{date=await pdfPublicationDate(await p.arrayBuffer());}catch{}if(!date)date=(env.LIBRARY_BIBLIOGRAPHY||[]).find(r=>(r.paperId===paperId||doi&&r.doi?.toLowerCase()===doi)&&r.dateSource==='pdf'&&r.publicationDate);patch.pdfDateChecked=true;if(date)Object.assign(patch,{publicationDate:date.publicationDate,dateKind:date.dateKind,dateSource:'pdf'});
 if(!date&&input.pdfDate?.dateSource==='pdf'&&/^\d{4}-\d{2}-\d{2}$/.test(input.pdfDate.publicationDate||''))Object.assign(patch,{publicationDate:input.pdfDate.publicationDate,dateKind:['published','accepted','received'].includes(input.pdfDate.dateKind)?input.pdfDate.dateKind:'published',dateSource:'pdf'});
 const record=await saveBibliography(bucket,scope,paperId,doi,patch);return Response.json({record});
}
