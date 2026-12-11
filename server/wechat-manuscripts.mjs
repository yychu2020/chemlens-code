import {recordHash} from './workspace-records.mjs';

export const manuscriptReply = (value, status = 200) => Response.json(value, {status, headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export const storageCondition = object => object
 ? new Headers({'If-Match':object.httpEtag || object.etag})
 : new Headers({'If-None-Match':'*'});
export const storeWechatRecord = (bucket, key, record, object) => bucket.put(key, JSON.stringify(record), {
 httpMetadata:{contentType:'application/json'}, onlyIf:storageCondition(object),
});

const validId = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
const string = (value, max) => typeof value === 'string' && value.length <= max;
const types = new Set(['heading','original-title','paragraph','label','link','list','image','divider']);
const roles = new Set(['caption','missing-image','report-paper']);
const maxSize = 850000;

function cleanBlock(block) {
 if (!block || !types.has(block.type)) throw Error('稿件正文格式无效。');
 const result = {type:block.type};
 for (const [key, length] of [['text',20000],['url',3000],['label',160],['figureId',500],['figureLabel',500],['doi',500]]) {
  if (block[key] === undefined) continue;
  if (!string(block[key],length)) throw Error('稿件段落或链接太长。');
  if (key !== 'url' || block.type === 'link') result[key] = block[key];
 }
 if (roles.has(block.role)) result.role = block.role;
 if (block.type === 'list') {
  if (!Array.isArray(block.items) || block.items.length > 600 || block.items.some(item => !string(item,20000))) throw Error('稿件列表太长。');
  result.items = block.items;
 }
 if (block.type === 'heading') result.level = [1,2,3].includes(block.level) ? block.level : 2;
 if (block.type === 'original-title') result.language = block.language === 'en' ? 'en' : 'zh';
 return result;
}

function cleanDraft(value) {
 if (!value || ![null,undefined].includes(value.blocks) && (!Array.isArray(value.blocks) || value.blocks.length > 1800)) throw Error('稿件段落太多。');
 const {fields, customCover, coverId} = value;
 if (fields && !Object.entries({accountId:100,title:128,digest:240,author:32}).every(([key,max]) => string(fields[key],max))) throw Error('稿件标题、摘要或作者太长。');
 if (!string(coverId||'',500) || customCover && (!string(customCover,445000) || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(customCover))) throw Error('封面格式或大小不符合版本保存要求。');
 return {blocks:value.blocks?.map(cleanBlock) || null, fields:fields ? {accountId:fields.accountId,title:fields.title,digest:fields.digest,author:fields.author} : null, coverId:coverId||'', customCover:customCover||''};
}

export async function handleWechatManuscript(request, url, bucket, root) {
 const document = url.searchParams.get('document');
 if (!string(document,300) || !/^(paper|review):.{1,292}$/u.test(document)) throw Error('稿件标识无效。');
 const key = root+'manuscripts/'+await recordHash(document)+'.json';
 const object = await bucket.get(key), record = object ? await object.json() : {versions:[]};
 if (request.method === 'GET') return manuscriptReply(record);
 if (request.method !== 'PUT') return manuscriptReply({error:{message:'不支持此稿件操作。'}},405);
 const raw = await request.text();
 if (raw.length > maxSize) throw Error('稿件或封面太大，请缩短正文或调整封面后保存。');
 const value = JSON.parse(raw), head = record.versions[0];
 const conflict = () => manuscriptReply({error:{message:'云端已有更新。本机修改仍保留，可点击「保存版本」合并到版本历史。'}},409);
 if (!validId(value.id) || !validId(value.group)) throw Error('版本标识无效。');
 if (record.versions.some(version => version.id === value.id)) return manuscriptReply(record);
 if ((head?.id || '') !== value.base) return conflict();
 const version = {id:value.id,group:value.group,savedAt:new Date().toISOString(),draft:cleanDraft(value.draft)};
 const previous = record.versions.filter((entry,index)=>index===0 || entry.group!==value.group);
 const next = {versions:[version,...previous.slice(0,7)]};
 if (await storeWechatRecord(bucket,key,next,object) === null) return conflict();
 return manuscriptReply(next);
}
