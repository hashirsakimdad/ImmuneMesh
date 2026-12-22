/** Ephemeral local CLI agent. No browser permission or telemetry collection. */
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { request } from 'node:http';

const payloadFields = Object.freeze({
  register: ['publicKey'],
  consent: ['publish', 'read', 'until'],
  publish: ['consentSeq', 'basis', 'indicatorIds'],
  read: ['consentSeq'],
  subscribe: ['consentSeq'],
});
const indicators = new Set([
  ...Array.from({ length: 10 }, (_, i) => 'IM-' + String(i + 1).padStart(3, '0')),
  ...Array.from({ length: 10 }, (_, i) => 'IM-H' + String(i + 1).padStart(3, '0')),
  ...Array.from({ length: 4 }, (_, i) => 'IM-C' + String(i + 1).padStart(3, '0')),
  ...Array.from({ length: 3 }, (_, i) => 'IM-T' + String(i + 1).padStart(3, '0')),
]);

export function signedBytes(c) {
  return Buffer.from(JSON.stringify([
    c.version, c.meshId, c.type, c.agentId, c.seq, c.issuedAt, c.expiresAt,
    payloadFields[c.type].map(k => c.payload[k]),
  ]), 'utf8');
}

export function createAgent(meshId, clock = () => Math.floor(Date.now() / 1000)) {
  if (typeof meshId !== 'string' || !/^[a-f0-9]{32}$/.test(meshId)) throw new TypeError('Invalid mesh ID');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyText = publicKey.export({ format: 'jwk' }).x;
  const agentId = 'a-' + createHash('sha256').update(Buffer.from(publicKeyText, 'base64url')).digest('hex');
  let seq = 0;
  function command(type, payload, issuedAt = clock()) {
    if (!Number.isSafeInteger(issuedAt) || issuedAt < 0 || issuedAt > Number.MAX_SAFE_INTEGER - 60) throw new Error('Invalid clock');
    const c = { version: 1, meshId, type, agentId, seq: ++seq, issuedAt, expiresAt: issuedAt + 60, payload };
    return { ...c, signature: sign(null, signedBytes(c), privateKey).toString('base64url') };
  }
  function epoch(consentSeq) {
    if (!Number.isSafeInteger(consentSeq) || consentSeq < 1) throw new TypeError('Invalid consent epoch');
    return consentSeq;
  }
  return Object.freeze({
    agentId,
    register: () => command('register', { publicKey: publicKeyText }),
    consent({ publish, read, seconds = 300, userAuthorized } = {}) {
      if (userAuthorized !== true) throw new Error('Explicit local authorization required');
      if (typeof publish !== 'boolean' || typeof read !== 'boolean' ||
          !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 600) throw new TypeError('Invalid consent');
      const issuedAt = clock();
      return command('consent', { publish, read, until: issuedAt + (publish || read ? seconds : 0) }, issuedAt);
    },
    publish({ consentSeq, indicatorIds, userAuthorized } = {}) {
      if (userAuthorized !== true) throw new Error('Explicit local authorization required');
      if (!Array.isArray(indicatorIds) || !indicatorIds.length || indicatorIds.length > 27 ||
          ![...indicatorIds].every(i => indicators.has(i)) || new Set(indicatorIds).size !== indicatorIds.length) {
        throw new TypeError('Only unique catalog indicator IDs may be shared');
      }
      return command('publish', { consentSeq: epoch(consentSeq), basis: 'synthetic-lab',
        indicatorIds: [...indicatorIds].sort() });
    },
    read: consentSeq => command('read', { consentSeq: epoch(consentSeq) }),
    subscribe: consentSeq => command("subscribe", { consentSeq: epoch(consentSeq) }),
  });
}

/** Restricted loopback transport: no redirects, browser cookies or external destinations. */
export function requestMesh(port, path, { body, adminToken } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError('Invalid port');
  const allowed = ['/v1/info', '/v1/register', '/v1/consent', '/v1/publish', '/v1/summary'];
  const revoke = typeof path === 'string' && /^\/v1\/agents\/a-[a-f0-9]{64}$/.test(path);
  if (!allowed.includes(path) && !revoke) throw new Error('Unknown mesh endpoint');
  const data = body === undefined ? undefined : JSON.stringify(body);
  if (data !== undefined && Buffer.byteLength(data) > 4096) throw new Error('Body too large');
  const method = revoke ? 'DELETE' : path === '/v1/info' ? 'GET' : 'POST';
  if ((method === 'POST') !== (data !== undefined)) throw new Error('Unexpected body');
  const headers = {};
  if (data !== undefined) Object.assign(headers, {
    'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data),
  });
  if (adminToken !== undefined) headers['X-Admin-Token'] = adminToken;
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method, headers, agent: false }, res => {
      let length = 0; const chunks = [];
      res.on('data', chunk => {
        length += chunk.length;
        if (length > 16384) { req.destroy(new Error('Response too large')); return; }
        chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch (err) { reject(err); }
      });
    });
    const deadline = setTimeout(() => req.destroy(new Error('Mesh request timeout')), 5000);
    req.on('close', () => clearTimeout(deadline));
    req.on('error', reject);
    req.end(data);
  });
}
