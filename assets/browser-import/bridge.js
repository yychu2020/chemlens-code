chrome.runtime.onMessage.addListener((message,sender,reply)=>{if(message.type!=='DELIVER_PDF')return;if(document.documentElement.dataset.chemlensImportReady!=='1'){reply({ok:false,error:'研图尚未就绪'});return;}
const receive=e=>{if(e.source!==window||e.origin!==location.origin||e.data?.type!=='CHEMLENS_EXTENSION_RESULT'||e.data.requestId!==message.requestId)return;window.removeEventListener('message',receive);clearTimeout(timer);reply(e.data);};const timer=setTimeout(()=>{window.removeEventListener('message',receive);reply({ok:false,error:'请先登录研图，再重试转存。'});},15000);window.addEventListener('message',receive);window.postMessage({...message,type:'CHEMLENS_EXTENSION_PDF'},location.origin);return true;});

window.addEventListener('message', async event => {
  if(event.source!==window || event.origin!==location.origin ||
     event.data?.type!=='CHEMLENS_START_REFERENCE_BACKGROUND' || document.documentElement.dataset.chemlensImportReady!=='1')return;
  const {requestId,doi}=event.data;
  if(typeof requestId!=='string'||typeof doi!=='string')return;
  window.postMessage({type:'CHEMLENS_REFERENCE_ACK',requestId},location.origin);
  let result;
  try{result=await chrome.runtime.sendMessage({type:'IMPORT_REFERENCE',requestId,doi});}
  catch{result={ok:false,error:'浏览器转存工具暂不可用，请重新加载扩展和研图页面。'};}
  window.postMessage({...result,type:'CHEMLENS_REFERENCE_RESULT',requestId},location.origin);
});
