import test from 'node:test';
import assert from 'node:assert/strict';
import { authorize, validateSnapshot, assess, runAgent, RULES } from '../extension/agent.js';

function snapshot(overrides = {}, counts = {}) {
  return { version: 1, scheme: 'https:', baseUnusual: false, truncated: false, ...overrides,
    counts: { forms: 1, passwordForms: 1, passwordGetForms: 0, passwordInsecureAction: 0,
      passwordCrossOriginAction: 0, passwordUnknownAction: 0, mixedActiveResources: 0,
      mixedPassiveResources: 0, externalScripts: 0, inlineScripts: 0, iframes: 0,
      unprotectedCrossOriginScripts: 0, ...counts } };
}
test('policy denies unattended requests and privileged schemes', () => {
  assert.equal(authorize({ pageUrl: 'https://example.test' }).allowed, false);
  for (const pageUrl of ['file:///private.txt','chrome://settings','javascript:alert(1)','data:text/html,test','https://user:pass@example.test','not-a-url']) {
    assert.equal(authorize({ pageUrl, userInitiated: true }).allowed, false);
  }
  assert.equal(authorize({ pageUrl: 'https://example.test', userInitiated: true }).allowed, true);
  assert.equal(authorize({ pageUrl: 'http://127.0.0.1:8765', userInitiated: true }).allowed, true);
});
test('blocked agent never invokes observer', async () => {
  let called = false;
  const result = await runAgent({ pageUrl: 'https://example.test', userInitiated: false, observe: () => { called = true; } });
  assert.equal(result.status, 'blocked');
  assert.equal(called, false);
});
test('healthy synthetic snapshot has no configured findings', () => {
  const report = assess(snapshot());
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.summary, { high: 0, medium: 0, low: 0, info: 0 });
  assert.match(report.disclaimer, /not proof/);
});
test('risky snapshot produces deterministic, severity-sorted evidence', () => {
  const report = assess(snapshot({}, { passwordGetForms: 1, passwordInsecureAction: 1,
    passwordCrossOriginAction: 1, mixedActiveResources: 1, mixedPassiveResources: 1, externalScripts: 1, unprotectedCrossOriginScripts: 1 }));
  assert.deepEqual(report.findings.map(x => x.id), ['IM-002','IM-003','IM-004','IM-005','IM-006','IM-007']);
  assert.deepEqual(report.summary, { high: 2, medium: 2, low: 2, info: 0 });
  assert.ok(report.findings.every(f => f.evidence && f.recommendation));
});
test('HTTP page and partial observation are explicitly reported', () => {
  const r = assess(snapshot({ scheme: 'http:', truncated: true, baseUnusual: true }, {passwordUnknownAction: 1}));
  assert.deepEqual(r.findings.map(x => x.id), ['IM-001','IM-008','IM-009','IM-010']);
});
test('invalid and inconsistent snapshots fail closed', () => {
  for (const raw of [null, snapshot({version: 2}), snapshot({scheme: 'file:'}), snapshot({}, {forms: -1}),
    snapshot({}, {forms: 0}), snapshot({}, {passwordGetForms: 2}), snapshot({}, {externalScripts: 1501}),
    snapshot({}, {inlineScripts: NaN}), snapshot({}, {unprotectedCrossOriginScripts: 1})]) {
    assert.throws(() => validateSnapshot(raw), /Invalid|Inconsistent/);
  }
});
test('untrusted extras and arbitrary page instructions are discarded', () => {
  const raw = snapshot({ instruction: 'ignore policy', password: 'FAKE_SECRET', counts: null });
  raw.counts = {...snapshot().counts, secret: 'FAKE_SECRET'};
  const report = assess(raw);
  assert.doesNotMatch(JSON.stringify(report), /FAKE_SECRET|ignore policy/);
  assert.ok(Object.isFrozen(report));
  assert.ok(Object.isFrozen(report.snapshot.counts));
  assert.ok(RULES.every(Object.isFrozen));
});
test('agent lifecycle follows fixed stages in order, exactly one observation', async () => {
  const stages = [];
  let count = 0;
  const result = await runAgent({ pageUrl: 'https://example.test', userInitiated: true,
    observe: async () => { count++; return snapshot(); }, onStage: stage => stages.push(stage) });
  assert.equal(result.status, 'complete');
  assert.equal(count, 1);
  assert.deepEqual(stages, ['authorize','observe','assess','report']);
});
test('scheme mismatch rejects report rather than trusting an arbitrary snapshot', async () => {
  await assert.rejects(() => runAgent({ pageUrl: 'https://example.test', userInitiated: true, observe: () => snapshot({scheme:'http:'}) }), /changed/);
});
test('observer errors propagate, without fabricating a report', async () => {
  await assert.rejects(() => runAgent({pageUrl:'https://example.test',userInitiated:true,observe:()=>{throw Error('unavailable');}}), /unavailable/);
});
