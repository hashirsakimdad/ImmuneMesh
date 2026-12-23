import test from 'node:test';
import assert from 'node:assert/strict';
import { assess } from '../extension/agent.js';
import { buildAudit,exportHTML,exportJSON } from '../extension/audit-report.js';
import { createAuditIntegrity,canonicalAuditCore,sealAudit,verifyAuditIntegrity } from '../extension/audit-integrity.js';
import { startReview,setReviewDecision,validateReview,withReview } from '../extension/review.js';
import { makeSnapshot } from './support/corpus.js';
import { runReasoningPipeline } from '../extension/reasoning.js';
import { mkdtempSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const makeAudit=(forms=1)=>buildAudit(assess(makeSnapshot({counts:{forms,passwordForms:1,passwordGetForms:1,passwordInsecureAction:1}})));
test('audit integrity is deterministic and uses a normalized structured core',async()=>{
  const a=makeAudit(),b=structuredClone(a);
  b.findings.reverse();
  b.snapshot.counts=Object.fromEntries(Object.entries(b.snapshot.counts).reverse());
  b.extraField='FAKE_SECRET';
  assert.equal(canonicalAuditCore(a),canonicalAuditCore(b));
  assert.deepEqual(await createAuditIntegrity(a),await createAuditIntegrity(b));
  assert.doesNotMatch(canonicalAuditCore(b),/FAKE_SECRET/);
});
test('fingerprint detects a structurally valid changed observation',async()=>{
  const a=await sealAudit(makeAudit());
  assert.match(a.integrity.digest,/^[a-f0-9]{64}$/);
  assert.equal((await verifyAuditIntegrity(a)).status,'matched');
  const changed={...makeAudit(2),integrity:a.integrity};
  assert.equal((await verifyAuditIntegrity(changed)).status,'mismatch');
  await assert.rejects(()=>sealAudit(a),/fresh audit/);
});
test('legacy unsealed and malformed integrity metadata are distinguished',async()=>{
  const a=makeAudit();
  assert.equal((await verifyAuditIntegrity(a)).status,'unsealed');
  for(const integrity of [null,{}, {algorithm:'bad',digest:'a'.repeat(64)}])
    assert.equal((await verifyAuditIntegrity({...a,integrity})).status,'mismatch');
});
test('untrusted display prose is outside hash scope and ignored by reasoning',async()=>{
  const a=structuredClone(await sealAudit(makeAudit()));
  a.findings[0].title='PRIVATE_USER_TEXT';
  a.findings[0].evidence='PRIVATE_USER_TEXT';
  const integrity=await verifyAuditIntegrity(a);
  assert.equal(integrity.status,'matched');
  assert.doesNotMatch(canonicalAuditCore(a),/PRIVATE_USER_TEXT/);
  assert.doesNotMatch(JSON.stringify(await runReasoningPipeline(a)),/PRIVATE_USER_TEXT/);
});
test('human review choices preserve all findings, risk score and fingerprint',async()=>{
  const a=await sealAudit(makeAudit()),initial=startReview(a);
  const kept=setReviewDecision(a,initial,'IM-002','keep');
  const dismissed=setReviewDecision(a,kept,'IM-003','dismiss');
  const reviewed=withReview(a,dismissed);
  assert.deepEqual(initial.counts,{pending:2,keep:0,defer:0,dismiss:0});
  assert.deepEqual(reviewed.review.counts,{pending:0,keep:1,defer:0,dismiss:1});
  assert.deepEqual(reviewed.findings,a.findings);
  assert.deepEqual(reviewed.triage,a.triage);
  assert.equal((await verifyAuditIntegrity(reviewed)).status,'matched');
  assert.ok(Object.isFrozen(reviewed.review.decisions)&&reviewed.review.decisions.every(Object.isFrozen));
});
test('review rejects foreign audit digests and unknown or duplicated decisions',async()=>{
  const a=await sealAudit(makeAudit()),b=await sealAudit(makeAudit(2)),r=startReview(a);
  assert.throws(()=>validateReview(b,r),/does not belong/);
  assert.throws(()=>setReviewDecision(a,r,'IM-999','keep'),/Unknown/);
  assert.throws(()=>setReviewDecision(a,r,'IM-002','confirmed-exploit'),/Invalid/);
  assert.throws(()=>validateReview(a,{...r,decisions:[r.decisions[0],r.decisions[0]]}),/Invalid/);
  assert.throws(()=>validateReview(a,{...r,decisions:[{...r.decisions[0],note:'PRIVATE'},r.decisions[1]]}),/Invalid/);
  assert.throws(()=>startReview(makeAudit()),/fingerprinted/);
});
test('review counts are derived and decisions round-trip into offline exports',async()=>{
  const a=await sealAudit(makeAudit()),r=setReviewDecision(a,startReview(a),'IM-003','defer');
  const report=withReview(a,{...r,counts:{pending:0,keep:100,defer:0,dismiss:0}});
  assert.deepEqual(report.review.counts,{pending:1,keep:0,defer:1,dismiss:0});
  assert.equal(JSON.parse(exportJSON(report)).review.decisions.find(d=>d.findingId==='IM-003').status,'defer');
  assert.match(exportHTML(report),/Human review decisions/);
  assert.match(exportHTML(report),/IM-003: defer/);
  assert.match(exportHTML(report),/Structured audit fingerprint/);
});
test('CLI reports fingerprint status, retains human decisions and rejects altered structured data',async()=>{
  const a=await sealAudit(makeAudit()),r=withReview(a,startReview(a));
  const dir=mkdtempSync(join(tmpdir(),'immunemesh-review-'));
  try{
    const p=join(dir,'audit.json');
    writeFileSync(p,JSON.stringify(r));
    const good=spawnSync(process.execPath,['scripts/reason-local.mjs',p],{encoding:'utf8'});
    assert.equal(good.status,0,good.stderr);
    assert.equal(JSON.parse(good.stdout).auditIntegrity,'matched');
    assert.equal(JSON.parse(good.stdout).humanReview.counts.pending,2);
    writeFileSync(p,JSON.stringify({...makeAudit(2),integrity:a.integrity}));
    const bad=spawnSync(process.execPath,['scripts/reason-local.mjs',p],{encoding:'utf8'});
    assert.equal(bad.status,1);
    assert.equal(bad.stdout,'');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('fingerprints from audits exported before the optional counts still verify',async()=>{
  const audit=buildAudit(assess(makeSnapshot({counts:{forms:1,passwordForms:1,passwordGetForms:1}})));
  assert.equal((await createAuditIntegrity(audit)).digest,'e45f5544e5db4bd427f2f3c2cf32f6f3b24b19971fed00eadf5db78e466acdf3');
});
