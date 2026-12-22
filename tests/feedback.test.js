import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {validateFeedback,trainFeedback,evaluateFeedback,rankWithFeedback} from '../reasoning/feedback.mjs';
import {assess} from '../extension/agent.js';
import {makeSnapshot} from './support/corpus.js';
import {buildAudit} from '../extension/audit-report.js';
import {sealAudit} from '../extension/audit-integrity.js';
import {startReview,setReviewDecision,withReview} from '../extension/review.js';
const [stable,shift,sparse]=JSON.parse(readFileSync(new URL('../benchmark/feedback/synthetic.json',import.meta.url))).scenarios;
const makeAudit=()=>sealAudit(buildAudit(assess(makeSnapshot({counts:{forms:1,passwordForms:1,passwordGetForms:1,passwordInsecureAction:1}}))));

test('strict schema rejects private fields, unknown IDs, conflicting duplicates and nonboolean labels',()=>{
 for(const mutate of [d=>d.secret='PRIVATE',d=>d.cases[0].caseId='https://private.test',
 d=>d.cases.push(d.cases[0]),d=>d.cases[0].labels.push(d.cases[0].labels[0]),
 d=>d.cases[0].labels[0].findingId='IM-999',d=>d.cases[0].labels[0].useful=1,
 d=>d.cases[0].labels[0].comment='PRIVATE',d=>d.cases=[]]){
 const d=structuredClone(stable.train);mutate(d);assert.throws(()=>validateFeedback(d));
 }
});
test('strict bounded case count and duplicate findings',()=>{
 const d=structuredClone(stable.train);d.cases=Array.from({length:129},(_,i)=>({...d.cases[0],caseId:'C-'+(100+i)}));
 assert.throws(()=>validateFeedback(d));
 assert.throws(()=>trainFeedback(stable.train).proposeOrder({findings:[{id:'IM-002'},{id:'IM-002'}]}));
});
test('smoothed estimates frozen and cold history neutral',()=>{
 const d=structuredClone(stable.train),model=trainFeedback(d);
 assert.equal(model.estimate('IM-003').score,4/6);
 assert.equal(model.estimate('IM-002').score,2/6);
 d.cases[0].labels[0].useful=true;
 assert.equal(model.estimate('IM-002').score,2/6);
 assert.deepEqual(model.estimate('IM-010'),{samples:0,eligible:false,score:.5});
 assert.equal(trainFeedback(sparse.train).estimate('IM-003').eligible,false);
});
test('severity preserved, valid ids only and ties deterministic',()=>{
 const p=trainFeedback(stable.train).proposeOrder({findings:['IM-004','IM-002','IM-003','IM-H004','IM-H001'].map(id=>({id,severity:'fake'}))});
 assert.deepEqual(p.orderedIds,['IM-003','IM-002','IM-H004','IM-004','IM-H001']);
});
test('disjoint case IDs mandatory, no label basis mixing',async()=>{
 await assert.rejects(evaluateFeedback(stable.train,stable.train),/overlap/);
 await assert.rejects(evaluateFeedback(stable.train,{...stable.test,basis:'owner-labelled'}),/basis/);
});
test('stable improves, shifted frozen preferences fail, sparse stays neutral',async()=>{
 const [a,b,c]=await Promise.all([stable,shift,sparse].map(s=>evaluateFeedback(s.train,s.test)));
 assert.equal(a.deterministic.correctPairs,0);assert.equal(a.feedback.correctPairs,6);
 assert.equal(b.feedback.correctPairs,0);assert.equal(b.deterministic.correctPairs,12);
 assert.deepEqual(c.deterministic,c.feedback);
 assert.ok(b.rollingFeedback.correctPairs>b.feedback.correctPairs);
 assert.equal(b.rollingFeedback.rounds[0].correctPairs,0);
});
test('changing a current label cannot alter prior rolling results',async()=>{
 const copy=structuredClone(shift.test);copy.cases.at(-1).labels.forEach(l=>l.useful=!l.useful);
 const a=await evaluateFeedback(shift.train,shift.test),b=await evaluateFeedback(shift.train,copy);
 assert.deepEqual(a.rollingFeedback.rounds.slice(0,-1),b.rollingFeedback.rounds.slice(0,-1));
 assert.deepEqual(a.rollingFeedback.rounds.at(-1).orderedIds,b.rollingFeedback.rounds.at(-1).orderedIds);
});
test('no comparable pairs yields null rather than accuracy',async()=>{
 const d=structuredClone(stable.test);d.cases.forEach(c=>c.labels.forEach(l=>l.useful=true));
 const r=await evaluateFeedback(stable.train,d);assert.equal(r.feedback.agreement,null);
});
test('optional model receives no labels and fallback is counted separately',async()=>{
 let calls=0;
 const bad=async p=>{calls++;assert.ok(p.findings.every(f=>!Object.hasOwn(f,'useful')));return {orderedIds:['FAKE']};};
 await assert.rejects(evaluateFeedback(stable.train,stable.test,{advisor:bad}),/authorization/);
 const r=await evaluateFeedback(stable.train,stable.test,{advisor:bad,authorized:true});
 assert.equal(calls,3);assert.equal(r.localModelWithFallback.validModelCases,0);assert.equal(r.localModelWithFallback.fallbackCases,3);
 assert.equal(r.localModelWithFallback.agreement,r.deterministic.agreement);
});
test('rank requires explicit permission and audit fingerprint; review retained',async()=>{
 const a=await makeAudit();
 await assert.rejects(rankWithFeedback(a,stable.train),/authorization/);
 const broken={...a};delete broken.integrity;
 await assert.rejects(rankWithFeedback(broken,stable.train,{authorized:true}),/fingerprint/);
 const review=setReviewDecision(a,startReview(a),'IM-003','dismiss');
 const p=await rankWithFeedback(withReview(a,review),stable.train,{authorized:true});
 assert.deepEqual(p.queue.map(f=>f.findingId),['IM-003','IM-002']);assert.deepEqual(p.queue.map(f=>f.rank),[1,2]);
 assert.equal(p.queue[0].reviewStatus,'dismiss');assert.equal(p.queue[0].severity,'high');
 assert.equal(p.queue[0].execution,'owner-review-only');
});
test('actual CLI validates authorization and fingerprints, returns local queue',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'immunemesh-feedback-'));
 try{
  const a=join(temp,'a.json'),f=join(temp,'f.json');writeFileSync(a,JSON.stringify(await makeAudit()));writeFileSync(f,JSON.stringify(stable.train));
  const run=(args)=>spawnSync(process.execPath,['scripts/feedback-rank.mjs',a,f,...args],{encoding:'utf8'});
  assert.equal(run([]).status,1);
  const r=run(['--authorize-feedback']);assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).queue[0].findingId,'IM-003');
 }finally{rmSync(temp,{recursive:true,force:true});}
});

test('valid mock model is scored separately, and sees catalog fields only',async()=>{
 const r=await evaluateFeedback(stable.train,stable.test,{authorized:true,advisor:async p=>{
   assert.ok(p.findings.every(f=>Object.keys(f).sort().join(',')==='id,recommendation,severity,source,title'));
   return {orderedIds:['IM-003','IM-002','IM-H004','IM-H001']};
 }});
 assert.equal(r.localModelWithFallback.validModelCases,3);
 assert.equal(r.localModelWithFallback.fallbackCases,0);
 assert.equal(r.localModelWithFallback.correctPairs,6);
});
