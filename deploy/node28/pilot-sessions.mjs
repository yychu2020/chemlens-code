import {createHash, randomBytes} from 'node:crypto';
import {mkdir, readFile, readdir, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const maxSessions = 4096;
const tokenPattern = /^[a-f0-9]{64}$/u;
const digest = value => createHash('sha256').update(value).digest('hex');

export function credentialFingerprint(record) {
  return digest(`${record.salt}:${record.hash}:${record.scope || ''}`);
}

export async function createPilotSessions(directory, restoreActor) {
  const folder = join(directory, 'remembered-sessions');
  await mkdir(folder, {recursive:true, mode:0o700});
  const sessions = new Map();
  const fileFor = id => join(folder, `${id}.json`);
  const discardFile = async id => {
    try { await unlink(fileFor(id)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  };

  for (const name of await readdir(folder)) {
    const id = name.endsWith('.json') ? name.slice(0, -5) : '';
    if (!tokenPattern.test(id)) continue;
    let record;
    try { record = JSON.parse(await readFile(fileFor(id), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) continue; throw error; }
    const actor = record && Number.isFinite(record.until) && record.until > Date.now() && await restoreActor(record);
    if (!actor) await discardFile(id);
    else if (sessions.size < maxSessions) sessions.set(id, {...record, actor, remember:true});
  }

  function get(token, campus) {
    const session = token && sessions.get(digest(token));
    return session?.campus === campus && session.until > Date.now() ? session.actor : null;
  }

  async function revoke(token, campus) {
    if (!token) return;
    const id = digest(token), session = sessions.get(id);
    if (!session || session.campus !== campus) return;
    if (session.remember) await discardFile(id);
    sessions.delete(id);
  }

  async function start(actor, {username, campus, record, remember}) {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (session.until > now) continue;
      sessions.delete(id);
      if (session.remember) await discardFile(id);
    }
    if (sessions.size >= maxSessions) return null;

    const seconds = remember ? 7 * 24 * 60 * 60 : 8 * 60 * 60;
    const token = randomBytes(32).toString('hex'), id = digest(token);
    const scope = {username, campus, until:now + seconds * 1000};
    if (remember) {
      await writeFile(fileFor(id), JSON.stringify({...scope, fingerprint:credentialFingerprint(record)}), {mode:0o600, flag:'wx'});
    }
    sessions.set(id, {...scope, actor, remember});
    return {token, seconds};
  }

  return {get, revoke, start};
}
