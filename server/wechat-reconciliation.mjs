import {normalizeDOI} from '../paper-identity.js';
import {recordHash,savePaperPublication} from './workspace-records.mjs';
import {manuscriptReply,storeWechatRecord} from './wechat-manuscripts.mjs';

export const WECHAT_RECONCILIATION_PAGE = 10;

export async function handleWechatReconciliation(request, url, bucket, root, scope, accounts, listDrafts) {
 let value = Object.fromEntries(url.searchParams);
 if (request.method === 'PUT') {
  const raw = await request.text();
  if (raw.length > 150000) throw Error('对账记录过长，请分批提交。');
  value = JSON.parse(raw);
 }
 const account = accounts.find(item => item.id === value.accountId);
 if (!account) return manuscriptReply({error:{message:'请选择已关联的公众号。'}},404);
 const offset = Number(value.offset || 0);
 if (!Number.isSafeInteger(offset) || offset < 0) throw Error('草稿页码无效。');
 const pairs = value.pairs;
 if (request.method === 'PUT' && (!Array.isArray(pairs) || !pairs.length || pairs.length > 100)) throw Error('请勾选本页需要对账的草稿。');

 const page = await listDrafts(account,offset,WECHAT_RECONCILIATION_PAGE);
 const keyFor = async (mediaId,index) => root+'draft-links/'+await recordHash(account.id+'\n'+mediaId+'\n'+index)+'.json';
 const drafts = (page.item || []).flatMap(item => {
  if (typeof item.media_id !== 'string' || !item.media_id || item.media_id.length > 256) return [];
  const notes = item.content?.news_item;
  return Array.isArray(notes) ? notes.flatMap((article,index) => {
   if (typeof article.title !== 'string' || !article.title.trim()) return [];
   const ms = Number(item.update_time || item.content?.update_time || 0) * 1000;
   return [{mediaId:item.media_id,index,title:article.title,sourceURL:article.content_source_url || '',updatedAt:ms > 0 && ms < 8.64e15 ? new Date(ms).toISOString() : ''}];
  }) : [];
 });
 if (request.method === 'GET') {
  const rows = await Promise.all(drafts.map(async row => {
   const stored = await bucket.get(await keyFor(row.mediaId,row.index));
   const match = stored ? await stored.json() : null;
   return {...row, match:match && {paperId:match.paperId, completed:!!match.completed}};
  }));
  return manuscriptReply({rows,offset,pageSize:WECHAT_RECONCILIATION_PAGE,hasMore:offset+(page.item||[]).length<Number(page.total_count||0) && page.item?.length>0});
 }

 const results = [];
 for (const [position,pair] of pairs.entries()) {
  try {
   const draft = drafts.find(row => row.mediaId === pair?.mediaId && row.index === pair.index && row.title === pair.title);
   if (!draft) throw Error('草稿列表已更新，请重新读取并确认。');
   if (typeof pair.paperId !== 'string' || !pair.paperId.trim() || pair.paperId.length > 160) throw Error('请选择对应文献。');
   const paperId = pair.paperId.trim(), doi = normalizeDOI(pair.doi), key = await keyFor(draft.mediaId,draft.index);
   const object = await bucket.get(key), previous = object ? await object.json() : null;
   if (previous && (previous.paperId !== paperId || previous.doi !== doi)) throw Error('此草稿已关联另一篇文献。');
   const record = previous || {paperId,doi,title:draft.title,exportedAt:draft.updatedAt || new Date().toISOString()};
   if (!previous && await storeWechatRecord(bucket,key,record,null) === null) throw Error('此草稿正在对账，可稍后重试。');
   const result = await savePaperPublication(bucket,scope,{...record,exportedAccount:account.name,confirmedAccount:account.id});
   if (!previous?.completed) {
    const saved = await bucket.get(key);
    if (await storeWechatRecord(bucket,key,{...record,completed:true},saved) === null) throw Error('对账记录同时更新，可稍后重试。');
   }
   results.push({position,record:result});
  } catch (error) {
   results.push({position,error:error.message || '文献状态暂未保存。'});
  }
 }
 return manuscriptReply({results});
}
