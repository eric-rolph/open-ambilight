// Direct cross-host transport is opt-in. Only the paired chase API can bind
// to a private interface. The player UI and the fixture bridge stay local.
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { stat, readFile } from 'node:fs/promises';
import { Agent, createServer, request } from 'node:https';
import { isIPv4 } from 'node:net';
import { checkServerIdentity } from 'node:tls';

const fingerprint = (cert) => cert.fingerprint256.replaceAll(':', '').toLowerCase();
const fresh = (cert) => Date.parse(cert.validFrom) <= Date.now() && Date.now() < Date.parse(cert.validTo);

export async function readPairTls(file, role, endpoint) {
  if (!file) return;
  const metadata = await stat(file);
  if (!metadata.isFile() || metadata.size > 32768 ||
      (process.platform !== 'win32' && (metadata.mode & 0o077)))
    throw Error('Use a private pair identity file with owner-only access.');
  let data;
  try { data = JSON.parse(await readFile(file, 'utf8')); }
  catch { throw Error('Cannot read the pair identity file.'); }
  const {host, port, cert, key, ca, pins} = data;
  const server = role === 'authority';
  const peers = server ? ['primary', 'backup'] : ['authority'];
  if (data.schema !== 'open-ambilight/pair-tls-1' || data.role !== role ||
      !isIPv4(host) || !/^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host) ||
      !Number.isInteger(port) || port < 1024 || port > 65535 ||
      (server ? Number(endpoint) !== port : endpoint !== 'https://' + host + ':' + port) ||
      peers.some(name => !/^[a-f0-9]{64}$/.test(pins?.[name])) ||
      (server && pins.primary === pins.backup))
    throw Error('Pair identity, role or endpoint does not match.');
  const identity = new X509Certificate(cert), root = new X509Certificate(ca);
  if (!fresh(identity) || !fresh(root) || !root.ca || identity.ca ||
      !identity.checkPrivateKey(createPrivateKey(key)) || !identity.verify(root.publicKey) ||
      (server && !identity.checkIP(host))) throw Error('Expired or invalid pair identity.');
  return { host, port, role, pins, fingerprint: fingerprint(identity),
    options: {cert, key, ca, rejectUnauthorized: true, minVersion: 'TLSv1.3'} };
}

export function pairServer(tls, config, handle) {
  const server = createServer({...config, ...tls.options, requestCert:true,
    handshakeTimeout: 2500, maxCachedSessions:0}, handle);
  server.keepAliveTimeout = 2000;
  return server;
}

// Node 22 can return the peer X509 object only on the first response on a
// reused HTTPS socket. TLS 1.3 has no renegotiation. Keep that certificate
// for this socket only, and recheck authorization, expiry and role every time.
const verifiedPeers = new WeakMap();
export function peerMatches(tls, socket, role) {
  if (!socket?.authorized) return false;
  const peer = verifiedPeers.get(socket) ?? socket.getPeerX509Certificate();
  if (!peer || !fresh(peer) || fingerprint(peer) !== tls.pins[role]) return false;
  verifiedPeers.set(socket, peer);
  return true;
}

export function pairTransport(tls) {
  const agent = new Agent({...tls.options, keepAlive:true, maxSockets:2, maxCachedSessions:0,
    checkServerIdentity(host, cert) {
      return checkServerIdentity(host,cert) ||
        (fingerprint(cert) !== tls.pins.authority ? Error('Incorrect pair authority.') : undefined);
    }});
  return {
    destroy: () => agent.destroy(),
    post(path, body, ticket) {
      return new Promise((resolve,reject) => {
        const payload = Buffer.from(JSON.stringify(body));
        const req = request({
          agent, host:tls.host, port:tls.port, method:'POST', path:'/pair/'+path,
          headers:{ Authorization:'Bearer '+ticket, 'Content-Type':'application/json', 'Content-Length':payload.length },
          signal:AbortSignal.timeout(900),
        }, res => {
          res.on('error', reject);
          if (res.statusCode !== 200 || !peerMatches(tls, res.socket, 'authority')) {
            res.resume();
            reject(Error(res.statusCode === 200 ? 'Authority identity could not be verified.' :
              'Paired authority refused '+path+' ('+res.statusCode+'). Check host and active role.'));
            return;
          }
          let raw = '';
          res.on('data', chunk => {
            raw += chunk;
            if (raw.length > 4096) res.destroy(Error('Oversized authority reply.'));
          });
          res.on('end', () => {
            try { resolve(JSON.parse(raw)); } catch { reject(Error('Invalid authority response.')); }
          });
        });
        req.on('error', reject);
        req.end(payload);
      });
    }
  };
}
