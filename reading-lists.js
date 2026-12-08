import {citationMetadata} from './paper-citations.js';

export const readingStatuses = {unread:'待精读',read:'已读',cited:'已引用'};
export const readingPaperKey = paper => {
  const {doi} = citationMetadata(paper);
  return doi ? 'doi:'+doi.toLowerCase() : 'paper:'+paper.id;
};

export function validateReadingLists(lists) {
  if (!Array.isArray(lists) || lists.length > 100) throw Error('最多可保存 100 个专题。');
  const ids = new Set(), names = new Set();
  return lists.map(list => {
    const id = list?.id, name = typeof list?.name === 'string' ? list.name.trim() : '';
    if (typeof id !== 'string' || !/^[\da-f-]{36}$/iu.test(id) || ids.has(id) ||
        !name || name.length > 60 || names.has(name) || !Array.isArray(list.papers) || list.papers.length > 5000) {
      throw Error('专题名称须唯一，且每个专题最多保存 5000 篇文献。');
    }
    ids.add(id);
    names.add(name);
    const keys = new Set();
    const papers = list.papers.map(member => {
      const {key,status} = member || {};
      if (typeof key !== 'string' || !/^(?:doi|paper):\S{1,420}$/u.test(key) || keys.has(key) ||
          typeof status !== 'string' || !Object.hasOwn(readingStatuses,status)) throw Error('专题文献或阅读状态无效。');
      keys.add(key);
      return {key,status};
    });
    return {id,name,papers};
  });
}
