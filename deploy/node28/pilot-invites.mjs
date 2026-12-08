import {createHash, randomBytes} from 'node:crypto';
import {access, mkdir, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const format = /^[A-Za-z0-9_-]{22}$/u;

export async function createPilotInvites(directory) {
  const folder = join(directory, 'invites');
  await mkdir(folder, {recursive:true, mode:0o700});
  const path = code => join(folder, createHash('sha256').update(code).digest('hex'));

  return {
    async issue() {
      const code = randomBytes(16).toString('base64url');
      await writeFile(path(code) + '.ready', '', {mode:0o600, flag:'wx'});
      return code;
    },
    async claim(code) {
      if (!format.test(code)) return null;
      const file = path(code);
      const used = file + '.used';
      try {
        await access(file + '.ready');
        await writeFile(used, '', {mode:0o600, flag:'wx'});
      } catch (error) { if (['ENOENT', 'EEXIST'].includes(error.code)) return null; throw error; }
      // Release only when account creation definitively found a username conflict.
      return () => unlink(used);
    },
  };
}
