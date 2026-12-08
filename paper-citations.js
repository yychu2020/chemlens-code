import {journalAbbreviation} from './paper-publication.js';

const line = value => String(value ?? '').replace(/\s+/gu, ' ').trim();

function nameParts(value) {
  const name = line(value);
  if (!name) return {family:'', given:''};
  if (name.includes(',')) {
    const [family, ...given] = name.split(',');
    return {family:family.trim(), given:given.join(',').trim()};
  }
  if (/^\p{Script=Han}/u.test(name)) return {family:name, given:''};
  const parts = name.split(' ');
  const suffix = parts.length >= 3 && /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/u.test(parts.at(-1)) ? parts.pop() : '';
  let family = parts.pop();
  while (parts.length > 1 && /^(?:al|bin|da|de|del|den|der|di|du|la|le|ten|ter|van|von)$/iu.test(parts.at(-1))) {
    family = parts.pop() + ' ' + family;
  }
  return {family, given:parts.join(' '),suffix};
}

function initials(given) {
  return given.split(' ').filter(Boolean).map(word => word.split('-').map(part => {
    const existing = part.match(/^(?:\p{L}\.)+$/u);
    return existing ? existing[0].replace(/\.(?=\p{L})/gu, '. ') : (part.match(/\p{L}\p{M}*/u)?.[0] || '') + '.';
  }).join('-')).join(' ');
}

export function citationMetadata(paper) {
  const authors = (Array.isArray(paper.authors) ? paper.authors : []).filter(name => typeof name === 'string' && line(name));
  const year = [paper.year, paper.publishedDate, paper.dateKind === 'published' && paper.publicationDate]
    .map(line).map(value => value.match(/^\d{4}(?=$|-)/u)?.[0]).find(Boolean) || '';
  const doi = line(paper.doi).replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/iu, '');
  return {
    authors,
    title:line(paper.englishTitle || paper.titleEn || paper.analysis?.metadata?.englishTitle || paper.title || paper.chineseTitle),
    journal:line(paper.journal), year, doi:/^10\.\d{4,9}\/\S+$/u.test(doi) ? doi : '',
    volume:line(paper.volume), issue:line(paper.issue), pages:line(paper.sourcePages),
    articleNumber:line(paper.articleNumber), truncatedAuthors:paper.authorsTruncated === true,
  };
}

export function acsCitation(paper) {
  const data = citationMetadata(paper);
  if (!data.title || !(data.journal || data.doi)) return '';
  const authors = data.authors.map(author => {
    const {family,given,suffix} = nameParts(author);
    return given ? family + ', ' + initials(given) + (suffix?' '+suffix:'') : family;
  });
  if (authors.length && data.truncatedAuthors) authors.push('et al.');
  const prefix = authors.length ? authors.join('; ').replace(/\.?$/u, '.') + ' ' : '';
  const label = journalAbbreviation(data.journal);
  const journal = ({JACS:'J. Am. Chem. Soc.',JCTC:'J. Chem. Theory Comput.',EES:'Energy Environ. Sci.'})[label] || label;
  const issue = data.issue && data.volume ? ' (' + data.issue + ')' : '';
  const location = [data.year, data.volume ? data.volume + issue : '', data.pages || data.articleNumber].filter(Boolean).join(', ');
  const publication = [journal,location].filter(Boolean).join(' ');
  return prefix + data.title.replace(/[.!?。？！]?$/u, end => end || '.') +
    (publication ? ' ' + publication.replace(/\.?$/u, '.') : '') +
    (data.doi ? ' DOI: ' + data.doi : '');
}

function bibEscape(value) {
  return value.replace(/[\\{}&#$%_~^]/gu, char => ({
    '\\':'\\textbackslash{}', '~':'\\textasciitilde{}', '^':'\\textasciicircum{}',
  })[char] || '\\' + char);
}

export function exportPaperCitations(papers, format) {
  if (!['bib','ris'].includes(format)) throw Error('不支持此引用文件格式。');
  const used = new Set(), keys = new Set();
  return papers.map(citationMetadata).filter(data => {
    const id = data.doi.toLowerCase();
    if (!data.title || id && used.has(id)) return false;
    if (id) used.add(id);
    return true;
  }).map((data, index) => {
    const names = data.authors.map(nameParts);
    const authors = names.map(({family,given,suffix}) => given ? family + ', ' + given + (suffix?', '+suffix:'') : family);
    if (format === 'ris') {
      const [start, end] = (data.pages || data.articleNumber).split(/\s*[-–—]+\s*/u, 2);
      const fields = [['TI',data.title],...authors.map(author => ['AU',author]),['JO',data.journal],
        ['PY',data.year],['VL',data.volume],['IS',data.issue],['SP',start],['EP',end],['DO',data.doi]];
      return ['TY  - JOUR',...fields.filter(([,value])=>value).map(([tag,value])=>tag+'  - '+value),'ER  - '].join('\r\n');
    }
    const surname = nameParts(data.authors[0]).family.normalize('NFKD').replace(/[^A-Za-z0-9]/gu,'').toLowerCase();
    const stem = (surname || 'paper') + (data.year || index + 1);
    let key = stem, suffix = 2;
    while (keys.has(key)) key = stem + '-' + suffix++;
    keys.add(key);
    const bibAuthors = names.map(({family,given,suffix})=>[family,suffix,given].filter(Boolean).join(', '));
    if (data.truncatedAuthors && bibAuthors.length) bibAuthors.push('others');
    const fields = [['title',data.title],['author',bibAuthors.join(' and ')],['journal',data.journal],
      ['year',data.year],['volume',data.volume],['number',data.issue],
      ['pages',data.pages.replace(/\s*[-–—]+\s*/gu,'--') || data.articleNumber],['doi',data.doi]];
    return '@article{' + key + ',\n' + fields.filter(([,value])=>value)
      .map(([field,value])=>'  '+field+' = {'+(field==='title'?'{'+bibEscape(value)+'}':bibEscape(value))+'}').join(',\n') + '\n}';
  }).join(format==='ris'?'\r\n\r\n':'\n\n') + (format==='ris'?'\r\n':'\n');
}
