import {journalAbbreviation} from './paper-publication.js';
import {scientificPlainText} from './scientific-text.js';

export const WECHAT_TITLE_LIMIT = 64;
export const WECHAT_DIGEST_LIMIT = 120;

export function limitWechatText(text, length) {
  // The browser counts UTF-16 units. Avoid splitting a supplementary character.
  return text.slice(0, length).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
}

export function wechatTitlePrefix(journal, dailyReview) {
  const label = journalAbbreviation(journal).replace(/[|｜]/gu, ' ').trim();
  const abbreviation = limitWechatText(/^Angew\.?\s+Chem\.?\s+Int\.?\s+Ed\.?$/iu.test(label) ? 'Angew. Chem.' : label, 23);
  return !dailyReview && abbreviation ? `${abbreviation} | ` : '';
}

export function wechatPlainLine(value) {
  return scientificPlainText(value).replace(/\s+/gu, ' ').trim();
}

export function wechatDigestExcerpt(value, length = WECHAT_DIGEST_LIMIT) {
  const text = wechatPlainLine(value);
  let end = 0;
  for (const match of text.matchAll(/[。！？!?]+[”’」』）)]*|(?<!\.)\.[”’」』）)]*$/gu)) {
    const next = match.index + match[0].length;
    if (next > length) break;
    end = next;
  }
  return text.slice(0, end).trim();
}
