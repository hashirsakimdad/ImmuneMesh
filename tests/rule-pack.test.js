import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyRulePack, RulePackError } from '../extension/rule-pack.js';
import { BUNDLED_PACKS } from '../extension/bundled-packs.js';
import { RULES, runAgent } from '../extension/agent.js';
import { makeSnapshot } from './support/corpus.js';

const known = RULES.map(rule => rule.id);
const verify = raw => verifyRulePack(raw, known);
const copy = () => structuredClone(BUNDLED_PACKS.standard);
const pageUrl = 'https://example.test';

test('all three bundled signatures verify with the pinned key', async () => {
  for (const pack of Object.values(BUNDLED_PACKS)) {
    const verified = await verify(pack);
    assert.equal(verified.packId, pack.packId);
    assert.equal(verified.version, 1);
    assert.ok(Object.isFrozen(verified) && Object.isFrozen(verified.ruleIds));
  }
});
test('tampering with signed version, id, rule order, or subset rejects', async () => {
  const mutations = [
    p => { p.version++; },
    p => { p.packId='other'; },
    p => { p.ruleIds.reverse(); },
    p => { p.ruleIds = p.ruleIds.filter(id => id !== 'IM-004'); },
    p => { p.signature = (p.signature[0] === 'A' ? 'B' : 'A') + p.signature.slice(1); }
  ];
  for (const mutate of mutations) {
    const pack = copy();
    mutate(pack);
    await assert.rejects(() => verify(pack), /verification failed/);
  }
});
test('unknown keys, malformed signatures, extra fields, and invalid versions rejected', async () => {
  for (const pack of [null, {}, {...copy(),keyId:'untrusted'}, {...copy(),keyId:'constructor'},
      {...copy(),signature:'invalid'}, {...copy(),formatVersion:2}, {...copy(),version:-1},
      {...copy(),executable:'alert(1)'}, {...copy(),ruleIds:[]}, {...copy(),ruleIds:['IM-999']}]) {
    await assert.rejects(() => verify(pack), RulePackError);
  }
});
test('duplicate rules and removal of mandatory diagnostics fail closed', async () => {
  const duplicate = copy();
  duplicate.ruleIds[0]=duplicate.ruleIds[1];
  await assert.rejects(() => verify(duplicate), /rule IDs/);
  const missing = copy();
  missing.ruleIds = missing.ruleIds.filter(id=>id!=='IM-010');
  await assert.rejects(() => verify(missing), /Mandatory diagnostics/);
});
test('asynchronous verification snapshots the rule list before awaiting crypto', async () => {
  const pack = copy();
  const checked = verify(pack);
  pack.ruleIds.reverse();
  assert.deepEqual((await checked).ruleIds, BUNDLED_PACKS.standard.ruleIds);
});
test('invalid pack rejects before the observer can run', async () => {
  let observed = 0;
  const pack = copy(); pack.version=2;
  await assert.rejects(()=>runAgent({pageUrl,userInitiated:true,rulePack:pack,observe:()=>{observed++;return makeSnapshot();}}),RulePackError);
  assert.equal(observed, 0);
});
test('blocked scope does not attempt to verify or observe', async () => {
  const result=await runAgent({pageUrl,userInitiated:false,rulePack:null,observe:()=>{throw Error('unexpected');}});
  assert.equal(result.status,'blocked');
});
test('focused profiles filter findings and include authenticated provenance', async () => {
  const snapshot=makeSnapshot({counts:{forms:1,passwordForms:1,passwordGetForms:1,passwordInsecureAction:1,passwordCrossOriginAction:1,mixedActiveResources:1,mixedPassiveResources:1,externalScripts:1,unprotectedCrossOriginScripts:1}});
  for (const [pack, ids] of [
    [BUNDLED_PACKS.authentication,['IM-002','IM-003','IM-004']],
    [BUNDLED_PACKS.resources,['IM-005','IM-006','IM-007']],
    [BUNDLED_PACKS.standard,['IM-002','IM-003','IM-004','IM-005','IM-006','IM-007']]
  ]) {
    const {report}=await runAgent({pageUrl,userInitiated:true,rulePack:pack,observe:()=>snapshot});
    assert.deepEqual(report.findings.map(f=>f.id), ids);
    assert.deepEqual(report.rulePack,{packId:pack.packId,version:1,keyId:pack.keyId,verified:true,enabledRules:pack.ruleIds.length,totalRules:10});
    assert.ok(Object.isFrozen(report.rulePack));
  }
});
test('mandatory observation-cap diagnostic stays enabled in focused profiles', async () => {
  for (const pack of Object.values(BUNDLED_PACKS)) {
    const {report}=await runAgent({pageUrl,userInitiated:true,rulePack:pack,observe:()=>makeSnapshot({truncated:true,baseUnusual:true})});
    assert.deepEqual(report.findings.map(f=>f.id),['IM-009','IM-010']);
  }
});
