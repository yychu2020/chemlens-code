import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pdfPublicationDate} from '../server/bibliography.mjs';
export async function libraryDates(root){const {seed}=await import(pathToFileURL(resolve(root,'data.js'))),records=[];for(const p of seed.papers.filter(p=>!p.demo)){const path=String(p.pdfUrl||'').split(/[?#]/)[0];if(!path.startsWith('assets/'))continue;try{const date=await pdfPublicationDate(await readFile(resolve(root,decodeURIComponent(path))));if(date)records.push({paperId:p.id,doi:p.doi||'',...date,pdfDateChecked:true});}catch{}}return records;}
