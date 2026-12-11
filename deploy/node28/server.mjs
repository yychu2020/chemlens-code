import {personalServices} from './personal-services.mjs';
import {createServer} from 'node:http';
import {createServer as createTLSServer} from 'node:https';
import {startCampusIngress} from './campus-ingress.mjs';
import {createDailyScheduler} from './daily-scheduler.mjs';
import {readFile,writeFile,mkdir,stat,readdir,rename} from 'node:fs/promises';
import {resolve,join,dirname,extname,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createBucket} from './storage.mjs';
import {handleApi,handleCatalog,runInLocalScope,LOCAL_PDF_UPLOAD_BYTES,PDF_FORM_OVERHEAD_BYTES} from './api.mjs';
import {seed} from '../workbench/data.js';
const root=resolve(fileURLToPath(new URL('../',import.meta.url))),workbench=join(root,'workbench');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.pdf':'application/pdf','.zip':'application/zip','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.mjs':'text/javascript; charset=utf-8','.wasm':'application/wasm','.bcmap':'application/octet-stream','.ttf':'font/ttf'};
const token=()=>randomBytes(32).toString('hex');
const equal=(a,b)=>typeof a==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const cookies=h=>Object.fromEntries((h||'').split(';').map(x=>x.trim().split('=')));
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export async function startLocalServer({port=4188,dataDir=process.env.CHEMLENS_LOCAL_DATA||join(process.env.LOCALAPPDATA||process.env.HOME||root,'ChemLens'),openBrowser=false,pilot=null}={}){
 if(Number(process.versions.node.split('.')[0])<22)throw Error('请安装 Node.js 22 或更新的 LTS 版本。');
 dataDir=resolve(dataDir);await mkdir(dataDir,{recursive:true,mode:0o700});
 const configPath=join(dataDir,'config.json'),objects=join(dataDir,'objects');let config;
 try{config=JSON.parse(await readFile(configPath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Error('本机设置文件损坏，请从硬盘备份恢复。');config={version:1,scope:token().slice(0,40),encryptionKey:token(),sessionKey:token(),ai:{}};await writeFile(configPath,JSON.stringify(config),{mode:0o600});}
 if(!/^[a-f0-9]{40}$/.test(config.scope)||!config.encryptionKey||!config.sessionKey)throw Error('本机设置文件无效。');
 const save=async()=>{const temp=configPath+'.tmp';await writeFile(temp,JSON.stringify(config),{mode:0o600});await rename(temp,configPath);};
 const bucket=createBucket(objects),pending=new Set();let origin,scheduler;
 const denied=new Map();
 function noteDenied(address){
  const previous=denied.get(address);
  denied.delete(address);
  denied.set(address,{at:Date.now(),count:(previous?.count||0)+1});
  if(denied.size>40)denied.delete(denied.keys().next().value);
 }
 const ownerId='local-private-owner',ownerEmail='owner@localhost.invalid';
 const personal=personalServices(dataDir,config.encryptionKey,join(root,'local/report-mail.py'));
 async function dispatch(request,scope,actor){
  const personalAI=(await personal.get(scope)).ai;
  const ai=personalAI||config.ai;

  const env={CAMPUS_MODEL_QUEUE:true,BUCKET:bucket,CHEMLENS_LARGE_PDF_UPLOADS:'1',CHEMLENS_OWNER_EMAIL:ownerEmail,CHEMLENS_PRIVATE_LIBRARY:pilot?'0':'1',...(pilot?{CHEMLENS_AI_OWNER_ONLY:'1',CHEMLENS_LOCAL_CATALOG_ADMIN:actor?.admin===true,CHEMLENS_MODERATION_OWNER_SCOPE:config.scope}:{}),WECHAT_SETTINGS_KEY:config.encryptionKey,LIBRARY_IDENTITIES:seed.papers,PUBLIC_FIGURES:Object.fromEntries(seed.figures.map(f=>[f.id,f.paperId])),OWNER_LIBRARY_DATA:{papers:[],notes:[],events:[]},AI_PROVIDER:ai?.provider||'zhipu',ZHIPU_MODEL:ai?.model||'glm-4.6v',OPENAI_MODEL:ai?.model||'',...(ai?.key?{[ai.provider==='openai'?'OPENAI_API_KEY':'ZHIPU_API_KEY']:ai.key}:{})};
  if(personalAI)env.PERSONAL_AI=true;
  env.SEND_REPORT=(to,title,text)=>personal.send(scope,to,title,text);
  const ctx={waitUntil(p){pending.add(p);p.catch(()=>console.error('后台任务未完成，请在任务记录中查看原因。')).finally(()=>pending.delete(p));}};
  return runInLocalScope(scope,async()=>await handleCatalog(request,env)||await handleApi(request,env,ctx));
 }
 function invokeOwner(scope,path,method,body){
  const headers={Origin:origin,'Content-Type':'application/json','oai-authenticated-user-id':ownerId,'oai-authenticated-user-email':ownerEmail};
  return dispatch(new Request(new URL(path,origin),{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),scope);
 }
 const createListener=pilot?createTLSServer.bind(null,pilot.tls):createServer;
 const serve=async(req,res,origin,fromCampus=false)=>{
  const finish=async response=>{res.writeHead(response.status,{'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY',...Object.fromEntries(response.headers)});res.end(Buffer.from(await response.arrayBuffer()));};
  const json=(v,status=200)=>finish(Response.json(v,{status,headers:{'Cache-Control':'no-store'}}));
  try{
   // Bind only loopback, and reject DNS rebinding, cross-origin forms and forged identity.
   if(req.headers.host!==new URL(origin).host)return json({error:{message:'本机服务不接受这个主机地址。'}},403);
   const url=new URL(req.url,origin),requestOrigin=req.headers.origin;
   if(url.origin!==origin)return json({error:{message:'网页地址无效。'}},400);
   const entryNavigation=req.method==='GET'&&req.headers['sec-fetch-mode']==='navigate'&&['/local/sign-in','/local/sign-up'].includes(url.pathname);
   if(requestOrigin&&requestOrigin!==origin||req.headers['sec-fetch-site']==='cross-site'&&url.pathname!=='/'&&!entryNavigation)return json({error:{message:'本机服务仅接受本机工作台的请求。'}},403);
   const actor=pilot?.auth.currentActor(req,fromCampus),authRoute=pilot?.auth.isAuthRoute(url.pathname);
   if(pilot&&!actor&&!authRoute){
    if(url.pathname==='/'&&req.method==='GET')return finish(pilot.auth.redirectToLogin());
    return json({error:{message:'请先登录研图。'}},401);
   }
   const authenticated=equal(cookies(req.headers.cookie).chemlens_local,config.sessionKey);
   const homepage=url.pathname==='/'&&req.method==='GET';
   if(!pilot&&homepage&&!authenticated)res.setHeader('Set-Cookie',`chemlens_local=${config.sessionKey}; HttpOnly; SameSite=Strict; Path=/`);
   if(!pilot&&!authenticated&&!homepage)return json({error:{message:'请从本机工作台首页打开。'}},401);
   if(!['GET','HEAD'].includes(req.method)&&requestOrigin!==origin)return json({error:{message:'修改请求必须从本机工作台发起。'}},403);
   if(url.pathname==='/local/campus-diagnostics'){
    if(!pilot?.campus||!actor?.admin)return json({error:{message:'仅校园站管理员可查看。'}},403);
    if(req.method!=='GET')return json({error:{message:'仅支持查看。'}},405);
    const rows=[...denied].reverse().map(([ip,row])=>`<tr><td>${esc(new Date(row.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}))}</td><td>${esc(ip)}</td><td>${row.count}</td></tr>`).join('');
    const networks=[pilot.campus.network,...(pilot.campus.additionalNetworks||[])].map(esc).join('、');
    return finish(new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>校园入口诊断 · 研图</title><style>body{font:16px/1.7 system-ui;color:#254263;max-width:48rem;margin:3rem auto;padding:1rem}td,th{padding:.4rem 1rem;text-align:left}table{border-collapse:collapse}tr{border-bottom:1px solid #dae3ea}</style><a href="/#admin">返回管理员工作台</a><h1>校园入口诊断</h1><p>登录服务已响应 · HTTPS 端口 ${pilot.campus.port}</p><p>允许的来源　${networks}</p><h2>来源未命中允许规则</h2><p>本次启动最多保留最近 40 个来源。请同门重试后刷新本页，对照北京时间。</p>${rows?`<table><tr><th>最近时间</th><th>来源 IP</th><th>拒绝次数</th></tr>${rows}</table>`:'<p>本次启动尚未记录被拒来源。</p>'}</html>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}}));
   }
   const pdfForm=req.method==='POST'&&url.pathname==='/api/papers';
   const pdfBody=req.method==='PUT'&&(/^\/api\/papers\/[a-f0-9-]+\/pdf$/i.test(url.pathname)||
    url.pathname==='/api/workspace-backup/file'&&url.searchParams.get('key')?.endsWith('.pdf'));
   const maxBody=authRoute?4096:pdfForm?LOCAL_PDF_UPLOAD_BYTES+PDF_FORM_OVERHEAD_BYTES:pdfBody?LOCAL_PDF_UPLOAD_BYTES:40*1024*1024;
   const bodyTooLarge=()=>json({error:{message:'请求体超过允许大小。',code:'FILE_TOO_LARGE'}},413);
   const chunks=[];let size=0;
   if(Number(req.headers['content-length'])>maxBody)return bodyTooLarge();
   if(!['GET','HEAD'].includes(req.method))for await(const chunk of req){size+=chunk.length;if(size>maxBody)return bodyTooLarge();chunks.push(chunk);}
   const body=Buffer.concat(chunks);
   if(url.pathname==='/local/personal-settings')return finish(new Response(await readFile(join(root,'local/personal-settings.html')),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}}));
   if(url.pathname==='/local/personal-config'){
    const scope=actor?.scope||config.scope;
    if(req.method==='GET'){const v=await personal.get(scope);return json({ai:v.ai?{provider:v.ai.provider,model:v.ai.model}:null,mail:v.mail?.email||''});}
    if(req.method!=='PUT'||body.length>4000)return json({error:{message:'请求无效。'}},400);
    try{await personal.save(scope,JSON.parse(body));return json({saved:true});}catch(e){return json({error:{message:e.message}},400);}
   }
   if(authRoute)return finish(await pilot.auth.handle(req,url,body,fromCampus));
   if(pilot&&!actor.owner&&(url.pathname==='/local/config'||url.pathname==='/local/setup'||homepage&&url.searchParams.get('setup')==='1'))return json({error:{message:'仅站点所有者可以管理试点设置。'}},403);
   if(url.pathname==='/local/config'&&req.method==='GET')return json({scope:config.scope,dataDir,provider:config.ai?.provider||'zhipu',model:config.ai?.model||'',hasAIKey:!!config.ai?.key});
   if(url.pathname==='/local/config'&&req.method==='POST'){
    if(size>10000)return json({error:{message:'设置过长。'}},400);const v=JSON.parse(body);
    if(v.scope&&v.scope!==config.scope){
     if(!/^[a-f0-9]{40}$/.test(v.scope))return json({error:{message:'备份账号标识无效。'}},400);
     const ownPrefix=`private/${config.scope}/`,prefix=ownPrefix+'bibliography/';
     if(pilot&&await pilot.auth.hasMemberScope(v.scope))return json({error:{message:'该备份账号标识已被试点成员使用。'}},409);
     const entries=(await bucket.list({...(pilot?{prefix:ownPrefix}:{}),limit:30000})).objects;
     if(config.scopeBound||entries.some(x=>!x.key.startsWith(prefix)))return json({error:{message:'本机已保存资料，不能再切换账号标识。请使用一个新的本机资料目录。'}},409);
     // Initial reading may populate OA/date metadata. Retain those records when adopting the backup scope.
     for(const item of entries){const object=await bucket.get(item.key);await bucket.put(`private/${v.scope}/bibliography/`+item.key.slice(prefix.length),await object.text());}
     config.scope=v.scope;config.scopeBound=true;
    }
    if(v.provider!==undefined){if(!['zhipu','openai'].includes(v.provider)||typeof v.model!=='string'||v.model.length>100||typeof v.key!=='string'||v.key.length>1000)return json({error:{message:'模型设置无效。'}},400);config.ai={provider:v.provider,model:v.model.trim(),key:v.key.trim()||(config.ai?.provider===v.provider?config.ai?.key||'':'')};}
    await save();return json({saved:true,scope:config.scope});
   }
   if(url.pathname==='/local/setup'||homepage&&url.searchParams.get('setup')==='1')return finish(new Response(await readFile(join(root,'local/setup.html')),{headers:{'Content-Type':mime['.html'],'Cache-Control':'no-store'}}));
   if(url.pathname.startsWith('/api/')){
    const headers=new Headers();for(const [k,v]of Object.entries(req.headers))if(v!==undefined&&!/^(?:oai-|x-chemlens-local-)/i.test(k))headers.set(k,Array.isArray(v)?v.join(','):v);
    headers.set('oai-authenticated-user-id',actor?.id||ownerId);
    headers.set('oai-authenticated-user-email',actor?.email||ownerEmail);
    const request=new Request(url,{method:req.method,headers,...(body.length?{body}: {})});
    const scope=actor?.scope||config.scope;
    const response=await dispatch(request,scope,actor);
    if(pilot&&response?.ok&&url.pathname==='/api/status'){
     return json({...await response.json(),campusPilot:true,canManageAdministrators:actor.owner===true});
    }
    if(pilot&&response?.ok&&url.pathname==='/api/discovery/daily/status'&&req.method==='GET'){
     return json({...await response.json(),scheduled:true,background:await scheduler.status(scope)||null});
    }
    return finish(response||new Response('Not found',{status:404}));
   }
   let path=decodeURIComponent(url.pathname);if(path==='/')path='/index.html';
   if(path.split('/').some(p=>p.startsWith('.')||['local','node_modules','server','scripts','tests'].includes(p)))return json({error:{message:'文件不存在。'}},404);
   // Asset paths remain the same as the portable workbench; no remote PDF proxy is used.
   const base=/^\/(?:assets|vendor)\//.test(path)?root:workbench,target=resolve(base,'.'+path);
   if(!target.startsWith(base+sep)||!(await stat(target)).isFile())return json({error:{message:'文件不存在。'}},404);
   const download=path==='/assets/chemlens-browser-import.zip';
   const headers={'Content-Type':mime[extname(target)]||'application/octet-stream','Cache-Control':'no-cache'};
   if(/^\/app-[a-f0-9]{12}\.js$/.test(path)&&['GET','HEAD'].includes(req.method)){
    const gzipOK=String(req.headers['accept-encoding']||'').split(',').some(v=>/^\s*gzip\s*(?:;\s*q=(?:1(?:\.0+)?|0\.\d*[1-9]\d*))?\s*$/i.test(v));
    const compressed=gzipOK&&await stat(target+'.gz').catch(()=>null);
    const file=compressed?target+'.gz':target;
    headers['Cache-Control']='private, no-cache';
    headers.Vary='Accept-Encoding';
    headers.ETag='"'+path.slice(1,-3)+(compressed?'-gz':'')+'"';
    if(compressed)headers['Content-Encoding']='gzip';
    if((req.headers['if-none-match']||'').split(/\s*,\s*/).includes(headers.ETag))return finish(new Response(null,{status:304,headers}));
    headers['Content-Length']=String((compressed||await stat(target)).size);
    res.writeHead(200,{...headers,'X-Content-Type-Options':'nosniff'});
    res.end(req.method==='HEAD'?undefined:await readFile(file));return;
   }
   if(download)headers['Content-Disposition']='attachment; filename="chemlens-browser-import.zip"';
   return finish(new Response(req.method==='HEAD'?null:await readFile(target),{headers}));
  }catch(e){return json({error:{message:e.code==='ENOENT'?'文件不存在。':'本机请求未完成，请检查输入或重试。'}},e.code==='ENOENT'?404:500);}
 };
 const server=createListener((req,res)=>serve(req,res,origin));
 await new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',ok);});origin=pilot?.origin||'http://127.0.0.1:'+server.address().port;
 if(pilot?.campus){
  try{const campus=await startCampusIngress(pilot.campus,pilot.tls,serve,noteDenied);server.once('close',()=>campus.close());}
  catch(error){await new Promise(ok=>server.close(ok));throw error;}
 }
 scheduler=createDailyScheduler({bucket,invoke:invokeOwner,getOwner:()=>({scope:config.scope,available:!!config.ai?.key&&config.ai.provider==='zhipu'}),
  onError:()=>console.error('后台定时任务暂未接续，下一次检查将读取已保存的断点。')});
 // The weekly owner job is independent of the daily screening toggle and any browser session.
 let weeklyBusy=false,weeklyDone='',weeklyBackoff=0;
 async function weeklyTick(){
  if(!pilot||weeklyBusy||Date.now()<weeklyBackoff)return;
  const now=new Date(),boundary=new Date(now.getTime()+8*3600000);boundary.setUTCDate(boundary.getUTCDate()-(boundary.getUTCDay()+2)%7);boundary.setUTCHours(1,0,0,0);
  if(+boundary>+now)boundary.setUTCDate(boundary.getUTCDate()-7);
  const id=boundary.toISOString().slice(0,10);if(id===weeklyDone)return;
  weeklyBusy=true;
  try{const path='/api/report-editions/step?kind=weekly&id='+id;
   for(let batch=0;batch<10;batch++){
    const r=await invokeOwner(config.scope,path,'POST',{}),d=await r.json();
    if(!r.ok)throw Error(d.error?.message||'周报暂未完成。');
    if(d.ready){weeklyDone=id;break;}
    if(d.busy)break;
   }
   await bucket.put('report-editions/weekly-status/'+id+'.json',JSON.stringify({updatedAt:new Date().toISOString(),message:''}));
  }catch(error){weeklyBackoff=Date.now()+5*60000;
   await bucket.put('report-editions/weekly-status/'+id+'.json',JSON.stringify({updatedAt:new Date().toISOString(),message:String(error.message).slice(0,300)})).catch(()=>{});
  }finally{weeklyBusy=false;}
 }
 let weeklyTimer;
 function scheduleWeek(){
  weeklyTimer=setTimeout(()=>{scheduleWeek();void weeklyTick();},60000-Date.now()%60000);
  weeklyTimer.unref();
 }
 scheduleWeek();void weeklyTick();
 server.once('close',()=>clearTimeout(weeklyTimer));
 scheduler.start();
 server.once('close',scheduler.close);
 if(openBrowser){const target=origin+'/?setup=1',command=process.platform==='win32'?'rundll32':process.platform==='darwin'?'open':'xdg-open',args=process.platform==='win32'?['url.dll,FileProtocolHandler',target]:[target];spawn(command,args,{detached:true,stdio:'ignore',windowsHide:true}).unref();}
 return {server,origin,dataDir,close:()=>new Promise(ok=>server.close(ok))};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){const running=await startLocalServer({openBrowser:process.argv.includes('--open')});console.log('ChemLens 本机工作台：'+running.origin+'\n资料目录：'+running.dataDir+'\n关闭本程序后，本机工作台会停止。');}
