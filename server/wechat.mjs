import {WECHAT_TITLE_LIMIT,WECHAT_DIGEST_LIMIT} from '../wechat-copy.js';
import {normalizeDOI} from '../paper-identity.js';
import {savePaperPublication} from './workspace-records.mjs';
import {runWechatImport} from './wechat-import.mjs';
import {articleHTML,articleImageType} from '../article-export.js';
import {wechatBodySize} from '../wechat-preflight.js';
import {handleWechatManuscript} from './wechat-manuscripts.mjs';
import {handleWechatReconciliation} from './wechat-reconciliation.mjs';
const reply=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}}),enc=new TextEncoder(),text=(v,n)=>typeof v==='string'&&[...v].length<=n?v.trim():null;
const hash=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
const b64=b=>{let s='';for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode(...b.subarray(i,i+32768));return btoa(s);},bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function key(env){if(typeof env.WECHAT_SETTINGS_KEY!=='string'||env.WECHAT_SETTINGS_KEY.length<32)throw Error('公众号加密存储尚未配置。');return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',enc.encode(env.WECHAT_SETTINGS_KEY)),{name:'AES-GCM'},false,['encrypt','decrypt']);}
export async function encryptWechat(value,env,scope){const iv=crypto.getRandomValues(new Uint8Array(12)),data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(scope)},await key(env),enc.encode(JSON.stringify(value)));return {version:1,iv:b64(iv),data:b64(new Uint8Array(data))};}
export async function decryptWechat(value,env,scope){return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(value.iv),additionalData:enc.encode(scope)},await key(env),bytes(value.data))));}
const read=async(b,k)=>{const o=await b.get(k);return o?await o.json():null;},put=(b,k,v,onlyIf)=>b.put(k,JSON.stringify(v),{httpMetadata:{contentType:'application/json'},...(onlyIf?{onlyIf}:{})});
function wxError(code,detail=''){const ip=Number(code)===40164?String(detail).match(/invalid ip\s+([0-9a-fA-F:.]+)/)?.[1]:'';if(ip)return `微信错误40164：请在公众号开发设置的IP白名单中加入服务器出口IP ${ip}，然后重试。边缘服务器出口可能变化，长期使用可配置固定出口。`;return ({40013:'AppID 无效，请检查公众号配置。',40125:'AppSecret 无效，请重新填写。',40164:'微信要求配置调用IP白名单，请在公众号开发设置中确认。',48001:'该公众号尚无此接口权限，请检查草稿和素材接口权限。',40001:'微信凭据已失效，请重新测试公众号连接。',42001:'微信凭据已过期，请重新测试连接。',45009:'微信接口调用频率已达上限，请稍后重试。'})[code]||`微信接口未完成请求（${Number(code)||'网络错误'}）。`;}
async function wx(fetcher,path,token,options={}){const u=new URL('https://api.weixin.qq.com/cgi-bin/'+path);if(token)u.searchParams.set('access_token',token);let r;try{r=await fetcher(u,{...options,redirect:'manual',signal:AbortSignal.timeout(25000)});}catch{throw Error('微信接口连接暂未返回，请稍后继续或核对草稿箱。');}if(r.status>=300&&r.status<400)throw Error('微信接口发生异常跳转，已停止请求。');const d=await r.json().catch(()=>null);if(!r.ok||!d||Number(d.errcode)){const e=Error(wxError(d?.errcode,d?.errmsg));e.wechatCode=Number(d?.errcode)||0;throw e;}return d;}
async function accessToken(fetcher,config){const d=await wx(fetcher,'stable_token','',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({grant_type:'client_credential',appid:config.appid,secret:config.secret,force_refresh:false})});if(typeof d.access_token!=='string'||d.access_token.length>2048)throw Error('微信未返回有效凭据。');return d.access_token;}
function image(value,max){const m=typeof value==='string'&&/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);if(!m||m[2].length>Math.ceil(max/3)*4+4)throw Error('图片格式或大小不符合微信要求。');const b=bytes(m[2]);if(!b.length||b.length>max||articleImageType(b)!==m[1])throw Error('图片内容无效。');return {bytes:b,type:m[1]};}
export function wechatDraftInput(v){
 if(!v||!/^\w{8}-\w{4}-\w{4}-\w{4}-\w{12}$/.test(v.requestId||''))throw Error('草稿请求标识无效。');const title=text(v.title,WECHAT_TITLE_LIMIT),digest=text(v.digest,WECHAT_DIGEST_LIMIT),author=text(v.author||'',16);if(!title||digest===null||author===null)throw Error(`请填写 ${WECHAT_TITLE_LIMIT} 字以内标题、${WECHAT_DIGEST_LIMIT} 字以内摘要和 16 字以内作者。`);
 const paper=v.paper===undefined?null:{paperId:text(v.paper?.paperId,160),doi:normalizeDOI(v.paper?.doi)};
 if(paper&&!paper.paperId)throw Error('文献编号无效。');
 let sourceURL='';
 if(v.sourceURL){const u=new URL(v.sourceURL);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.href.length>1024)throw Error('阅读原文链接无效。');sourceURL=u.href;}
 if(!Array.isArray(v.images)||v.images.length>40||!Array.isArray(v.blocks)||v.blocks.length>600)throw Error('文章内容过大。');let total=0;const names=new Set(),images=v.images.map(x=>{if(!/^[a-zA-Z0-9_-]{1,80}$/.test(x.id)||names.has(x.id))throw Error('文章图片标识无效。');names.add(x.id);const data=image(x.dataURL,1024*1024-1);total+=data.bytes.length;return {id:x.id,...data};});if(total>15*1024*1024)throw Error('文章图片合计超过15 MiB，请减少图片。');
 const cover=image(v.cover,2*1024*1024),blocks=v.blocks.map(b=>{if(!b||!['heading','original-title','paragraph','label','link','list','image','divider'].includes(b.type))throw Error('文章段落格式无效。');if(b.type==='image'){if(!names.has(b.url))throw Error('正文存在未上传图片。');return {type:'image',url:b.url,text:text(b.text||'',500)||''};}if(b.type==='list'){if(!Array.isArray(b.items)||b.items.length>100||b.items.some(x=>text(x,5000)===null))throw Error('列表内容无效。');return {type:'list',items:b.items};}if(b.type==='divider')return {type:'divider'};if(b.type==='label'){const label=text(b.label||'',160),value=text(b.text||'',20000);if(label===null||value===null)throw Error('说明段落过长。');return {type:'label',label,text:value};}if(b.type==='link'){let u;try{u=new URL(b.url);}catch{throw Error('正文链接无效。');}if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.href.length>3000)throw Error('正文链接无效。');return {type:'link',url:u.href,text:text(b.text||'',500)||''};}const t=text(b.text||'',20000);if(t===null||b.type==='heading'&&![1,2,3].includes(b.level))throw Error('正文段落过长。');return {type:b.type,text:t,...(b.type==='heading'?{level:b.level}:b.type==='original-title'?{language:b.language==='en'?'en':'zh'}:{})};});return {requestId:v.requestId,title,digest,author,images,cover,blocks,paper,sourceURL};
}
export function wechatContent(blocks){const h=articleHTML(blocks);if(wechatBodySize(h).tooLong)throw Error('排版后正文超过微信草稿限制，请减少图表或精简正文后重新导入。');return h;}
export async function handleWechat(request,env,bucket,scope,{fetcher=fetch}={}){
 const url=new URL(request.url),action=url.pathname.split('/').pop(),root=`private/${scope}/wechat/`,accountKey=root+'account.json';
 try{
  if(action==='manuscript')return await handleWechatManuscript(request,url,bucket,root);
  const object=await bucket.get(accountKey),stored=object?await object.json():null,decoded=stored?await decryptWechat(stored,env,scope):null;
  const state=decoded?.version===2?decoded:{version:2,accounts:decoded?[{...decoded,id:'account-'+(await hash(enc.encode(decoded.appid))).slice(0,24)}]:[],defaultAccountId:''};
  if(!state.accounts.some(a=>a.id===state.defaultAccountId))state.defaultAccountId=state.accounts[0]?.id||'';
  const publicAccount=a=>a?{id:a.id,name:a.name,appid:a.appid,author:a.author||'',verifiedAt:a.verifiedAt||'',hasSecret:!!a.secret}:null;
  const snapshot=()=>({configured:!!state.accounts.length,encryptionReady:typeof env.WECHAT_SETTINGS_KEY==='string'&&env.WECHAT_SETTINGS_KEY.length>=32,account:publicAccount(state.accounts.find(a=>a.id===state.defaultAccountId)),accounts:state.accounts.map(publicAccount),defaultAccountId:state.defaultAccountId});
  const saveState=async()=>{const etag=object?.httpEtag||object?.etag,condition=etag?new Headers({'If-Match':etag}):!object?new Headers({'If-None-Match':'*'}):undefined;if(await put(bucket,accountKey,await encryptWechat(state,env,scope),condition)===null){const e=Error('公众号设置已在别处更新，请刷新后重试。');e.status=409;throw e;}};
  if(action==='account'&&request.method==='GET')return reply(snapshot());
  if(action==='reconciliation'&&['GET','PUT'].includes(request.method))return await handleWechatReconciliation(request,url,bucket,root,scope,state.accounts,async(config,offset,count)=>wx(fetcher,'draft/batchget',await accessToken(fetcher,config),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({offset,count,no_content:0})}));
  const readBody=async(max=6000)=>{const raw=await request.text();if(raw.length>max)throw Error('公众号请求过长。');return raw?JSON.parse(raw):{};};
  if(action==='account'&&request.method==='PUT'){
   const v=await readBody(),id=v.accountId||v.id,previous=id?state.accounts.find(a=>a.id===id):v.create?null:state.accounts.find(a=>a.appid===v.appid)||state.accounts.find(a=>a.id===state.defaultAccountId);
   if(id&&!previous)return reply({error:{message:'该公众号关联不存在，请刷新设置。'}},404);
   const name=text(v.name,80),appid=text(v.appid,80),provided=text(v.secret||'',200),secret=provided||(previous?.appid===appid?previous.secret:''),author=text(v.author||'',16);
   if(!name||!/^wx[a-zA-Z0-9]{8,32}$/.test(appid||'')||provided===null||!secret||author===null)throw Error('请填写公众号名称、有效AppID和AppSecret；更换AppID时须重新填写密钥。');
   if(state.accounts.some(a=>a.appid===appid&&a.id!==previous?.id))throw Error('这个AppID已经关联，请编辑已有公众号。');
   if(!previous&&state.accounts.length>=20)throw Error('最多可保存20个公众号。');
   const account={id:previous?.id||crypto.randomUUID(),name,appid,secret,author,...(previous?.appid===appid&&previous?.secret===secret&&previous.verifiedAt?{verifiedAt:previous.verifiedAt}:{})};
   if(previous)state.accounts[state.accounts.findIndex(a=>a.id===previous.id)]=account;else state.accounts.push(account);
   if(!state.defaultAccountId||v.isDefault===true)state.defaultAccountId=account.id;await saveState();return reply({saved:true,...snapshot()});
  }
  if(action==='default'&&request.method==='PUT'){const v=await readBody();if(!state.accounts.some(a=>a.id===v.accountId))return reply({error:{message:'请选择已保存的公众号。'}},404);state.defaultAccountId=v.accountId;await saveState();return reply({saved:true,...snapshot()});}
  if(action==='account'&&request.method==='DELETE'){const v=await readBody(),id=v.accountId||state.defaultAccountId;if(!state.accounts.some(a=>a.id===id))return reply({error:{message:'该公众号关联不存在。'}},404);state.accounts=state.accounts.filter(a=>a.id!==id);if(state.defaultAccountId===id)state.defaultAccountId=state.accounts[0]?.id||'';await saveState();return reply({disconnected:true,...snapshot()});}
  if(!['test','draft','draft-step','draft-check'].includes(action)||request.method!=='POST')return reply({error:{message:'不支持此公众号操作。'}},405);
  if(Number(request.headers.get('Content-Length'))>24*1024*1024)throw Error('草稿素材过大。');const value=await readBody(action.startsWith('draft')?24*1024*1024:6000),config=state.accounts.find(a=>a.id===(value.accountId||state.defaultAccountId));
  if(!config)return reply({error:{message:value.accountId?'所选公众号已解除关联，请重新选择。':'请先关联具备草稿接口权限的公众号。'}},value.accountId?404:409);
  if(action==='test'){const token=await accessToken(fetcher,config);await wx(fetcher,'draft/count',token);config.verifiedAt=new Date().toISOString();await saveState();return reply({connected:true,verifiedAt:config.verifiedAt});}
  return await runWechatImport({request,value,config,bucket,root,fetcher,validate:wechatDraftInput,content:wechatContent,wx,accessToken,action,onUncertain:paper=>savePaperPublication(bucket,scope,{...paper,uncertainAccount:config.id}),onCreated:(paper,exportedAt)=>savePaperPublication(bucket,scope,{...paper,exportedAt,exportedAccount:config.name,confirmedAccount:config.id})});
 }catch(e){return reply({error:{message:e.message||'公众号设置或导入暂未完成。',...(e.wechatCode?{code:'WECHAT_'+e.wechatCode}:{})}},e.status||400);}
}
