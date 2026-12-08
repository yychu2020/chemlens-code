import {randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {link, mkdir, readFile, readdir, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {createPilotInvites} from './pilot-invites.mjs';
import {createPilotSessions, credentialFingerprint} from './pilot-sessions.mjs';

const hashPassword = promisify(scrypt);
const cookieName = '__Host-chemlens_pilot';
const campusCookieName = '__Host-chemlens_campus';
const cookieFlags = 'Path=/; HttpOnly; Secure; SameSite=Strict';
const accountName = /^[a-z][a-z0-9_-]{2,31}$/;
const signIn = '/local/sign-in';
const signUp = '/local/sign-up';
const signOut = '/local/sign-out';
const invitesPath = '/local/invites';
const administratorsPath = '/local/administrators';
const newPasswordLength = 12;
const owner = {id: 'local-private-owner', email: 'owner@localhost.invalid', owner:true, admin: true};
const htmlHeaders = {
  'Cache-Control': 'no-store',
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

function page(path, message = '', status = 200, inviteRequired = false, campus = false) {
  const registering = path === signUp;
  const leaving = path === signOut;
  const title = leaving ? '退出研图' : registering ? '注册研图账号' : '登录研图';
  const invitedRegistration = registering && inviteRequired;
  const fields = leaving ? '' : `<label>用户名<input name="username" required maxlength="32" autocomplete="username" autofocus></label>
    <label>密码${invitedRegistration ? '（至少 12 个字符）' : ''}<input type="password" name="password" required ${invitedRegistration ? 'minlength="12"' : ''} maxlength="128" autocomplete="${registering ? 'new-password' : 'current-password'}"></label>
    ${invitedRegistration ? '<label>邀请码<input name="invite" type="text" required maxlength="22" autocomplete="off" autocapitalize="off" spellcheck="false"></label>' : ''}
    <label class="remember"><input type="checkbox" name="remember" value="1"> 记住登录（7 天）</label>`;
  const footer = leaving ? '<a href="/">返回工作台</a>' : registering ? `<a href="${signIn}">已有账号，去登录</a>` : `<a href="${signUp}">注册研图账号</a>`;
  return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
  <style>body{margin:0;background:#f1f5fb;color:#173459;font:16px/1.6 system-ui}main{max-width:420px;margin:12vh auto;background:white;border:1px solid #cbdcf3;border-radius:14px;padding:28px}h1{margin:0 0 12px}label{display:block;margin:14px 0}input{display:block;width:100%;box-sizing:border-box;padding:10px;font:inherit;border:1px solid #91a8c3;border-radius:6px}button{background:#205fd2;color:white;border:0;cursor:pointer;padding:9px 18px;font:inherit;border-radius:6px}a{color:#174caa}[role=alert]{color:#9b2525}@media(max-width:500px){main{margin:24px 12px}}</style>
  <style>.remember{display:flex;align-items:center;gap:8px}.remember input{width:auto;margin:0}</style>
  <main><h1>${title}</h1>${registering ? '<p>用户名以英文字母开头，可包含数字、下划线和连字符，共 3–32 位。</p>' : ''}
  ${campus && !registering && !leaving ? '<p>校园网成员和管理员均可在此登录。新成员注册需要邀请码。</p>' : ''}
  ${message ? `<p role="alert">${message}</p>` : ''}<form action="${path}" method="post">${fields}<button type="submit">${leaving ? '确认退出' : registering ? '注册' : '登录'}</button></form><p>${footer}</p></main></html>`, {status, headers: htmlHeaders});
}

function redirect(path, cookie, campus = false, seconds = 0) {
  const headers = {'Location': path, 'Cache-Control': 'no-store'};
  if (cookie) headers['Set-Cookie'] = `${campus ? campusCookieName : cookieName}=${cookie}; ${cookieFlags}; Max-Age=${seconds}`;
  return new Response(null, {status: 303, headers});
}

function sessionCookie(request, campus = false) {
  const name = campus ? campusCookieName : cookieName;
  const value = request.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith(`${name}=`))?.slice(name.length + 1);
  return /^[a-f0-9]{64}$/.test(value ?? '') ? value : null;
}

export async function createPilotAuth(directory, {inviteRequired = false} = {}) {
  const credentials = JSON.parse(await readFile(join(directory, 'login.json'), 'utf8'));
  const adminName = credentials.username ?? 'admin';
  if (!accountName.test(adminName) || !/^[a-f0-9]{32}$/.test(credentials.salt) || !/^[a-f0-9]{64}$/.test(credentials.hash)) {
    throw Error('Pilot administrator login is missing or invalid.');
  }
  const isReserved = username => username === adminName || username === 'admin';
  const accounts = join(directory, 'accounts');
  const roleDirectory = join(directory,'catalog-administrators');
  await mkdir(accounts, {recursive: true, mode: 0o700});
  await mkdir(roleDirectory, {recursive:true,mode:0o700});
  const granted = new Set((await readdir(roleDirectory)).filter(name => /^[a-f0-9]{40}$/.test(name)));
  const failedSignIns = new Map();
  const campusAttempts = new Map();
  const invites = inviteRequired ? await createPilotInvites(directory) : null;
  let hashing = 0;

  async function readAccount(username) {
    if (!accountName.test(username) || isReserved(username)) return null;
    try { return JSON.parse(await readFile(join(accounts, `${username}.json`), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }

  async function findCredentials(username, campus) {
    if (username === adminName) return credentials;
    const record = await readAccount(username);
    return record && (!campus || record.campusAccess === true) ? record : null;
  }

  const sessions = await createPilotSessions(directory, async ({username,campus,fingerprint}) => {
    if (typeof username !== 'string' || !accountName.test(username) || typeof campus !== 'boolean') return null;
    const record = await findCredentials(username,campus);
    return record && credentialFingerprint(record) === fingerprint ? actorFor(username,record) : null;
  });

  async function createAccount(username, password) {
    const scope = randomBytes(20).toString('hex');
    const salt = randomBytes(16);
    const hash = await hashPassword(password, salt, 32);
    const record = {scope, salt: salt.toString('hex'), hash: hash.toString('hex'), ...(invites ? {campusAccess:true} : {})};
    const temp = join(accounts, `.${scope}.new`);
    await writeFile(temp, JSON.stringify(record), {mode: 0o600, flag: 'wx'});
    try { await link(temp, join(accounts, `${username}.json`)); }
    catch (error) { if (error.code === 'EEXIST') return null; throw error; }
    finally { await unlink(temp); }
    return record;
  }

  const currentActor = (request, campus = false) => {
    const actor = sessions.get(sessionCookie(request,campus),campus);
    return actor && {...actor,admin:actor.owner || granted.has(actor.scope)};
  };

  async function administrators(request, url, body, campus) {
    if (!currentActor(request,campus)?.owner) return new Response(null,{status:403});
    const update = request.method === 'POST';
    if (!update && request.method !== 'GET') return new Response(null,{status:405,headers:{Allow:'GET, POST'}});
    let message = '', status = 200;
    if (update) {
      if (request.headers.origin !== url.origin) return new Response(null,{status:403});
      const form = new URLSearchParams(body.toString('utf8'));
      const account = await readAccount((form.get('username')||'').trim().toLowerCase());
      const action = form.get('action');
      if (!/^[a-f0-9]{40}$/.test(account?.scope || '') || !['grant','revoke'].includes(action)) {
        message = '请选择一个已注册的成员账号。';status = 400;
      } else {
        const marker = join(roleDirectory,account.scope);
        if (action === 'grant') {
          await writeFile(marker,'',{flag:'wx',mode:0o600}).catch(error=>{if(error.code!=='EEXIST')throw error;});
          granted.add(account.scope);
        } else {
          await unlink(marker).catch(error=>{if(error.code!=='ENOENT')throw error;});
          granted.delete(account.scope);
        }
        return redirect(administratorsPath);
      }
    }
    const usernames = (await readdir(accounts)).filter(name=>name.endsWith('.json')).map(name=>name.slice(0,-5));
    const members = (await Promise.all(usernames.filter(name=>accountName.test(name)&&!isReserved(name)).sort()
      .map(async username=>({username,role:granted.has((await readAccount(username))?.scope)?'administrator':'member'}))));
    if (!update && request.headers.accept?.includes('application/json')) {
      return Response.json({owner:adminName,members},{headers:{'Cache-Control':'no-store'}});
    }
    const admins = members.filter(member=>member.role==='administrator');
    const options = members.filter(member=>member.role==='member').map(({username})=>`<option>${username}</option>`).join('');
    return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>研图管理员管理</title>
<style>body{margin:0;background:#f1f5fb;color:#173459;font:16px/1.6 system-ui}main{max-width:680px;margin:8vh auto;padding:28px;border:1px solid #cbdcf3;border-radius:14px;background:white}button,select{font:inherit;padding:6px 12px;margin:6px}a{color:#174caa}.entry{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #e1e8f4}[role=alert]{color:#9b2525}@media(max-width:740px){main{margin:24px 12px}}</style>
<main><a href="/#admin">返回管理员工作台</a><h1>管理员管理</h1><p>所有者 <strong>${adminName}</strong></p><p>指定的管理员可以审核成员投稿、管理共享文献库。</p>
${admins.map(({username})=>`<div class="entry"><span>${username}</span><form method="post"><input type="hidden" name="username" value="${username}"><button name="action" value="revoke">撤销管理员</button></form></div>`).join('')}
${message?`<p role="alert">${message}</p>`:''}
${options?`<form method="post"><label>已注册成员<select name="username" required><option value="">请选择账号</option>${options}</select></label><button name="action" value="grant">设为管理员</button></form>`:'<p>暂无可指定的成员，请先让成员注册账号。</p>'}</main></html>`,
      {status,headers:htmlHeaders});
  }

  async function startSession(request, username, record, campus, remember) {
    await sessions.revoke(sessionCookie(request,campus),campus);
    const session = await sessions.start(actorFor(username,record), {username,campus,record,remember});
    if (!session) return new Response('登录会话已满，请稍后再试。', {status:503});
    return redirect('/#papers', session.token, campus, session.seconds);
  }

  function allowCampusAttempt(address) {
    const now = Date.now();
    if (campusAttempts.size >= 4096) {
      for (const [key, attempt] of campusAttempts) if (attempt.until <= now) campusAttempts.delete(key);
    }
    const current = campusAttempts.get(address);
    if (current?.until > now) return ++current.count <= 18;
    if (campusAttempts.size >= 4096 && !current) return false;
    campusAttempts.set(address, {count:1, until:now + 60_000});
    return true;
  }

  async function handle(request, url, body, campus = false) {
    const path = url.pathname;
    if (path === administratorsPath) return administrators(request,url,body,campus);
    if (path === invitesPath) {
      if (!currentActor(request,campus)?.owner) return new Response(null, {status:403});
      if (request.method !== 'POST') return new Response(null, {status:405, headers:{Allow:'POST'}});
      if (!invites) return Response.json({error:'请先启用校园网入口。'}, {status:409, headers:{'Cache-Control':'no-store'}});
      return Response.json({code:await invites.issue()}, {headers:{'Cache-Control':'no-store'}});
    }
    if (path === '/signin-with-chatgpt') return redirect(signIn);
    if (path === '/signout-with-chatgpt') return redirect(signOut);
    if (![signIn, signUp, signOut].includes(path)) return null;
    const show = (message, status) => page(path, message, status, inviteRequired, campus);
    if (request.method === 'GET') return show();
    if (request.method !== 'POST') return new Response(null, {status: 405, headers: {Allow: 'GET, POST'}});
    if (path === signOut) {
      await sessions.revoke(sessionCookie(request,campus),campus);
      return redirect(signIn, 'deleted', campus);
    }
    if (!request.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) return show('请使用研图登录页面提交。', 400);
    if (campus && !allowCampusAttempt(request.socket.remoteAddress)) return show('尝试次数过多，请稍后再试。', 429);
    const form = new URLSearchParams(body.toString('utf8'));
    const username = (form.get('username') || '').trim().toLowerCase();
    const password = form.get('password') || '';
    const remember = form.get('remember') === '1';
    if (!accountName.test(username) || !password || password.length > 128) return show('请检查用户名和密码格式。', 400);
    if (hashing >= 4) return show('登录请求较多，请稍后再试。', 429);
    hashing++;
    try {
      if (path === signUp) {
        if (inviteRequired && password.length < newPasswordLength) return show('密码至少需要 12 个字符。', 400);
        if (isReserved(username) || await readAccount(username)) return show('该用户名已被使用。', 409);
        const release = invites && await invites.claim((form.get('invite') || '').trim());
        if (inviteRequired && !release) return show('邀请码无效或已被使用。', 403);
        const record = await createAccount(username, password);
        if (!record) {
          if (release) await release();
          return show('该用户名已被使用。', 409);
        }
        return await startSession(request, username, record, campus, remember);
      }
      const attemptKey = campus && username === adminName ? 'campus:' + username : username;
      const failures = failedSignIns.get(attemptKey);
      if (failures?.until > Date.now() && failures.count >= 8) return show('尝试次数过多，请稍后再试。', 429);
      const record = await findCredentials(username,campus);
      const check = record ?? credentials;
      const computed = await hashPassword(password, Buffer.from(check.salt, 'hex'), 32);
      if (!timingSafeEqual(computed, Buffer.from(check.hash, 'hex')) || !record) {
        if (record) {
          const last = failedSignIns.get(attemptKey), now = Date.now();
          failedSignIns.set(attemptKey, last?.until > now ? {...last, count: last.count + 1} : {count: 1, until: now + 5 * 60 * 1000});
        }
        return show('用户名或密码不正确。', 401);
      }
      failedSignIns.delete(attemptKey);
      return await startSession(request, username, record, campus, remember);
    } finally { hashing--; }
  }

  async function hasMemberScope(scope) {
    for (const file of await readdir(accounts)) {
      if (file.endsWith('.json') && (await readAccount(file.slice(0, -5)))?.scope === scope) return true;
    }
    return false;
  }

  function actorFor(username, record) {
    if (username === adminName) return owner;
    return {id:`campus-${record.scope}`, email:`${username}@campus.invalid`, admin:false, scope:record.scope};
  }

  return {currentActor, handle, hasMemberScope, isAuthRoute: path => [signIn, signUp, signOut, invitesPath, administratorsPath, '/signin-with-chatgpt', '/signout-with-chatgpt'].includes(path), redirectToLogin: () => redirect(signIn)};
}
