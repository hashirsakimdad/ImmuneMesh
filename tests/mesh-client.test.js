import test from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, createHash, verify } from 'node:crypto';
import { createAgent, requestMesh, signedBytes } from '../mesh/client.mjs';
import { RULES } from '../extension/agent.js';
import { EVIDENCE_RULES } from '../extension/evidence.js';

const mesh = 'a'.repeat(32);
const clock = () => 1800000000;
test('agent registration proves possession of unique ephemeral key', () => {
  const a = createAgent(mesh, clock), b = createAgent(mesh, clock);
  const msg = a.register();
  assert.notEqual(a.agentId, b.agentId);
  assert.equal(msg.agentId, 'a-' + createHash('sha256').update(Buffer.from(msg.payload.publicKey, 'base64url')).digest('hex'));
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: msg.payload.publicKey }, format: 'jwk' });
  assert.ok(verify(null, signedBytes(msg), key, Buffer.from(msg.signature, 'base64url')));
  assert.ok(!('privateKey' in a));
});
test('consent and publishing demand explicit local authorization', () => {
  const a = createAgent(mesh, clock);
  assert.throws(() => a.consent({ publish: true, read: false }));
  assert.throws(() => a.consent({ publish: true, read: true, userAuthorized: 'yes' }));
  assert.throws(() => a.publish({ consentSeq: 1, indicatorIds: ['IM-003'] }));
  assert.throws(() => a.consent({ publish: true, read: true, seconds: 601, userAuthorized: true }));
});
test('publication rejects arbitrary text, duplicates, and sparse arrays', () => {
  const a = createAgent(mesh, clock);
  for (const indicatorIds of [['https://example.invalid'], ['IM-003','IM-003'], [], [undefined], Array(1)]) {
    assert.throws(() => a.publish({ consentSeq: 1, indicatorIds, userAuthorized: true }));
  }
});
test('wire payload contains only synthetic catalog IDs and consent epoch', () => {
  const a = createAgent(mesh, clock);
  const msg = a.publish({ consentSeq: 2, indicatorIds: ['IM-H003', 'IM-003'], userAuthorized: true,
    raw: 'not transmitted', url: 'https://example.invalid' });
  assert.deepEqual(msg.payload, { consentSeq: 2, basis: 'synthetic-lab', indicatorIds: ['IM-003','IM-H003'] });
  assert.equal(msg.expiresAt - msg.issuedAt, 60);
});
test('withdrawal uses one clock sample, messages advance strictly', () => {
  let time = clock();
  const a = createAgent(mesh, () => time++);
  const r = a.register(), c = a.consent({ publish:false, read:false, userAuthorized:true });
  assert.equal(c.payload.until, c.issuedAt);
  assert.equal(c.seq, r.seq + 1);
});
test('transport refuses arbitrary destinations or malformed endpoints', () => {
  assert.throws(() => requestMesh(0, '/v1/info'));
  assert.throws(() => requestMesh(8767, 'https://example.invalid'));
  assert.throws(() => requestMesh(8767, '/v1/info', {body:{}}));
  assert.throws(() => requestMesh(8767, '/v1/publish'));
});
test('client catalog equals actual extension catalog', () => {
  const a = createAgent(mesh, clock);
  const ids = [...RULES,...EVIDENCE_RULES].map(r => r.id).sort();
  assert.equal(ids.length, 27);
  assert.deepEqual(a.publish({ consentSeq: 1, indicatorIds: ids, userAuthorized: true }).payload.indicatorIds, ids);
});
