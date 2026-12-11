import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
export function personalServices(dir,secret,mailScript){
 const root=join(dir,'account-services'),key=createHash('sha256').update(secret).digest(),cache=new Map();
 const path=scope=>join(root,createHash('sha256').update(scope).digest('hex')+'.enc');
 async function get(scope){
  if(cache.has(scope))return cache.get(scope);
  try{const bytes=await readFile(path(scope)),dec=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
   dec.setAuthTag(bytes.subarray(12,28));const v=JSON.parse(Buffer.concat([dec.update(bytes.subarray(28)),dec.final()]).toString());cache.set(scope,v);return v;
  }catch(e){if(e.code!=='ENOENT')throw e;return {};}
 }
 const writes=new Map();
 async function save(scope,input){
  const task=(writes.get(scope)||Promise.resolve()).catch(()=>{}).then(()=>update(scope,input));
  writes.set(scope,task);
  try{await task;}finally{if(writes.get(scope)===task)writes.delete(scope);}
 }
 async function update(scope,input){
  const v={...await get(scope)};
  if(input.kind==='ai'){
   if(input.clear)delete v.ai;
   else{if(!['zhipu','openai'].includes(input.provider)||!/^\S{8,500}$/.test(input.key||'')||!/^[-.\w]{1,80}$/.test(input.model||''))throw Error('请检查密钥、模型名和服务商。');
    v.ai={provider:input.provider,model:input.model,key:input.key};}
  }else if(input.kind==='mail'){
   if(input.clear)delete v.mail;
   else{if(!/^[\w.+-]+@(qq\.com|163\.com|126\.com|gmail\.com)$/i.test(input.email||'')||!input.password||input.password.length>250)throw Error('请输入支持的邮箱和 SMTP 授权码。');
    v.mail={email:input.email,password:input.password};}
  }else throw Error('设置项无效。');
  await mkdir(root,{recursive:true,mode:0o700});const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  const content=Buffer.concat([cipher.update(JSON.stringify(v)),cipher.final()]),dest=path(scope),tmp=dest+'.'+randomUUID();
  await writeFile(tmp,Buffer.concat([iv,cipher.getAuthTag(),content]),{mode:0o600});await rename(tmp,dest);cache.set(scope,v);
 }
 async function send(scope,to,subject,text){
  const settings=(await get(scope)).mail;
  if(!settings)throw Error('请先在「我的 API 与邮箱」配置发件邮箱及 SMTP 授权码。');
  if(typeof to!=='string'||to.length>254||!/^[-\w.+]+@[\w.-]+\.[a-z]{2,}$/i.test(to))throw Error('请输入一个有效收件地址。');
  return new Promise((resolve,reject)=>{const child=spawn(process.env.CHEMLENS_PYTHON||'python3',[mailScript],{stdio:['pipe','ignore','ignore'],timeout:40000});
   child.stdin.on('error',()=>{});child.once('error',()=>reject(Error('邮件服务暂不可用。')));child.once('close',code=>code===0?resolve():reject(Error('SMTP 投递未确认，请检查发件账号授权码及已发送邮件后再试。')));
   child.stdin.end(JSON.stringify({...settings,to,subject,text}));
  });
 }
 return {get,save,send};
}
