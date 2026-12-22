/** Runs a disposable, isolated mesh with three simulated agents. */
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
import { createAgent, requestMesh } from '../mesh/client.mjs';

const adminToken = randomBytes(32).toString('hex');
const child = spawn(process.env.PYTHON || 'python', ['-m', 'mesh.server'], {
  env: { ...process.env, IMMUNEMESH_ADMIN_TOKEN: adminToken, IMMUNEMESH_PORT: '0', IMMUNEMESH_DB: '' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const exit = once(child, 'exit');
const lines = createInterface({ input: child.stdout });
let port;
try {
  port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timeout')), 12000);
    const fail = err => { clearTimeout(timer); reject(err); };
    child.once('error', fail);
    child.once('exit', code => fail(new Error('Server exited: ' + code)));
    lines.on('line', line => {
      const match = /^MESH_PORT=(\d+)$/.exec(line);
      if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    });
  });
  const call = async (path, options, status = 200) => {
    const response = await requestMesh(port, path, options);
    assert.equal(response.status, status, JSON.stringify(response.data));
    return response.data;
  };
  const info = await call('/v1/info');
  const [a, b, observer] = Array.from({ length: 3 }, () => createAgent(info.meshId));
  for (const peer of [a, b, observer]) await call('/v1/register', { body: peer.register(), adminToken });
  const grant = async (peer, publish, read) => (
    await call('/v1/consent', { body: peer.consent({ publish, read, userAuthorized: true }) })
  ).consentSeq;
  const ae = await grant(a, true, false);
  const be = await grant(b, true, false);
  const oe = await grant(observer, false, true);
  const stream = new WebSocket('ws://127.0.0.1:' + port + '/v1/stream');
  const nextFrame = async () => {
    const [event] = await once(stream, 'message', {signal:AbortSignal.timeout(4000)});
    return JSON.parse(event.data);
  };
  await once(stream, 'open', {signal:AbortSignal.timeout(4000)});
  stream.send(JSON.stringify(observer.subscribe(oe)));
  assert.equal((await nextFrame()).activePublishingAgents, 0);
  const update = nextFrame();
  const signed = a.publish({ consentSeq: ae, indicatorIds: ['IM-003', 'IM-H003'], userAuthorized: true });
  await call('/v1/publish', { body: signed });
  assert.equal((await update).activePublishingAgents, 1);
  stream.close();
  console.log('PASS: signed observer WebSocket received publication.');
  await call('/v1/publish', { body: b.publish({ consentSeq: be, indicatorIds: ['IM-003', 'IM-C001'], userAuthorized: true }) });
  await call('/v1/publish', { body: signed }, 409);
  console.log('Replay rejected.');
  let summary = await call('/v1/summary', { body: observer.read(oe) });
  assert.equal(summary.activePublishingAgents, 2);
  assert.deepEqual(summary.indicators, [
    { indicatorId: 'IM-003', agents: 2 },
    { indicatorId: 'IM-C001', agents: 1 },
    { indicatorId: 'IM-H003', agents: 1 },
  ]);
  console.log('Before withdrawal:', JSON.stringify(summary, null, 2));
  await grant(a, false, false);
  summary = await call('/v1/summary', { body: observer.read(oe) });
  assert.equal(summary.activePublishingAgents, 1);
  assert.deepEqual(summary.indicators, [{ indicatorId: 'IM-003', agents: 1 }, { indicatorId: 'IM-C001', agents: 1 }]);
  console.log('After withdrawal:', JSON.stringify(summary, null, 2));
  await call('/v1/agents/' + b.agentId, { adminToken });
  summary = await call('/v1/summary', { body: observer.read(oe) });
  assert.equal(summary.activePublishingAgents, 0);
  assert.deepEqual(summary.indicators, []);
  console.log('After admin revocation: no active contributions.');
  console.log('PASS: three-agent HTTP simulation; synthetic indicators only.');
} finally {
  lines.close();
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  await exit;
}
