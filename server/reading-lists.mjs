import {validateReadingLists} from '../reading-lists.js';

export const READING_LISTS_KEY = 'reading-lists/lists.json';
const reply = (value, status = 200) => Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
const invalid = (message,status) => reply({error:{message}},status);

export async function handleReadingLists(request,bucket,scope) {
  const key = 'private/'+scope+'/'+READING_LISTS_KEY;
  const object = await bucket.get(key);
  const current = object ? await object.json() : {revision:'',lists:[]};
  if (request.method === 'GET') return reply(current);
  if (request.method !== 'PUT') return invalid('请使用 GET 或 PUT 管理专题。',405);

  let lists, revision;
  try {
    const raw = await request.text();
    if (raw.length > 512000) throw Error('专题清单过大。');
    const data = JSON.parse(raw);
    lists = validateReadingLists(data.lists);
    revision = data.revision;
  } catch (error) { return invalid(error instanceof SyntaxError ? '专题数据格式无效。' : error.message,400); }
  const conflict = () => invalid('专题已在其他页面更新。请重新打开专题后保存。',409);
  if (revision !== current.revision) return conflict();
  const next = {revision:crypto.randomUUID(),lists};
  const condition = object ? {'If-Match':object.httpEtag || object.etag} : {'If-None-Match':'*'};
  const stored = await bucket.put(key,JSON.stringify(next),{
    httpMetadata:{contentType:'application/json'},onlyIf:new Headers(condition),
  });
  return stored === null ? conflict() : reply(next);
}
