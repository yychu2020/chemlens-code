import assert from 'node:assert/strict';
import {randomBytes,scryptSync} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createPilotAuth} from '../deploy/node28/pilot-auth.mjs';

test('the existing administrator signs in on either entry and invites a regular member', async t => {
  const directory = await mkdtemp(join(tmpdir(),'chemlens-auth-'));
  t.after(() => rm(directory,{recursive:true,force:true}));
  const password = 'campus7';
  const salt = randomBytes(16);
  await writeFile(join(directory,'login.json'),JSON.stringify({
    username:'yychu',salt:salt.toString('hex'),hash:scryptSync(password,salt,32).toString('hex'),
  }));
  const auth = await createPilotAuth(directory,{inviteRequired:true});
  const request = (cookie = '') => ({
    headers:{'content-type':'application/x-www-form-urlencoded',accept:'application/json',origin:'https://example.test',cookie},
    socket:{remoteAddress:'192.0.2.10'},
    method:'POST',
  });
  const call = (path, form = {}, {campus = true,cookie} = {}) =>
    auth.handle(request(cookie),new URL(path,'https://example.test'),
      Buffer.from(new URLSearchParams(form).toString()),campus);
  const cookie = response => response.headers.get('set-cookie').split(';',1)[0];

  const owner = {username:'yychu',password};
  const campusLogin = await call('/local/sign-in',owner);
  const tunnelLogin = await call('/local/sign-in',owner,{campus:false});
  assert.equal(campusLogin.status,303);
  assert.equal(tunnelLogin.status,303);
  const campusSession = cookie(campusLogin);
  const tunnelSession = cookie(tunnelLogin);
  assert.equal(auth.currentActor(request(campusSession),true).admin,true);
  assert.equal(auth.currentActor(request(tunnelSession)).admin,true);
  assert.ok(!auth.currentActor(request(tunnelSession),true));
  const issued = await call('/local/invites',{}, {cookie:campusSession});
  assert.equal(issued.status,200);
  const {code:invite} = await issued.json();
  const member = {username:'researcher',password:'test-member-password',invite};
  assert.equal((await call('/local/sign-up',{...member,username:'yychu'})).status,409);
  assert.equal((await call('/local/sign-up',{...member,username:'admin'})).status,409);
  assert.equal((await call('/local/sign-up',{...member,invite:''})).status,403);
  const registration = await call('/local/sign-up',member);
  assert.equal(registration.status,303);
  const memberSession = cookie(registration);
  assert.equal(auth.currentActor(request(memberSession),true).admin,false);
  assert.equal((await call('/local/invites',{}, {cookie:memberSession})).status,403);
  const roleUpdate = (username,action,cookie=campusSession) =>
    call('/local/administrators',{username,action},{cookie});
  const roleList = async (service, session) =>
    service.handle({...request(session),method:'GET'},new URL('https://example.test/local/administrators'),Buffer.alloc(0),true);
  assert.deepEqual(await (await roleList(auth,campusSession)).json(),{
    owner:'yychu',members:[{username:'researcher',role:'member'}],
  });
  assert.equal((await roleUpdate('researcher','grant',memberSession)).status,403);
  assert.equal((await roleUpdate('yychu','revoke')).status,400);
  assert.equal((await roleUpdate('researcher','grant')).status,303);
  assert.equal(auth.currentActor(request(memberSession),true).admin,true);
  assert.equal((await roleList(auth,memberSession)).status,403);
  assert.equal((await call('/local/invites',{}, {cookie:memberSession})).status,403);
  const restored=await createPilotAuth(directory,{inviteRequired:true});
  const login=await restored.handle(request(),new URL('https://example.test/local/sign-in'),
    Buffer.from(new URLSearchParams(member).toString()),true);
  assert.equal(restored.currentActor(request(cookie(login)),true).admin,true);
  assert.equal((await roleUpdate('researcher','revoke')).status,303);
  assert.equal(auth.currentActor(request(memberSession),true).admin,false);
});
