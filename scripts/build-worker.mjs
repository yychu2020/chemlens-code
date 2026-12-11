import {libraryDates} from './library-dates.mjs';
import {clientBundle} from './client-bundle.mjs';
import {build} from 'esbuild';
import {readdir,readFile,mkdir,writeFile,stat,access} from 'node:fs/promises';
import {join,relative,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {isPublishedPaperAsset,projectLibraryModule,useInlinePaperAsset,getLibraryBuildProfile,ownerLibraryRecords,reviewedLibraryAnalyses,libraryIdentities} from './public-paper-policy.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const config=JSON.parse((await readFile(join(root,'site-build.json'),'utf8')).replace(/^\uFEFF/,''));
const {libraryAccess,ownerOnly,assetStaging}=getLibraryBuildProfile(config);
const publicOriginals=config.publicOriginals===true;
const {publicFigures,...ownerLibraryData}=await ownerLibraryRecords(root);
const reviewedAnalyses=publicOriginals?await reviewedLibraryAnalyses(root):{};
const identities=await libraryIdentities(root);
const assets={},published={},uploads=[];
const mime={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',json:'application/json; charset=utf-8',svg:'image/svg+xml',png:'image/png',webp:'image/webp',jpg:'image/jpeg',pdf:'application/pdf',txt:'text/plain; charset=utf-8',wasm:'application/wasm',ttf:'font/ttf',pfb:'application/octet-stream',bcmap:'application/octet-stream'};
async function include(path){
 const full=join(root,path),info=await stat(full);
 if(info.isDirectory()){for(const e of await readdir(full,{withFileTypes:true}))if(!e.name.startsWith('.')&&e.name!=='display')await include(join(path,e.name));return;}
 if(path.endsWith('.png')){try{await access(full.slice(0,-4)+'.webp');return;}catch{}}
 let source=full;if(path.endsWith('.webp')){const optimized=join(dirname(full),'display',basename(full));try{await access(optimized);source=optimized;}catch{}}
 const webPath='/'+path.replaceAll('\\','/');
 const paperAsset=webPath.startsWith('/assets/papers/');
 if(webPath==='/assets/demo-paper.pdf')return;
 if(paperAsset&&!isPublishedPaperAsset(webPath,{ownerOnly,publicOriginals}))return;
 const data=await projectLibraryModule(webPath.slice(1),source,{ownerOnly,publicOriginals})??await readFile(source);
 const inlinePaper=paperAsset&&useInlinePaperAsset(webPath,{ownerOnly,publicOriginals,assetStaging:config.assetStaging});
 if(paperAsset&&(ownerOnly||!inlinePaper)){
  const sha256=createHash('sha256').update(data).digest('hex'),contentType=mime[path.split('.').pop()]||'application/octet-stream';published[webPath]={sha256,size:data.length,contentType};uploads.push({path:webPath,sourceFile:relative(root,source).replaceAll('\\','/'),sha256,size:data.length,contentType});
  if(!inlinePaper&&(ownerOnly||config.assetStorage==='r2'||webPath.startsWith('/assets/papers/heenen-workflow/')))return;
 }
 assets[webPath]={data:data.toString('base64')};
}
for(const file of ['library-search-ui.js','paper-citations.js','paper-source-pane.js','reading-lists.js','reading-lists-ui.js','wechat-layout.js','wechat-copy.js','pdf-upload-limits.js','workspace-backup.js','workspace-backup-ui.js','figure-removal.js','paper-publication.js','bibliography-ui.js','daily-review.js','paper-titles-ui.js','pdf-original-caption.js','reference-import-ui.js','paper-batch.js','adaptive-scroll.js','publication-tracker.js','daily-discovery-ui.js','discovery-workspace-ui.js','discovery-single-ui.js','paper-discovery.js','paper-discovery-ui.js','method-categories.js','pdf-figure-regions.js','index.html','styles.css','app.js','scientific-text.js','caption-translations.js','article-export.js','wechat-export-ui.js','article-export-ui.js','study-types.js','gallery-tools.js','pdf-crop.js','paper-identity.js','data.js','cloud-client.js','pdf-preflight.js','library-workflow.js','display-labels.js','paper-names.js','figure-geometry.js','library-filters.js','figure-tags.js','palette.js','palette-view.js','palette.css','paper-palettes.js','assets','vendor'])await include(file);
for(const file of ['discovery-report.js','discovery-report-ui.js','discovery-trends.js','discovery-trends-ui.js','paper-affiliations.js','wechat-preflight.js','wechat-manuscript-ui.js','wechat-reconciliation-ui.js'])await include(file);
const client=await clientBundle(root,{loadJS:(name,path)=>projectLibraryModule(name,path,{ownerOnly,publicOriginals})});
for(const file of client.files)assets['/'+file.path]={data:Buffer.from(file.contents).toString('base64'),etag:'"'+createHash('sha256').update(file.contents).digest('hex')+'"',immutable:true};
const index=Buffer.from(assets['/index.html'].data,'base64').toString('utf8').replace('src="app.js"','src="'+client.entry+'"');assets['/index.html'].data=Buffer.from(index).toString('base64');
for(const item of Object.values(assets))if(!item.etag)item.etag='"'+createHash('sha256').update(item.data).digest('hex')+'"';
const hosting=JSON.parse(await readFile(join(root,'.openai/hosting.json'),'utf8'));if(!hosting.project_id||hosting.static)throw new Error('Worker needs project_id and no static declaration');
await mkdir(join(root,'dist/server'),{recursive:true});await mkdir(join(root,'dist/.openai'),{recursive:true});
const libraryBibliography=await libraryDates(root);
const payloads={libraryBibliography,libraryIdentities:identities,reviewedAnalyses,publicFigures,assetAdminUpload:config.assetAdminUpload===true,ownerLibraryData,ownerOnly,assetStaging,assets,publishedAssets:published};
const placeholder=name=>'__CHEMLENS_BUILD_'+name.toUpperCase()+'__';
const built=await build({write:false,entryPoints:[join(root,'worker/index.mjs')],outfile:join(root,'dist/server/index.js'),bundle:true,platform:'browser',target:'es2022',format:'esm',minify:true,legalComments:'eof',plugins:[{name:'site-assets',setup(b){b.onResolve({filter:/^virtual:(site-assets|published-assets)$/},args=>({path:args.path,namespace:'site-assets'}));b.onLoad({filter:/.*/,namespace:'site-assets'},args=>({contents:(args.path==='virtual:site-assets'?['libraryBibliography','libraryIdentities','reviewedAnalyses','publicFigures','assetAdminUpload','ownerLibraryData','ownerOnly','assetStaging','assets']:['publishedAssets']).map(name=>'export const '+name+'='+placeholder(name)+';').join(' '),loader:'js'}));}}]});
// Inject static payload literals after code minification to keep large PDF/image
// strings out of esbuild's AST and reduce peak memory on the author's computer.
let workerCode=built.outputFiles[0].text;
for(const [name,value] of Object.entries(payloads)){const marker=placeholder(name);if(workerCode.includes(marker))workerCode=workerCode.replaceAll(marker,()=>JSON.stringify(value));}
if(/__CHEMLENS_BUILD_[A-Z_]+__/.test(workerCode))throw Error('Unresolved build payload');
await writeFile(join(root,'dist/server/index.js'),workerCode);
await writeFile(join(root,'dist/.openai/hosting.json'),JSON.stringify(hosting,null,2)+'\n');
await writeFile(join(root,'dist/asset-upload-manifest.json'),JSON.stringify({assetStorage:config.assetStorage,libraryAccess,publicOriginals,...(config.assetStaging===undefined?{}:{assetStaging}),assets:uploads},null,2)+'\n');
console.log(JSON.stringify({built:true,assetStorage:config.assetStorage,libraryAccess,assetStaging:config.assetStaging??null,inlineAssets:Object.keys(assets).length,publishedAssets:uploads.length,workerBytes:(await stat(join(root,'dist/server/index.js'))).size,projectId:hosting.project_id}));
