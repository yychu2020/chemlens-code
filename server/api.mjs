import {handleEdition} from './report-editions.mjs';
import {handleSearchReports} from './discovery-reports.mjs';
import {handleWorkspaceBackup} from './workspace-backup.mjs';
import {handleFigureVisibility} from './figure-visibility.mjs';
import {deletedTask,deletedTasks,handleTaskDeletion} from './task-deletion.mjs';
import {enqueueOAPapers,oaPipelineRows,oaPipelineSummary,stepOAPipeline} from './oa-pipeline.mjs';
import {handleBibliography} from './bibliography.mjs';
import {publicationDateFromText} from '../paper-publication.js';
import {workspaceHealth} from './workspace-health.mjs';
import {handleReferenceImport} from './reference-import.mjs';
import {handleWechat} from './wechat.mjs';
import {handleWechatCopy} from './wechat-copy.mjs';
import {handleReadingLists} from './reading-lists.mjs';
import {handleLibrarySearch} from './library-search.mjs';
import {handleDailyDiscovery} from './daily-discovery.mjs';
import {registerSubmission,handleSubmissions} from './submissions.mjs';
import {handleWorkspaceRecords,savedPaperDisplayTitle} from './workspace-records.mjs';
import {handlePaperDiscovery,readDiscoveryUsage} from './paper-discovery.mjs';
import {identifyUploadedPDF,checkPaperDuplicate,checkAnalysisDuplicate,claimPaperIdentity,releaseIdentityClaims,duplicateMessage} from './paper-dedupe.mjs';
import {paperIdentity,paperSourceDOI} from '../paper-identity.js';
import {handleFigureQA,readFigureQAUsage} from './figure-qa.mjs';
import {prepareStoredPDF} from './pdf-prepare.mjs';
import {DEFAULT_PDF_UPLOAD_BYTES,PDF_FORM_OVERHEAD_BYTES,pdfUploadLimit,pdfUploadLabel} from '../pdf-upload-limits.js';
import {paperShortName,paperPDFDownloadName} from '../paper-names.js';
import {handleFigureRatings} from './figure-ratings.mjs';
import {handleReportAnalysis} from './discovery-report-analysis.mjs';
import {handleDiscoveryTrends} from './discovery-trends.mjs';
import {handlePaperAffiliations} from './paper-affiliations.mjs';
import {manualCropInput} from './manual-crop.mjs';
import {figureKey} from '../figure-geometry.js';
import {handleResearchPreferences} from './research-preferences.mjs';
import {REPAIR_INSTRUCTIONS,validateRepairResult} from './figure-repair.mjs';
import {applySourceGeometry,sourceGeometryRevision} from './known-figure-geometry.mjs';
import {providerName,providerModel,providerKey,providerConfigured,providerEndpoint,zhipuBody,normalizeZhipu} from './ai-provider.mjs';
import {uploadMetadata} from './upload-metadata.mjs';
import {validatePacket,packetContent} from './analysis-packet.mjs';
import { isCatalogAdmin, isCatalogOwner } from './catalog.mjs';
import {translateCaptionRecord} from './caption-translation.mjs';
import {applyCaptionTranslations} from '../caption-translations.js';
import {verifiedRecoveries} from './verified-recoveries.mjs';
import {canRetryAnalysis} from '../library-workflow.js';
import {normalizeAnalysisDraft,validationMessage} from './analysis-normalize.mjs';
import { analysisSchema, ANALYSIS_INSTRUCTIONS, validateAnalysis, pendingInsight } from './analysis-schema.mjs';

export const MAX_UPLOAD_BYTES = DEFAULT_PDF_UPLOAD_BYTES;
const OPENAI = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-6.1-terra';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
const now = () => new Date().toISOString();

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra } });
}
function storage(env) {
  if (!env.BUCKET || typeof env.BUCKET.get !== 'function' || typeof env.BUCKET.put !== 'function' || typeof env.BUCKET.list !== 'function') throw new ApiError(503, 'STORAGE_NOT_CONFIGURED', '云端文献存储尚未配置，请联系网站所有者。');
  return env.BUCKET;
}
function aiKey(env) {
  if (!providerConfigured(env)) throw new ApiError(503, 'AI_NOT_CONFIGURED', 'AI 自动解读尚未配置模型密钥；可以先保留本地 PDF，等待所有者完成配置。');
  return providerKey(env).trim();
}
async function digest(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function signedInScope(request) {
  // Production requests reach this Worker through Sites dispatch, which owns these identity headers.
  const user = request.headers.get('oai-authenticated-user-id');
  if (user && user.trim() && user.length <= 512 && !/[\u0000-\u001f\u007f]/u.test(user)) return (await digest(encoder.encode('chemlens-owner:' + user))).slice(0, 40);
  return null;
}
async function scopeFor(request) {
  const scope = await signedInScope(request);
  if (scope) return scope;
  throw new ApiError(401, 'AUTH_REQUIRED', '请先登录后访问自己的文献库。');
}
function canImportLegacy(request, env, scope) {
  const email = request.headers.get('oai-authenticated-user-email'), owner = env.CHEMLENS_OWNER_EMAIL;
  return !!scope && typeof email === 'string' && !!email.trim() && typeof owner === 'string' && !!owner.trim() && email.trim().toLowerCase() === owner.trim().toLowerCase();
}
function originCheck(request) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) throw new ApiError(403, 'ORIGIN_REJECTED', '该上传请求并非来自当前网站。');
}
const recordKey = (scope, id) => `private/${scope}/papers/${id}.json`;
const pdfKey = (scope, id) => `private/${scope}/pdfs/${id}.pdf`;
async function loadRecord(bucket, scope, id) {
  const stored = await bucket.get(recordKey(scope, id));
  if (!stored) return null;
  const record=JSON.parse(await stored.text());Object.defineProperty(record,'storageETag',{value:stored.httpEtag||stored.etag,enumerable:false});return record;
}
async function saveRecord(bucket, scope, record, onlyIf) {
  return bucket.put(recordKey(scope, record.id), JSON.stringify(record), { httpMetadata: { contentType: 'application/json' }, ...(onlyIf ? { onlyIf } : {}) });
}
function publicPaper(record) {
  const m = record.analysis?.metadata;
  const sourceDoi = paperSourceDOI(record);
  return {
    id: record.id,taskDeletedAt:record.taskDeletedAt||'',...(record.submissionStatus?{submissionStatus:record.submissionStatus}:{}),sourceSha256:record.requestHash, title: m?.titleZh || record.title, shortTitle:paperShortName({title:m?.titleZh||record.title,shortTitle:m?.shortTitle,journal:m?.journal,year:m?.year}), englishTitle: m?.englishTitle || '',
    authors: m?.authors || [], ...(m?.affiliations?.length?{affiliations:m.affiliations}:{}), journal: m?.journal || '', year: m?.year || '', volume: m?.volume || '', issue: m?.issue || '', sourcePages: m?.pages || '', doi: m?.doi || '', ...(sourceDoi?{sourceDoi}:{}), url: m?.url || record.metadata?.url || '',
    captionTranslations:(record.captionTranslations||[]).map(({sourceHash,...task})=>task),
    missingFigureSupplementAt:record.missingFigureSupplementAt||'',publicationDate:record.publicationDate||'',dateKind:record.dateKind||'',dateSource:record.dateSource||'',studyType:record.analysis?.studyType||'待分类',analysisAttempts:record.analysisAttempts||[],
    researchFields: record.analysis?.researchFields?.length ? record.analysis.researchFields : ['领域待分类'],
    insight: record.analysis?.insight || pendingInsight(),
    filename: record.filename, tags: record.tags, pages: record.pages, status: record.status, pdfAvailable:record.pdfAvailable!==false, hasTaskId:!!record.responseId, submissionState:record.submissionState||'legacy-unknown',
    createdAt: record.createdAt, updatedAt: record.updatedAt, error: record.error || null,
    syncState:record.syncState||'synced',preflight:record.metadata?.preflight||null,palette:record.metadata?.palette||null,
    geometryRevision:record.geometryRevision||sourceGeometryRevision(record),figureRepairs:(record.figureRepairs||[]).map(({anchors,responseId,...task})=>task),usage: record.usage || null, analysisMode:record.analysisMode||'original-pdf',
    ...(record.reviewedPaperId?{resolvedPaperId:record.reviewedPaperId,analysisOrigin:'reviewed-library'}:{}),aiGenerated: !!record.analysis, aiProvider:record.aiProvider||'openai', model:record.model||'', pdfUrl: `/api/papers/${record.id}/pdf`,
  };
}
function details(record) { return { paper: publicPaper(record), analysis: record.analysis || null, pdfUrl: `/api/papers/${record.id}/pdf` }; }
function base64(bytes) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 0x8000) result += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(result);
}
const modelQueues=new Map(),remoteTasks=new Map();
async function openai(env,path,body,timeout=45000){
 const key=aiKey(env),previous=modelQueues.get(key)||Promise.resolve();
 const task=previous.catch(()=>{}).then(async()=>{
  const asynchronous=env.CAMPUS_MODEL_QUEUE&&path==='/async/chat/completions';
  if((remoteTasks.get(key)?.expires||Infinity)<Date.now())remoteTasks.delete(key);
  if(asynchronous&&remoteTasks.has(key)){
   const prior=remoteTasks.get(key);
   for(let i=0;i<5;i++){
    const status=await modelRequest(env,'/async-result/'+encodeURIComponent(prior.id),undefined,12000).catch(()=>null);
    if(['SUCCESS','FAIL'].includes(status?.task_status)||status?.choices?.length){remoteTasks.delete(key);break;}
    await new Promise(r=>setTimeout(r,2500));
   }
   if(remoteTasks.has(key))throw new ApiError(429,'AI_RATE_LIMITED','同一密钥的上一项解读仍在运行，本次尚未提交，可稍后恢复。');
  }
  for(let attempt=0;;attempt++){
   try{const raw=await modelRequest(env,path,body,timeout);
    if(asynchronous&&raw.id&&!raw.choices?.length&&raw.task_status==='PROCESSING')remoteTasks.set(key,{id:raw.id,expires:Date.now()+30*60000});
    if(path.startsWith('/async-result/')&&remoteTasks.get(key)?.id===path.split('/').pop()&&['SUCCESS','FAIL'].includes(raw.task_status))remoteTasks.delete(key);
    return raw;}
   catch(e){
    if(body===undefined||e.code!=='AI_RATE_LIMITED'||attempt>=2||e.retryMs>12000)throw e;
    await new Promise(resolve=>setTimeout(resolve,Math.max(e.retryMs||0,1500*2**attempt)+Math.random()*450));
   }
  }
 });
 modelQueues.set(key,task);
 try{return await task;}finally{if(modelQueues.get(key)===task)modelQueues.delete(key);}
}
async function modelRequest(env, path, body,timeout=45000) {
  const key = aiKey(env);
  let response;
  try {
    response = await fetch(providerEndpoint(env) + path, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(timeout) });
  } catch { throw new ApiError(502, body === undefined ? 'AI_POLL_UNAVAILABLE' : 'AI_START_UNCERTAIN', body === undefined ? '暂时无法查询 AI 任务，请稍后刷新。' : 'AI 任务启动结果暂未确认。为避免重复计费，此次上传不会自动重复提交，请稍后核实服务状态。'); }
  if (!response.ok) {
    if(body===undefined&&providerName(env)==='zhipu'){const failed=await response.clone().json().catch(()=>null);if(failed?.task_status==='FAIL')return {...failed,id:path.split('/').pop()};}
    if(response.status===429){
      const problem=(await response.json().catch(()=>({}))).error||{},detail=String(problem.message||'');
      const quota=['1113','insufficient_quota'].includes(String(problem.code))||/余额不足|insufficient quota|余额已用完/i.test(detail);
      const code=String(problem.code||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,50);
      const error=new ApiError(429,quota?'AI_QUOTA_EXHAUSTED':'AI_RATE_LIMITED',(quota?'服务商报告当前密钥额度不足，请检查该密钥所属账户。':'服务商暂时限流，请稍后恢复任务。')+(code?' 服务码 '+code:''));
      const after=response.headers.get('retry-after');
      error.retryMs=after?Math.max(0,Number.isFinite(Number(after))?Number(after)*1000:Date.parse(after)-Date.now()):0;
      throw error;
    }
    const code = response.status === 429 ? 'AI_RATE_LIMITED' : [401, 403].includes(response.status) ? 'AI_AUTH_FAILED' : 'AI_UPSTREAM_ERROR';
    const message = response.status === 429 ? '模型额度或调用频率受限，请检查 API 额度后稍后重试。' : [401, 403].includes(response.status) ? '模型服务授权失败，请所有者检查服务端密钥与模型访问权限。' : '模型服务未能处理此次请求，请稍后重试或检查 PDF。';
    throw new ApiError(response.status === 429 ? 429 : 502, code, message);
  }
  try { return await response.json(); } catch { throw new ApiError(502, 'AI_INVALID_RESPONSE', '模型服务返回了无法读取的结果。'); }
}
function failRecord(record, code, message) {
  record.status = 'failed'; record.phase = 'finished'; record.error = { code, message }; record.updatedAt = now();
  return record;
}
function acceptResponse(record, response) {
  const usage = response.usage;
  if (usage && ['input_tokens','output_tokens','total_tokens'].every(key => Number.isSafeInteger(usage[key]) && usage[key] >= 0)) {
    record.usage = {inputTokens:usage.input_tokens,outputTokens:usage.output_tokens,totalTokens:usage.total_tokens,
      cachedInputTokens:usage.input_tokens_details?.cached_tokens ?? 0, reasoningTokens:usage.output_tokens_details?.reasoning_tokens ?? 0};
  }
  if (response.status === 'completed') {
    const messages = (response.output || []).flatMap(item => item.type === 'message' ? item.content || [] : []);
    if (messages.some(item => item.type === 'refusal')) return failRecord(record, 'AI_REFUSED', '模型未生成此次论文解读，请检查文档内容或稍后重试。');
    const text = messages.filter(item => item.type === 'output_text').map(item => item.text || '').join('');
    record.analysisValidationVersion=3;
    try {
      if (!text || text.length > 1024 * 1024) throw new Error('Invalid result size');
      const parsed=JSON.parse(text);
      if(record.figureSupplementOnly){
        if(!Array.isArray(parsed.figures)||!record.analysis)throw Error('缺少图表结果');
        const combined=structuredClone(record.analysis);
        combined.figures=parsed.figures;
        const valid=validateAnalysis(normalizeAnalysisDraft(combined),record.pages);
        record.analysis={...record.analysis,figures:valid.figures};
      }else{
        record.analysisDraft=text;
        record.analysis=validateAnalysis(normalizeAnalysisDraft(parsed),record.pages);
      }
      if(record.unpublishedHeader){for(const key of ['volume','issue','pages'])record.analysis.metadata[key]='';record.analysis.warnings.push('原 PDF 在线发表日期仍为占位符，未采用模型推测的卷、期和正式页码。');}
      record.title = record.analysis.metadata.titleZh;
      record.status = 'completed'; record.error = null; record.phase = 'finished'; record.updatedAt = now();
    } catch (error) { if(!record.figureSupplementOnly)record.analysis=null;return failRecord(record, 'AI_RESULT_INVALID', validationMessage(error)); }
  } else if (['failed', 'cancelled', 'incomplete', 'expired'].includes(response.status)) {
    return failRecord(record, response.status === 'incomplete' ? 'AI_RESULT_INCOMPLETE' : 'AI_TASK_FAILED', response.status === 'incomplete' ? '模型结果因长度或处理限制未完成，请缩短文档或调整服务端输出上限后重试。' : '模型任务未完成，请检查额度和文档后重试。');
  } else if (!['queued', 'in_progress'].includes(response.status)) {
    return failRecord(record, 'AI_INVALID_RESPONSE', '模型服务返回了未知的任务状态。');
  }
  return record;
}
const canUseAI=(request,env)=>env.PERSONAL_AI===true||env.CHEMLENS_AI_OWNER_ONLY!=='1'||isCatalogOwner(request,env);
async function linkReviewedRecord(bucket,scope,record,env){
 if(record?.manualCropHistory?.length)return record;
 if(record.status==='completed'&&record.analysis&&applyCaptionTranslations(record.analysis)){record.updatedAt=now();const result=await saveRecord(bucket,scope,record,record.storageETag?new Headers({'If-Match':record.storageETag}):undefined);record=await loadRecord(bucket,scope,record.id);if(!record)return null;}

 const recovery=verifiedRecoveries[record.requestHash];
 const recoverable=recovery&&(record.status==='pending'||record.status==='failed'&&record.error?.code==='AI_RESULT_INVALID'||record.analysisMode==='verified-recovery'&&record.recoveryRevision!==2);
 const ref=recoverable?recovery:env.REVIEWED_LIBRARY_ANALYSES?.[record.requestHash];
 if(!ref)return record;const incomplete=record.status==='completed'&&(!record.analysis?.metadata?.journal||!record.analysis?.metadata?.year||(record.analysis?.figures?.length||0)<ref.analysis.figures.length||(record.analysis?.computationalSteps?.length||0)<ref.analysis.computationalSteps.length||/^待研读|待梳理/.test(record.analysis?.insight?.highlight||''));if(!recoverable&&!incomplete&&(record.status!=='pending'||record.responseId))return record;
 const next={...record,analysis:structuredClone(ref.analysis),status:'completed',phase:recoverable?'verified-recovery':'reviewed-library',...(ref.paperId?{reviewedPaperId:ref.paperId}:{}),analysisMode:recoverable?'verified-recovery':'reviewed-library',...(recoverable?{recoveryRevision:2,geometryRevision:'verified-recovery-v2'}:{}),analysisValidationVersion:3,aiProvider:record.aiProvider||ref.provider,model:record.model||ref.model,updatedAt:now(),error:null};
 if(recoverable||incomplete)for(const f of next.analysis.figures){const manual=record.analysis?.figures?.find(old=>figureKey(old.number)===figureKey(f.number)&&old.geometryVerified==='manual');if(manual)Object.assign(f,manual);}
 const saved=await saveRecord(bucket,scope,next,record.storageETag?new Headers({'If-Match':record.storageETag}):undefined);return saved===null?await loadRecord(bucket,scope,record.id):next;
}

async function createPaper(request, env, bucket, scope, ctx={}) {
  const length = Number(request.headers.get('Content-Length'));
  const maxBytes=pdfUploadLimit(env);
  const sizeMessage='单篇 PDF 上限为 '+pdfUploadLabel(maxBytes)+'。';
  if (Number.isFinite(length) && length > maxBytes + PDF_FORM_OVERHEAD_BYTES) throw new ApiError(413, 'FILE_TOO_LARGE', sizeMessage);
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('multipart/form-data')) throw new ApiError(415, 'MULTIPART_REQUIRED', '请使用文件上传表单。');
  let form;
  try { form = await request.formData(); } catch { throw new ApiError(400, 'INVALID_FORM', '上传表单无法读取，请重新选择文件。'); }
  const analyze=form.get('analyze')!=='false';if(analyze&&!canUseAI(request,env))throw new ApiError(403,'AI_ADMIN_REQUIRED','当前付费 AI 解析仅管理员可用；PDF 可保存到个人工作区。');if(analyze)aiKey(env);
  const file = form.get('file');
  if (!file || typeof file.arrayBuffer !== 'function' || typeof file.name !== 'string') throw new ApiError(400, 'PDF_REQUIRED', '请选择 PDF 文件。');
  if (!/\.pdf$/i.test(file.name) || (file.type && !['application/pdf', 'application/octet-stream'].includes(file.type))) throw new ApiError(415, 'PDF_REQUIRED', '仅支持 PDF 文件。');
  if (!file.size || file.size > maxBytes) throw new ApiError(413, 'FILE_TOO_LARGE', file.size?sizeMessage:'请选择非空 PDF。');
  const requestId = String(form.get('requestId') || '').toLowerCase();
  if (!UUID.test(requestId)) throw new ApiError(400, 'INVALID_REQUEST_ID', '上传标识无效，请重新打开上传窗口。');
  if(await deletedTask(bucket,scope,requestId))throw new ApiError(410,'TASK_DELETED','此任务已删除，请先到已删除任务中恢复。');
  const pages = Number(form.get('pageCount'));
  if (!Number.isInteger(pages) || pages < 1 || pages > 100) throw new ApiError(400, 'INVALID_PAGE_COUNT', '自动解读支持 1–100 页的 PDF，请先拆分较长文档。');
  let metadata;try{metadata=uploadMetadata(form.get('metadata'),pages);}catch(error){throw new ApiError(400,'INVALID_UPLOAD_METADATA',error.message);}
  let analysisPacket;try{analysisPacket=validatePacket(form.get('analysisPacket'),pages);}catch(error){throw new ApiError(400,'INVALID_ANALYSIS_PACKET',error.message);}
  const filename = file.name.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 240);
  const titleInput = String(form.get('title') || '').trim().slice(0, 500);
  const tags = String(form.get('tags') || '').slice(0, 500).split(/[,，]/).map(s => s.trim().slice(0, 60)).filter(Boolean).slice(0, 20);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')) throw new ApiError(400, 'INVALID_PDF', '文件内容不是有效的 PDF。');
  const requestHash = await digest(bytes);
  let existing = await loadRecord(bucket, scope, requestId);
  if(existing&&existing.requestHash!==requestHash)throw new ApiError(409,'REQUEST_ID_CONFLICT','该上传标识已用于另一份文件，请重新选择文件。');
  if(existing&&analyze)existing=await linkReviewedRecord(bucket,scope,existing,env);
  if(existing&&((analyze&&existing.status!=='pending')||(!analyze&&existing.syncState!=='uploading')))return json(details(existing));
  let documentIdentity=existing?.documentIdentity;
  if(!existing){documentIdentity=await identifyUploadedPDF(bytes,requestHash,metadata.url);const duplicate=await checkPaperDuplicate(bucket,scope,documentIdentity,env);if(duplicate){const error=new ApiError(409,'DUPLICATE_PAPER',duplicateMessage(duplicate));error.details=duplicate;throw error;}const claim=await claimPaperIdentity(bucket,scope,documentIdentity,requestId);if(claim.duplicate){await releaseIdentityClaims(bucket,claim.claimed,requestId);const error=new ApiError(409,'DUPLICATE_PAPER',duplicateMessage(claim.duplicate));error.details=claim.duplicate;throw error;}}
  const timestamp=now();
  const record=existing||{id:requestId,title:titleInput||filename.replace(/\.pdf$/i,''),filename,tags,pages,status:analyze?'queued':'uploading',phase:'uploading',requestHash,documentIdentity,createdAt:timestamp,updatedAt:timestamp,error:null,analysis:null,responseId:null,metadata,unpublishedHeader:!!analysisPacket?.pages?.some(p=>p.pdfPage===1&&/Published\s+online:\s*x{2}\s+x{2}\s+x{4}/i.test(p.text)),syncState:'uploading',analysisMode:analysisPacket?'text-and-figure-pages':'original-pdf'};
  if(!existing){
    const claimed=await saveRecord(bucket,scope,record,new Headers({'If-None-Match':'*'}));
    if(claimed===null){const concurrent=await loadRecord(bucket,scope,requestId);if(!concurrent||concurrent.requestHash!==requestHash)throw new ApiError(409,'REQUEST_ID_CONFLICT','上传标识发生冲突，请重新打开上传窗口。');if(!analyze&&concurrent.syncState==='uploading')throw new ApiError(409,'UPLOAD_IN_PROGRESS','这份 PDF 正在同步，请稍后重试。');return json(details(concurrent));}
  }else if(analyze&&existing.status==='pending'){
    record.unpublishedHeader=!!analysisPacket?.pages?.some(p=>p.pdfPage===1&&/Published\s+online:\s*x{2}\s+x{2}\s+x{4}/i.test(p.text));record.status='processing';record.phase='starting';record.updatedAt=timestamp;record.analysisMode=analysisPacket?'text-and-figure-pages':'original-pdf';
    if(!existing.storageETag)throw new ApiError(503,'STORAGE_VERSION_UNAVAILABLE','暂时无法安全启动解读，请稍后重试。');
    const claimed=await saveRecord(bucket,scope,record,new Headers({'If-Match':existing.storageETag}));
    if(claimed===null)return json(details(await loadRecord(bucket,scope,requestId)));
  }
  try {
    if(!existing||existing.syncState==='uploading')await bucket.put(pdfKey(scope,record.id),bytes,{httpMetadata:{contentType:'application/pdf'}});
    record.syncState='synced';record.pdfAvailable=true;if(analysisPacket?.pages){const d=publicationDateFromText(analysisPacket.pages.map(p=>p.text).join('\n'));if(d)Object.assign(record,d);}
    if(analyze&&env.REVIEWED_LIBRARY_ANALYSES?.[record.requestHash]){record.status='pending';await saveRecord(bucket,scope,record);const linked=await linkReviewedRecord(bucket,scope,await loadRecord(bucket,scope,record.id),env);return json(details(linked),201);}
    if(!analyze){record.status='pending';record.phase='stored';record.updatedAt=now();record.error=null;await saveRecord(bucket,scope,record);return json(details(record),201);}
    record.status='processing';record.phase='preparing';record.submissionState='not-sent';record.updatedAt=now();
    await saveRecord(bucket,scope,record);
    const zhipu=providerName(env)==='zhipu';record.aiProvider=providerName(env);record.model=providerModel(env);
    if((zhipu||bytes.length>DEFAULT_PDF_UPLOAD_BYTES)&&!analysisPacket){try{analysisPacket=await prepareStoredPDF(bytes,pages);}catch{throw new ApiError(422,'PDF_PREPARATION_FAILED','原始 PDF 已保存。自动读取暂未成功，请从待解读文献重试。');}const d=publicationDateFromText(analysisPacket.pages.map(p=>p.text).join('\n'));if(d)Object.assign(record,d);record.analysisMode='cloud-text-and-images';record.preparation={version:2,mode:'cloud',completed:true};await saveRecord(bucket,scope,record);}
    record.phase='starting';record.submissionState='sending';record.updatedAt=now();await saveRecord(bucket,scope,record);
    const submit=async()=>{try{if(await deletedTask(bucket,scope,record.id))throw new ApiError(410,'TASK_DELETED','此任务已删除，未提交新的AI请求。');
    const figuresOnly=record.figureSupplementOnly===true;
    const schema=figuresOnly?{type:'object',additionalProperties:false,required:['figures'],properties:{figures:analysisSchema.properties.figures}}:analysisSchema;
    const instructions=figuresOnly?'只核对原文的主文图表。按提供的 schema 返回 figures，保留原编号、PDF 页码、原文图注与中文说明。没有可核实的图表就返回空数组；不得补写摘要或猜测。':ANALYSIS_INSTRUCTIONS;
    const rawResponse = await openai(env, zhipu?'/async/chat/completions':'/responses', zhipu?zhipuBody(analysisPacket,{pages,filename,instructions,schema,model:providerModel(env)}):{
      model: providerModel(env),
      background: true,
      reasoning: { effort: 'low' },
      max_output_tokens: 16000,
      instructions,
      input: [{ role: 'user', content: [{ type: 'input_text', text: `分析这份研究论文，PDF 总页数为 ${pages}，本地文件名仅供参考：${filename}。文献类型可能同时包含实验与计算。请按文件页码引用证据，标题使用中文译名，并保留英文原题与来源。` }, ...(analysisPacket?packetContent(analysisPacket):[{ type: 'input_file', filename, file_data: `data:application/pdf;base64,${base64(bytes)}`, detail: 'high' }])] }],
      text: { format: { type: 'json_schema', name: 'chemlens_paper_analysis', strict: true, schema } },
    },typeof ctx.waitUntil==='function'?25000:45000);
    const response=zhipu?normalizeZhipu(rawResponse):rawResponse;
    if (typeof response.id !== 'string' || !(zhipu?/^[A-Za-z0-9_-]{1,240}$/:/^resp_[A-Za-z0-9_-]{1,240}$/).test(response.id)) throw new ApiError(502, 'AI_INVALID_RESPONSE', '模型服务没有返回有效任务标识。');
    record.responseId = response.id; record.submissionState='acknowledged';record.phase = 'analyzing';
    await saveRecord(bucket,scope,record);
    acceptResponse(record, response);
    await saveRecord(bucket, scope, record);
    return json(details(record), record.status === 'completed' ? 201 : 202);
    }catch(error){const safe=error instanceof ApiError?error:new ApiError(503,'AI_START_UNCERTAIN','提交结果暂未确认，请先刷新进度。');if(['AI_RATE_LIMITED','AI_QUOTA_EXHAUSTED'].includes(safe.code))record.submissionState='not-sent';failRecord(record,safe.code,safe.message);try{await saveRecord(bucket,scope,record);}catch{}throw safe;}};
    if(typeof ctx.waitUntil==='function'){ctx.waitUntil(submit().catch(()=>{}));return json(details(record),202);}
    return await submit();
  } catch (error) {
    const safe = error instanceof ApiError ? error : new ApiError(503, 'STORAGE_ERROR', '保存云端文献失败，请稍后重试。');
    failRecord(record, safe.code, safe.message);
    try { await saveRecord(bucket, scope, record); } catch {}
    throw safe;
  }
}
async function inspectStoredUpload(bucket,scope,record){
 if(!record||record.responseId||!(record.status==='failed'||['queued','processing','uploading'].includes(record.status)&&Date.now()-Date.parse(record.updatedAt)>180000))return record;
 const pdf=bucket.head?await bucket.head(pdfKey(scope,record.id)):await bucket.get(pdfKey(scope,record.id));
 if(!pdf){if(record.error?.code==='PDF_UPLOAD_INCOMPLETE'&&record.pdfAvailable===false)return record;record.pdfAvailable=false;record.syncState='uploading';failRecord(record,'PDF_UPLOAD_INCOMPLETE','文献记录已保存，但原始PDF未上传完整。请补传同一份原PDF；补传不会启动AI或重复计费。');await saveRecord(bucket,scope,record);}
 else if(record.error?.code==='AI_START_UNCERTAIN'&&record.error.message!=='原PDF已保存，但旧任务未返回编号。请点击恢复AI解读，并逐篇确认重新启动；可能产生新的调用费用。'){record.error.message='原PDF已保存，但旧任务未返回编号。请点击恢复AI解读，并逐篇确认重新启动；可能产生新的调用费用。';await saveRecord(bucket,scope,record);}
 else if(record.pdfAvailable===false||record.error?.code==='PDF_UPLOAD_INCOMPLETE'){record.pdfAvailable=true;record.syncState='synced';record.status='pending';record.phase='stored';record.submissionState='not-sent';record.error=null;record.updatedAt=now();await saveRecord(bucket,scope,record);}
 return record;
}
async function restoreStoredPDF(request,bucket,scope,record,maxBytes){
 const sizeMessage='单篇 PDF 上限为 '+pdfUploadLabel(maxBytes)+'。';
 if(Number(request.headers.get('Content-Length'))>maxBytes)throw new ApiError(413,'FILE_TOO_LARGE',sizeMessage);
 if(!(request.headers.get('Content-Type')||'').startsWith('application/pdf'))throw new ApiError(415,'PDF_REQUIRED','请选择原始PDF文件。');
 const bytes=new Uint8Array(await request.arrayBuffer());if(bytes.length>maxBytes)throw new ApiError(413,'FILE_TOO_LARGE',sizeMessage);
 if(!bytes.length||!new TextDecoder('latin1').decode(bytes.slice(0,1024)).includes('%PDF-'))throw new ApiError(400,'INVALID_PDF','请补传有效的原始PDF。');
 if(await digest(bytes)!==record.requestHash)throw new ApiError(409,'PDF_SOURCE_MISMATCH','这不是最初上传的同一份PDF，请选择原文件。');
 await bucket.put(pdfKey(scope,record.id),bytes,{httpMetadata:{contentType:'application/pdf'},onlyIf:new Headers({'If-None-Match':'*'})});
 const latest=await loadRecord(bucket,scope,record.id);latest.pdfAvailable=true;latest.syncState='synced';
 if(latest.error?.code==='PDF_UPLOAD_INCOMPLETE'){latest.status='pending';latest.phase='stored';latest.submissionState='not-sent';latest.error=null;}
 latest.updatedAt=now();await saveRecord(bucket,scope,latest);return json(details(latest));
}
async function pollPaper(bucket, scope, record, env) {
  record=await inspectStoredUpload(bucket,scope,record);if(record.error?.code==='PDF_UPLOAD_INCOMPLETE')return record;
  record=await linkReviewedRecord(bucket,scope,record,env);
  if(record.status==='failed'&&record.error?.code==='AI_RESULT_INVALID'&&record.responseId&&(record.analysisValidationVersion||0)<3){record.status='processing';record.phase='revalidating';}
  if(record.phase==='revalidating'&&record.analysisDraft){acceptResponse(record,{status:'completed',output:[{type:'message',content:[{type:'output_text',text:record.analysisDraft}]}]});await saveRecord(bucket,scope,record);}
  if (['queued', 'processing'].includes(record.status) && record.responseId) {
    const taskEnv={...env,AI_PROVIDER:record.aiProvider||'openai'};const zhipu=providerName(taskEnv)==='zhipu';
    let rawResponse;try{rawResponse=await openai(taskEnv,(zhipu?'/async-result/':'/responses/')+encodeURIComponent(record.responseId));}catch(error){if(record.phase!=='revalidating')throw error;record.analysisValidationVersion=3;failRecord(record,'AI_RESULT_INVALID','原任务结果暂不可读取，可点击“恢复 AI 解读”使用已保存PDF重新解读。');await saveRecord(bucket,scope,record);return record;}const response=zhipu?normalizeZhipu(rawResponse):rawResponse;
    if (response.id !== record.responseId) throw new ApiError(502, 'AI_INVALID_RESPONSE', '模型任务查询结果不匹配。');
    if (!['queued', 'in_progress'].includes(response.status)) {
      acceptResponse(record, response);
        await saveRecord(bucket, scope, record);
    }
  } else if (['queued', 'processing'].includes(record.status) && Date.now() - Date.parse(record.updatedAt) > 180000) {
    failRecord(record, record.submissionState==='not-sent'?'AI_PREPARATION_INTERRUPTED':'AI_START_UNCERTAIN', record.submissionState==='not-sent'?'PDF已保存，原文准备过程被中断，尚未发起付费任务。可点击恢复AI解读。':'PDF已保存，但未收到模型任务编号。请先刷新进度；仍无结果时可选择重新提交已保存PDF，可能产生新的调用费用。');
    await saveRecord(bucket, scope, record);
  }
  if(sourceGeometryRevision(record)&&!record.sourceGeometryApplied){const latest=await loadRecord(bucket,scope,record.id);if(latest&&applySourceGeometry(latest)){latest.updatedAt=now();const saved=await saveRecord(bucket,scope,latest,new Headers({'If-Match':latest.storageETag}));return saved===null?await loadRecord(bucket,scope,record.id):latest;}}
  return record;
}

async function startFigureRepair(request,env,bucket,scope,record){
 if(!canUseAI(request,env))throw new ApiError(403,'AI_ADMIN_REQUIRED','图片勘误使用付费 AI，仅管理员可用。');aiKey(env);
 const length=Number(request.headers.get('Content-Length'));if(length>4*1024*1024)throw new ApiError(413,'REPAIR_TOO_LARGE','图片勘误证据包过大。');
 let input;try{input=await request.json();}catch{throw new ApiError(400,'REPAIR_INVALID','图片勘误请求格式无效。');}
 if(!UUID.test(input.requestId||'')||input.sourceSha256!==record.requestHash||typeof input.number!=='string'||input.number.length>60)throw new ApiError(400,'REPAIR_SOURCE_MISMATCH','原始 PDF 与勘误目标不匹配。');
 applySourceGeometry(record);
 const figure=record.analysis?.figures.find(f=>figureKey(f.number)===figureKey(input.number));if(!figure)throw new ApiError(404,'FIGURE_NOT_FOUND','未找到这张图的原始解读。');
 const tasks=record.figureRepairs||[];const existing=tasks.find(t=>t.id===input.requestId)||tasks.find(t=>t.status==='processing');if(existing)return json({...details(record),repair:existing},202);
 if(tasks.length>=50)throw new ApiError(409,'REPAIR_HISTORY_LIMIT','这篇文献的图片勘误历史已达到上限。');
 let packet;try{packet=validatePacket(JSON.stringify(input.packet),record.pages);}catch(error){throw new ApiError(400,'REPAIR_PACKET_INVALID',error.message);}
 if(!packet||packet.images.length>3||packet.pages.length>3)throw new ApiError(400,'REPAIR_PACKET_INVALID','每次图片勘误最多提供三个候选原始页面。');
 const task={id:input.requestId,number:figure.number,status:'processing',phase:'starting',createdAt:now(),updatedAt:now(),provider:providerName(env),model:providerModel(env),imagePages:packet.images.map(p=>p.pdfPage),anchors:packet.layout||[],before:{page:figure.page,bbox:figure.bbox},usage:null,responseId:null};record.figureRepairs=[...tasks,task];
 if(!record.storageETag)throw new ApiError(503,'STORAGE_VERSION_UNAVAILABLE','暂时无法安全启动图片勘误，请刷新后重试。');
 const claimed=await saveRecord(bucket,scope,record,new Headers({'If-Match':record.storageETag}));if(claimed===null){const current=await loadRecord(bucket,scope,record.id);return json({...details(current),repair:current.figureRepairs?.find(t=>t.status==='processing')||null},202);}
 try{
  const zhipu=task.provider==='zhipu',target=`目标图号：${figure.number}。原文件SHA256：${record.requestHash}。原记录图页：${figure.page}。只返回这一张图的定位。\n图注锚点：${JSON.stringify(packet.layout||[])}\n`;
  const schema={type:'object',properties:{number:{type:'string'},page:{type:'integer'},bbox:{anyOf:[{type:'null'},{type:'object',properties:{x:{type:'number'},y:{type:'number'},width:{type:'number'},height:{type:'number'}},required:['x','y','width','height'],additionalProperties:false}]},confidence:{type:'number'},reason:{type:'string'}},required:['number','page','bbox','confidence','reason'],additionalProperties:false};
  const body=zhipu?zhipuBody(packet,{pages:record.pages,filename:record.filename,instructions:REPAIR_INSTRUCTIONS+'\n'+target,schema,model:task.model}):{model:task.model,background:true,reasoning:{effort:'low'},max_output_tokens:1800,instructions:REPAIR_INSTRUCTIONS+'\n'+target,input:[{role:'user',content:packetContent(packet)}],text:{format:{type:'json_schema',name:'figure_geometry',strict:true,schema}}};
  if(zhipu)body.max_tokens=1800;
  const raw=await openai(env,zhipu?'/async/chat/completions':'/responses',body),response=zhipu?normalizeZhipu(raw):raw;
  if(typeof response.id!=='string'||!(zhipu?/^[A-Za-z0-9_-]{1,240}$/:/^resp_[A-Za-z0-9_-]{1,240}$/).test(response.id))throw new ApiError(502,'REPAIR_START_UNCERTAIN','图片勘误启动结果未确认，不会自动重复提交。');
  task.responseId=response.id;task.phase='locating';acceptRepair(record,task,response);await saveRecord(bucket,scope,record);return json({...details(record),repair:task},202);
 }catch(error){task.status='failed';task.updatedAt=now();task.error='图片勘误启动未完成；为避免重复计费，不自动重复提交。';await saveRecord(bucket,scope,record);throw error;}
}
function acceptRepair(record,task,response){
 if(response.usage&&['input_tokens','output_tokens','total_tokens'].every(k=>Number.isSafeInteger(response.usage[k])&&response.usage[k]>=0))task.usage={inputTokens:response.usage.input_tokens,outputTokens:response.usage.output_tokens,totalTokens:response.usage.total_tokens};
 if(['queued','in_progress'].includes(response.status))return;
 task.updatedAt=now();task.phase='finished';
 if(response.status!=='completed'){task.status='failed';task.error='定位任务未完成，保留原截图。';return;}
 try{const text=(response.output||[]).flatMap(i=>i.content||[]).filter(c=>c.type==='output_text').map(c=>c.text||'').join('');if(text.length>20000)throw new Error();const result=validateRepairResult(JSON.parse(text),task);task.result=result;
 if(!result.accepted){task.status='needs_review';task.error='AI 未能可靠确认完整主图，已保留原截图；可在 PDF 中手动框选。';return;}
 const f=record.analysis.figures.find(f=>figureKey(f.number)===figureKey(task.number));if(!f)throw new Error();Object.assign(f,{page:result.page,bbox:result.bbox,geometryVerified:"ai"});record.geometryRevision=task.id;record.updatedAt=now();task.status='completed';
 }catch{task.status='failed';task.error='AI 返回的图号、页码或图框未通过检查，保留原截图。';}
}
async function pollFigureRepair(env,bucket,scope,record,id){const task=record.figureRepairs?.find(t=>t.id===id);if(!task)throw new ApiError(404,'REPAIR_NOT_FOUND','未找到这次图片勘误。');
 if(task.status==='processing'&&task.responseId){const taskEnv={...env,AI_PROVIDER:task.provider},zhipu=task.provider==='zhipu';const raw=await openai(taskEnv,(zhipu?'/async-result/':'/responses/')+encodeURIComponent(task.responseId)),response=zhipu?normalizeZhipu(raw):raw;if(response.id!==task.responseId)throw new ApiError(502,'AI_INVALID_RESPONSE','定位任务查询结果不匹配。');if(!['queued','in_progress'].includes(response.status)){acceptRepair(record,task,response);await saveRecord(bucket,scope,record);}}
 else if(task.status==='processing'&&Date.now()-Date.parse(task.updatedAt)>180000){task.status='failed';task.error='定位任务启动未确认，不会自动重复提交。';await saveRecord(bucket,scope,record);}
 return json({...details(record),repair:task});
}

async function saveManualCrop(request,bucket,scope,record){
 const length=Number(request.headers.get('Content-Length'));if(length>12000)throw new ApiError(413,'MANUAL_CROP_TOO_LARGE','手动裁剪请求过大。');let input;try{input=await request.json();}catch{throw new ApiError(400,'MANUAL_CROP_INVALID','手动裁剪请求格式无效。');}
 if(!UUID.test(input.requestId||''))throw new ApiError(400,'INVALID_REQUEST_ID','手动勘误标识无效。');
 let crop;try{crop=manualCropInput(input,record);}catch(error){throw new ApiError(400,'MANUAL_CROP_INVALID',error.message);}
 if(record.manualCropHistory?.some(t=>t.id===input.requestId))return json(details(record));
 if(record.figureRepairs?.some(t=>t.status==='processing'))throw new ApiError(409,'FIGURE_REPAIR_RUNNING','这篇文献正在进行 AI 勘误，完成后可以手动替换。');
 if((record.manualCropHistory||[]).length>=100)throw new ApiError(409,'MANUAL_CROP_HISTORY_LIMIT','这篇文献的手动勘误记录已达到上限。');
 applySourceGeometry(record);const f=record.analysis?.figures.find(f=>figureKey(f.number)===figureKey(crop.number));if(!f)throw new ApiError(404,'FIGURE_NOT_FOUND','未找到这张图的云端解读。');
 const previous={page:f.page,bbox:f.bbox};Object.assign(f,{page:crop.page,bbox:crop.bbox,geometryVerified:'manual',geometryUpdatedAt:now()});delete record.reviewedPaperId;record.geometryRevision=input.requestId;record.updatedAt=now();record.manualCropHistory=[...(record.manualCropHistory||[]),{id:input.requestId,number:f.number,page:crop.page,bbox:crop.bbox,previous,at:record.updatedAt,method:'manual'}];
 if(!record.storageETag)throw new ApiError(503,'STORAGE_VERSION_UNAVAILABLE','暂时无法安全保存手动裁剪，请刷新后重试。');const saved=await saveRecord(bucket,scope,record,new Headers({'If-Match':record.storageETag}));if(saved===null)throw new ApiError(409,'MANUAL_CROP_CONFLICT','文献刚刚被其他操作更新，请重新检查后保存。');return json(details(record));
}

export async function handleApi(request, env = {}, ctx = {}) {

  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) return null;
  if(url.pathname==='/api/figure-ratings')return await handleFigureRatings(request,env,await signedInScope(request));
  try {
    if (url.pathname === '/api/status') {
      if (request.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', '该接口仅支持 GET。');
      const scope = await signedInScope(request);
      return json({ online: true, storageEnabled: !!env.BUCKET && ['get', 'put', 'list'].every(method => typeof env.BUCKET[method] === 'function'), aiEnabled: providerConfigured(env)&&canUseAI(request,env),...(env.CHEMLENS_AI_OWNER_ONLY==='1'&&!canUseAI(request,env)?{aiRestricted:true}:{}), ...(providerName(env)==='zhipu'?{aiProvider:'zhipu',automaticPDFPreparation:true}:{}), model: providerModel(env), maxUploadBytes: pdfUploadLimit(env), authRequired: true, authenticated: !!scope, userStorageKey: scope, workspaceAuth: scope ? 'signed-in' : 'sign-in-required', signInUrl: '/signin-with-chatgpt?return_to=%2F', canImportLegacy: canImportLegacy(request, env, scope), isCatalogAdmin: isCatalogAdmin(request, env), privateLibrary: env.CHEMLENS_PRIVATE_LIBRARY === '1' });
    }
    if(url.pathname==='/api/library-bibliography'&&request.method==='GET'){if(env.CHEMLENS_PRIVATE_LIBRARY==='1')await scopeFor(request);return json({records:env.LIBRARY_BIBLIOGRAPHY||[]});}
    if(url.pathname==='/api/owner-library'){await scopeFor(request);if(!isCatalogOwner(request,env))throw new ApiError(403,'OWNER_REQUIRED','仅网站所有者可读取这份个人记录。');if(request.method!=='GET')throw new ApiError(405,'METHOD_NOT_ALLOWED','该接口仅支持 GET。');const data=env.OWNER_LIBRARY_DATA||{papers:[],notes:[]},scope=await scopeFor(request);const events=[...(data.events||[]),...await readFigureQAUsage(env.BUCKET,scope),...await readDiscoveryUsage(env.BUCKET,scope)];return json({...data,...(events.length||data.events?{events}:{})});}
    const moderation=await handleSubmissions(request,env,{publicPaper});if(moderation)return moderation;
    const scope = await scopeFor(request);
    originCheck(request);
    if(url.pathname==='/api/research-direction'){
      const bucket=storage(env),path='private/'+scope+'/daily-discovery/settings.json';
      if(request.method==='GET'){const obj=await bucket.get(path);return json({profile:obj?(await obj.json()).profile||'':''});}
      if(request.method!=='PUT')return json({error:{message:'仅支持读取或保存研究方向。'}},405);
      const v=await request.json();if(typeof v.profile!=='string'||v.profile.trim().length<10||v.profile.length>2000)return json({error:{message:'请填写 10–2000 字的研究方向。'}},400);
      for(let n=0;n<5;n++){const old=await bucket.get(path),settings=old?await old.json():{enabled:true};
       if(await bucket.put(path,JSON.stringify({...settings,profile:v.profile.trim()}),{onlyIf:new Headers(old?{'If-Match':old.httpEtag||old.etag}:{'If-None-Match':'*'})})!==null)return json({saved:true,profile:v.profile.trim()});
      }return json({error:{message:'设置同时更新，请重新保存。'}},409);
    }
    if(url.pathname==='/api/library-search')return await handleLibrarySearch(request,env,{
      allowed:canUseAI(request,env),call:(path,body)=>openai(env,path,body,30000),
    });
    if (url.pathname === '/api/wechat/copy') {
      return await handleWechatCopy(request, env, {allowed: canUseAI(request, env),
        call: (path, body) => openai(env, path, body, 30000)});
    }
    const pipelineInvoke=(path,body)=>{const h=new Headers(request.headers);h.delete('Content-Length');h.set('Content-Type','application/json');return handleApi(new Request(new URL(path,request.url),{method:body===null?'GET':'POST',headers:h,...(body===null?{}:{body:JSON.stringify(body)})}),env,ctx);};
    const advanceOA=()=>stepOAPipeline(bucket,scope,env,{invoke:pipelineInvoke});
    const bucket = storage(env);
    if(url.pathname.startsWith('/api/report-editions/'))return await handleEdition(request,env,bucket,scope,{owner:isCatalogOwner(request,env),allowed:canUseAI(request,env),call:(path,body)=>openai(env,path,body,55000)});
    if(url.pathname==='/api/paper-affiliations')return await handlePaperAffiliations(request,env,bucket,scope,{
      allowed:canUseAI(request,env),call:(path,body)=>openai(env,path,body,28000),
    });
    if(url.pathname==='/api/reading-lists')return await handleReadingLists(request,bucket,scope);
    if(url.pathname==='/api/figure-visibility')return await handleFigureVisibility(request,bucket,scope);
    if(['/api/workspace-backup','/api/workspace-backup/records','/api/workspace-backup/file','/api/workspace-backup/check-papers','/api/workspace-snapshot'].includes(url.pathname))return await handleWorkspaceBackup(request,bucket,scope,env);
    const taskResponse=await handleTaskDeletion(request,bucket,scope,{load:id=>loadRecord(bucket,scope,id),serialize:publicPaper});if(taskResponse)return taskResponse;
    const taskTarget=/^\/api\/papers\/([0-9a-f-]+)(?:\/(.*))?$/.exec(url.pathname);if(taskTarget&&taskTarget[2]!=='pdf'&&UUID.test(taskTarget[1])&&await deletedTask(bucket,scope,taskTarget[1]))throw new ApiError(410,'TASK_DELETED','此任务已删除，可在已删除任务中恢复。');
    if(['/api/reference-access','/api/reference-import'].includes(url.pathname))return await handleReferenceImport(request,env,{importPDF:async({bytes,pages,doi,title,requestId,analyze})=>{const form=new FormData();form.append('file',new File([bytes],doi.replace(/[^a-zA-Z0-9._-]/g,'_')+'.pdf',{type:'application/pdf'}));for(const [k,v]of Object.entries({title:title||doi,pageCount:pages,requestId,analyze:String(analyze),tags:'',metadata:JSON.stringify({url:'https://doi.org/'+doi})}))form.append(k,String(v));const headers=new Headers(request.headers);headers.delete('Content-Type');headers.delete('Content-Length');const imported=await createPaper(new Request(new URL('/api/papers',request.url),{method:'POST',headers,body:form}),env,bucket,scope,ctx);if(imported.ok&&!isCatalogOwner(request,env)){const d=await imported.clone().json(),r=await loadRecord(bucket,scope,d.paper.id);if(r)await registerSubmission(bucket,scope,r,request,env);}return imported;}});
    if(['/api/figure-purposes','/api/discovery/feedback'].includes(url.pathname))return await handleResearchPreferences(request,bucket,scope);
    if(url.pathname==='/api/paper-bibliography')return await handleBibliography(request,env,bucket,scope);
    if(url.pathname==='/api/workspace-health'){if(!isCatalogOwner(request,env))throw new ApiError(403,'OWNER_REQUIRED','仅网站所有者可读取后台诊断。');return json(await workspaceHealth(bucket,scope));}
    if(url.pathname.startsWith('/api/wechat/'))return await handleWechat(request,env,bucket,scope);
    if(/^\/api\/discovery\/trends(?:\/(?:start|analysis))?$/u.test(url.pathname))return await handleDiscoveryTrends(request,env,bucket,{
      scope,allowAI:canUseAI(request,env),call:(path,body)=>openai(env,path,body,45000),
    });
    const reportAnalysisPath=/^\/api\/discovery\/reports\/([0-9a-f-]+)\/analysis$/i.exec(url.pathname);
    if(reportAnalysisPath)return await handleReportAnalysis(request,env,bucket,scope,reportAnalysisPath[1],{
      allowed:canUseAI(request,env),call:(path,body)=>openai(env,path,body,45000),
    });
    if(url.pathname==='/api/discovery/reports'||url.pathname.startsWith('/api/discovery/reports/'))return await handleSearchReports(request,bucket,scope);
    if(['/api/discovery/entries','/api/discovery/session','/api/paper-publications','/api/paper-titles','/api/palette-ratings'].includes(url.pathname))return await handleWorkspaceRecords(request,bucket,scope,env);
    if(url.pathname==='/api/oa-pipeline'||url.pathname==='/api/oa-pipeline/step'){
     if(!canUseAI(request,env))throw new ApiError(403,'AI_ADMIN_REQUIRED','OA自动入库与解读仅管理员可运行。');
     if(request.method==='GET'){const rows=await oaPipelineRows(bucket,scope);return json({...oaPipelineSummary(rows),items:rows.map(({key,etag,...p})=>p)});}
     if(request.method!=='POST')throw new ApiError(405,'METHOD_NOT_ALLOWED','请使用POST接续OA转存。');
     const marker=`private/${scope}/oa-pipeline-backfilled.json`;if(!await bucket.get(marker)){let cursor;do{const list=await bucket.list({prefix:`private/${scope}/discovery-entries/`,limit:1000,...(cursor?{cursor}:{})});for(let i=0;i<list.objects.length;i+=10)await enqueueOAPapers(bucket,scope,(await Promise.all(list.objects.slice(i,i+10).map(async o=>(await bucket.get(o.key))?.json()))).filter(Boolean));cursor=list.truncated?list.cursor:null;}while(cursor);await bucket.put(marker,JSON.stringify({at:now()}));}
     return json(await advanceOA());
    }
    if(url.pathname.startsWith('/api/discovery/daily/')){const r=await handleDailyDiscovery(request,env,bucket,scope,{allowed:canUseAI(request,env),call:(path,body)=>openai(env,path,body)});if(request.method==='POST'&&r.ok&&canUseAI(request,env)){const d=await r.clone().json();if(d.job){d.pipeline=await advanceOA();if(d.job.status==='completed'&&d.pipeline.pending)d.job={...d.job,status:'running',currentJournal:'OA自动入库与解读',pipelinePending:d.pipeline.pending};return json(d,r.status);}}return r;}
    if(url.pathname.startsWith('/api/discovery/')){const r=await handlePaperDiscovery(request,env,bucket,scope,{allowed:canUseAI(request,env),call:(path,body)=>openai(env,path,body)});if(['/api/discovery/score','/api/discovery/add'].includes(url.pathname)&&r.ok&&typeof ctx.waitUntil==='function'){const d=await r.clone().json();if(d.entries?.some(p=>p.score>8))ctx.waitUntil(advanceOA().catch(()=>{}));}return r;}
    if(url.pathname==='/api/figure-qa')return await handleFigureQA(request,env,bucket,scope,{allowed:canUseAI(request,env),call:(path,body)=>openai(env,path,body)});
    if(url.pathname==='/api/papers/check-duplicate'){if(request.method!=='POST')throw new ApiError(405,'METHOD_NOT_ALLOWED','请使用POST核对文献。');let input;try{const raw=await request.text();if(raw.length>24000)throw Error();input=JSON.parse(raw);}catch{throw new ApiError(400,'INVALID_IDENTITY','查重信息无效。');}const identity=paperIdentity({documentIdentity:input});if(!/^[a-f0-9]{64}$/.test(identity.sha256)||identity.contentHash&&!/^[a-f0-9]{64}$/.test(identity.contentHash))throw new ApiError(400,'INVALID_IDENTITY','文件指纹无效。');const duplicate=await checkPaperDuplicate(bucket,scope,identity,env);if(duplicate){const error=new ApiError(409,'DUPLICATE_PAPER',duplicateMessage(duplicate));error.details=duplicate;throw error;}return json({duplicate:false});}
    if (url.pathname === '/api/papers' && request.method === 'POST'){const response=await createPaper(request,env,bucket,scope,ctx);if(response.ok&&!isCatalogOwner(request,env)){const data=await response.clone().json(),record=await loadRecord(bucket,scope,data.paper.id);if(record){const item=await registerSubmission(bucket,scope,record,request,env);if(item)data.paper.submissionStatus=item.status;}return json(data,response.status);}return response;}
    if (url.pathname === '/api/papers' && request.method === 'GET') {
      const cursor = url.searchParams.get('cursor');
      if (cursor && cursor.length > 2048) throw new ApiError(400, 'INVALID_CURSOR', '分页标识无效。');
      const listed = await bucket.list({ prefix: `private/${scope}/papers/`, limit: 100, ...(cursor ? { cursor } : {}) });
      const taskMarkers=await deletedTasks(bucket,scope),records = [];
      for (let i = 0; i < listed.objects.length; i += 10) {
        records.push(...await Promise.all(listed.objects.slice(i, i + 10).map(async obj => { const data=await bucket.get(obj.key);if(!data)return null;const record=JSON.parse(await data.text());Object.defineProperty(record,'storageETag',{value:data.httpEtag||data.etag,enumerable:false});if(taskMarkers.has(record.id))return {...record,taskDeletedAt:taskMarkers.get(record.id).deletedAt};const linked=await inspectStoredUpload(bucket,scope,await linkReviewedRecord(bucket,scope,record,env)),submission=await registerSubmission(bucket,scope,linked,request,env);if(submission)linked.submissionStatus=submission.status;return linked; })));
      }
      return json({ papers: records.filter(record=>record&&(record.syncState!=='uploading'||record.status==='failed')).map(publicPaper).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), nextCursor: listed.truncated ? listed.cursor : null });
    }
    const captionMatch=/^\/api\/papers\/([0-9a-f-]+)\/caption-translations$/.exec(url.pathname);
    if(captionMatch){if(request.method!=='POST')throw new ApiError(405,'METHOD_NOT_ALLOWED','请使用POST补译图注。');if(!UUID.test(captionMatch[1]))throw new ApiError(400,'INVALID_PAPER_ID','文献标识无效。');if(!canUseAI(request,env))throw new ApiError(403,'AI_ADMIN_REQUIRED','付费图注补译仅管理员可用。');aiKey(env);let input;try{input=await request.json();}catch{throw new ApiError(400,'INVALID_INPUT','图注补译请求无效。');}if(!UUID.test(input.requestId||''))throw new ApiError(400,'INVALID_REQUEST_ID','补译标识无效。');const record=await loadRecord(bucket,scope,captionMatch[1]);if(!record)throw new ApiError(404,'PAPER_NOT_FOUND','未找到这篇个人文献。');if(record.status!=='completed'||!record.analysis)throw new ApiError(409,'ANALYSIS_REQUIRED','请先完成论文解读。');const translated=await translateCaptionRecord(record,{env,requestId:input.requestId,save:(data,condition)=>saveRecord(bucket,scope,data,condition),load:()=>loadRecord(bucket,scope,record.id),call:(path,body)=>openai(env,path,body)});return json(details(translated));}
    const analyzeMatch=/^\/api\/papers\/([0-9a-f-]+)\/analyze$/.exec(url.pathname);
    if(analyzeMatch){
      if(request.method!=='POST')throw new ApiError(405,'METHOD_NOT_ALLOWED','请使用POST启动解读。');
      if(!UUID.test(analyzeMatch[1]))throw new ApiError(400,'INVALID_PAPER_ID','文献标识无效。');
      if(!canUseAI(request,env))throw new ApiError(403,'AI_ADMIN_REQUIRED','当前付费AI解析仅管理员可用。');
      let record=await loadRecord(bucket,scope,analyzeMatch[1]);
      if(!record)throw new ApiError(404,'PAPER_NOT_FOUND','未找到这篇个人文献。');
      record=await pollPaper(bucket,scope,record,env);
      let input;try{input=await request.json()||{};}catch{input={};}
      if(record.error?.code==='AI_START_UNCERTAIN'&&!record.responseId&&input.restartUnconfirmed!==true)
        throw new ApiError(409,'RESTART_CONFIRMATION_REQUIRED','原任务提交结果未知，重新提交可能产生新的调用费用，请选择重新提交已保存PDF。');
      const wantsSupplement=input.supplementMissingFigures===true;
      const retry=()=>!wantsSupplement&&canRetryAnalysis(record,{allowUnconfirmed:input.restartUnconfirmed===true});
      const supplement=()=>wantsSupplement&&(!record.missingFigureSupplementAt||(record.status==='failed'&&record.error?.code!=='AI_START_UNCERTAIN'&&(record.analysisAttempts?.length||0)<10))&&!record.analysis?.figures?.length&&
        (record.status==='completed'||record.status==='failed'&&record.analysis);
      if((!wantsSupplement&&record.status==='pending')||retry()||supplement()){
        const duplicate=await checkAnalysisDuplicate(bucket,scope,record,env);
        if(duplicate){const error=new ApiError(409,'DUPLICATE_PAPER',duplicateMessage(duplicate));error.details=duplicate;throw error;}
      }else return json(details(record));
      const pdf=await bucket.get(pdfKey(scope,record.id));
      if(!pdf)throw new ApiError(404,'PDF_NOT_FOUND','原始PDF暂不可用。');
      let packet;
      try{packet=validatePacket(input.analysisPacket?JSON.stringify(input.analysisPacket):null,record.pages);}
      catch(error){throw new ApiError(400,'INVALID_ANALYSIS_PACKET',error.message);}
      if(retry()||supplement()){
        aiKey(env);
        record=await loadRecord(bucket,scope,record.id);
        if(!record)throw new ApiError(404,'PAPER_NOT_FOUND','未找到这篇个人文献。');
        const missing=supplement();
        if(!retry()&&!missing)return json(details(record));
        const next={...record,analysisAttempts:[...(record.analysisAttempts||[]),{
          id:record.responseId||record.updatedAt,at:record.updatedAt,model:record.model,status:record.status,error:record.error,usage:record.usage||null,
        }],status:'pending',phase:'stored',responseId:null,analysisDraft:null,analysis:missing?record.analysis:null,
          usage:null,error:null,updatedAt:now(),...(missing?{figureSupplementOnly:true,missingFigureSupplementAt:now()}:{})};
        if(await saveRecord(bucket,scope,next,new Headers({'If-Match':record.storageETag}))===null)
          return json(details(await loadRecord(bucket,scope,record.id)));
        record=await loadRecord(bucket,scope,record.id);
      }
      if(record.status!=='pending')return json(details(record));
      const data=new FormData();
      data.append('file',new Blob([await pdf.arrayBuffer()],{type:'application/pdf'}),record.filename);
      for(const [key,value] of Object.entries({title:record.title,pageCount:record.pages,requestId:record.id,analyze:'true',tags:(record.tags||[]).join(', ')}))
        data.append(key,String(value));
      if(record.metadata)data.append('metadata',JSON.stringify(record.metadata));
      if(packet)data.append('analysisPacket',JSON.stringify(packet));
      const headers=new Headers(request.headers);headers.delete('Content-Type');headers.delete('Content-Length');
      return await createPaper(new Request(new URL('/api/papers',request.url),{method:'POST',headers,body:data}),env,bucket,scope,ctx);
    }
    const manualMatch=/^\/api\/papers\/([0-9a-f-]+)\/manual-crop$/.exec(url.pathname);
    if(manualMatch){if(!UUID.test(manualMatch[1]))throw new ApiError(400,'INVALID_PAPER_ID','文献标识无效。');if(request.method!=='POST')throw new ApiError(405,'METHOD_NOT_ALLOWED','手动裁剪仅支持 POST。');const record=await loadRecord(bucket,scope,manualMatch[1]);if(!record)throw new ApiError(404,'PAPER_NOT_FOUND','未找到这篇个人文献。');return await saveManualCrop(request,bucket,scope,record);}
    const repairMatch=/^\/api\/papers\/([0-9a-f-]+)\/figure-repairs(?:\/([0-9a-f-]+))?$/.exec(url.pathname);
    if(repairMatch){if(!UUID.test(repairMatch[1])||repairMatch[2]&&!UUID.test(repairMatch[2]))throw new ApiError(400,'INVALID_REQUEST_ID','勘误标识无效。');const record=await loadRecord(bucket,scope,repairMatch[1]);if(!record)throw new ApiError(404,'PAPER_NOT_FOUND','未找到这篇个人文献。');if(request.method==='POST'&&!repairMatch[2])return await startFigureRepair(request,env,bucket,scope,record);if(request.method==='GET'&&repairMatch[2])return await pollFigureRepair(env,bucket,scope,record,repairMatch[2]);throw new ApiError(405,'METHOD_NOT_ALLOWED','该勘误接口不支持此操作。');}
    const match = /^\/api\/papers\/([0-9a-f-]+)(\/pdf)?$/.exec(url.pathname);
    if(match&&match[2]&&request.method==='PUT'){if(!UUID.test(match[1]))throw new ApiError(400,'INVALID_PAPER_ID','文献标识无效。');const record=await loadRecord(bucket,scope,match[1]);if(!record)throw new ApiError(404,'PAPER_NOT_FOUND','未找到这篇个人文献。');return await restoreStoredPDF(request,bucket,scope,await inspectStoredUpload(bucket,scope,record),pdfUploadLimit(env));}
    if (match && request.method === 'GET') {
      const id = match[1];
      if (!UUID.test(id)) throw new ApiError(400, 'INVALID_PAPER_ID', '文献标识无效。');
      const record = await loadRecord(bucket, scope, id);
      if (!record) throw new ApiError(404, 'PAPER_NOT_FOUND', '未找到这篇文献，或你没有访问权限。');
      if (match[2]) {
        const pdf = await bucket.get(pdfKey(scope, id));
        if (!pdf) throw new ApiError(404, 'PDF_NOT_FOUND', '原始 PDF 暂不可用。');
        const p=publicPaper(record),title=await savedPaperDisplayTitle(bucket,scope,p);return new Response(pdf.body, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(paperPDFDownloadName({...p,...(title?{displayTitle:title,displayTitleEdited:true}:{})}))}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
      }
      return json(details(await pollPaper(bucket, scope, record, env)));
    }
    if (url.pathname === '/api/papers' || match) throw new ApiError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作。');
    throw new ApiError(404, 'API_NOT_FOUND', '未找到该接口。');
  } catch (error) {
    const safe = error instanceof ApiError ? error : new ApiError(500, 'INTERNAL_ERROR', '服务暂时无法完成操作，请稍后重试。');
    return json({ error: { code: safe.code, message: safe.message,...(safe.details?{details:safe.details}:{}) } }, safe.status, safe.status === 405 ? { Allow: request.method === 'GET' ? 'POST' : 'GET' } : {});
  }
}
