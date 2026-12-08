import {readFileSync} from 'node:fs';
import {networkInterfaces} from 'node:os';
import {resolve, join} from 'node:path';
import {X509Certificate} from 'node:crypto';
import {createPilotAuth} from './pilot-auth.mjs';
import {startLocalServer} from './server.mjs';

const hostname = 'chemlens.example.test';
const directory = resolve(process.env.CHEMLENS_PILOT_DIR || '.');
const cert = readFileSync(join(directory, 'certificate.pem'));
const key = readFileSync(join(directory, 'private-key.pem'));
const x509 = new X509Certificate(cert);
if (!x509.checkHost(hostname) || Date.parse(x509.validTo) <= Date.now()) {
  throw new Error('The pilot requires a valid TLS certificate for chemlens.example.test.');
}

let campus;
try {
  const config = JSON.parse(readFileSync(join(directory, 'campus-ingress.json'), 'utf8'));
  if (!Object.values(networkInterfaces()).flat().some(address => address.address === config.host)) {
    throw Error('校园入口的地址未绑定到这台服务器。');
  }
  campus = {...config, origin:`https://${hostname}:${config.port}`};
} catch (error) { if (error.code !== 'ENOENT') throw error; }

const server = await startLocalServer({
  port: Number(process.env.CHEMLENS_PILOT_PORT || 48443),
  dataDir: join(directory, 'data'),
  pilot: {origin:`https://${hostname}`, campus, tls:{cert, key, minVersion:'TLSv1.2'}, auth:await createPilotAuth(directory,{inviteRequired:!!campus})},
});
console.log(`ChemLens pilot listening on loopback port ${server.server.address().port}`);
if (campus) console.log(`ChemLens invitation-only campus HTTPS started on port ${campus.port}`);
