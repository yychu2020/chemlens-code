import test from 'node:test';
import assert from 'node:assert/strict';
import {acsCitation,exportPaperCitations} from '../paper-citations.js';
import {articleBlocks,articleMarkdown} from '../article-export.js';
import {handleReadingLists,READING_LISTS_KEY} from '../server/reading-lists.mjs';
import {backupRestorableKey} from '../server/workspace-backup.mjs';

const paper = {
  id:'demo-reference',authors:['Zeyu Wang','William A. Goddard III','Anne-Marie de la Cruz'],
  title:'界面研究',englishTitle:'Comparing two interfaces',journal:'Journal of Chemical Theory and Computation',
  year:'2025',volume:'21',issue:'3',sourcePages:'191–203',doi:'10.1021/acs.jctc.test',
};

test('ACS citation and exports use the original title and keep pagination, suffixes and DOI',()=>{
  const citation=acsCitation(paper);
  assert.equal(citation,'Wang, Z.; Goddard, W. A. III; de la Cruz, A.-M. Comparing two interfaces. J. Chem. Theory Comput. 2025, 21 (3), 191–203. DOI: 10.1021/acs.jctc.test');
  const early=acsCitation({...paper,year:'',volume:'',issue:'',sourcePages:'',dateKind:'accepted',publicationDate:'2024-12-30'});
  assert.ok(early.endsWith('J. Chem. Theory Comput. DOI: 10.1021/acs.jctc.test'));
  assert.ok(articleMarkdown(articleBlocks(paper)).includes(citation));
  const bib=exportPaperCitations([paper,{...paper,id:'other'}],'bib');
  assert.equal((bib.match(/@article/gu)||[]).length,1);
  assert.match(bib,/pages = \{191--203\}/u);
  assert.match(bib,/Goddard, III, William A\./u);
  const ris=exportPaperCitations([paper],'ris');
  assert.match(ris,/SP  - 191\r\nEP  - 203\r\nDO  - 10\.1021\/acs\.jctc\.test/u);
});

test('reading lists are scoped per account and reject stale saves',async()=>{
  const records = new Map();
  const bucket = {
    async get(key) {
      const entry=records.get(key);
      return entry&&{httpEtag:entry.tag,json:()=>JSON.parse(entry.value)};
    },
    async put(key,value,{onlyIf}) {
      const existing=records.get(key);
      if(onlyIf.has('If-None-Match')&&existing||onlyIf.has('If-Match')&&existing?.tag!==onlyIf.get('If-Match'))return null;
      const tag='"'+crypto.randomUUID()+'"';
      records.set(key,{tag,value});
      return {etag:tag};
    },
  };
  const request=(scope,body)=>handleReadingLists(new Request('https://test.invalid/api/reading-lists',{
    method:body?'PUT':'GET',body:body&&JSON.stringify(body),
  }),bucket,scope);
  const lists=[{id:crypto.randomUUID(),name:'OER 表面重构',papers:[{key:'doi:'+paper.doi,status:'unread'}]}];
  const first=await request('account-one',{revision:'',lists});
  assert.equal(first.status,200);
  const snapshot=await first.json();
  assert.deepEqual((await (await request('account-one')).json()).lists,lists);
  assert.deepEqual((await (await request('account-two')).json()).lists,[]);
  assert.equal((await request('account-one',{revision:'',lists:[]})).status,409);
  assert.equal((await request('account-one',{revision:snapshot.revision,lists:[]})).status,200);
  assert.equal(backupRestorableKey(READING_LISTS_KEY),true);
});
