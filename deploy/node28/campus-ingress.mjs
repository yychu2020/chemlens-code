import {createServer} from 'node:https';
import {BlockList, isIPv4} from 'node:net';

export function campusSourceAllowlist(network, additionalNetworks = []) {
  if (!Array.isArray(additionalNetworks)) {
    throw Error('附加来源必须是 IPv4 子网列表。');
  }
  const allowed = new BlockList();
  for (const item of [network, ...additionalNetworks]) {
    const [subnet, width, extra] = typeof item === 'string' ? item.split('/') : [];
    if (!isIPv4(subnet) || !/^\d{2}$/u.test(width || '') ||
        Number(width) < 21 || Number(width) > 32 || extra !== undefined) {
      throw Error('校园入口每个来源必须是 /21 至 /32 的 IPv4 子网。');
    }
    allowed.addSubnet(subnet, Number(width));
  }
  return allowed;
}

export async function startCampusIngress(config, tls, serve, onDenied=()=>{}) {
  const {host, port, network, additionalNetworks, origin} = config;
  if (!isIPv4(host) || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw Error('校园入口需要明确的 IPv4 监听地址和 HTTPS 端口。');
  }
  const allowed = campusSourceAllowlist(network, additionalNetworks);
  const permitted = socket => allowed.check(socket.remoteAddress || '', 'ipv4');
  const server = createServer({...tls, handshakeTimeout:5000, requestTimeout:180000}, (request, response) => {
    if (!permitted(request.socket)) {request.socket.destroy(); return;}
    void serve(request, response, origin, true);
  });
  // The enrolled source must be a TCP peer in the approved subnet. No forwarding header is trusted.
  server.prependListener('connection', socket => {if (!permitted(socket)) {onDenied(socket.remoteAddress);socket.destroy();}});
  server.maxConnections = 96;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({host, port}, () => {server.off('error', reject); resolve();});
  });
  return server;
}
